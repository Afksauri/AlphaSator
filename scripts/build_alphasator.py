"""AlphaSator — Universal 5x5 Sator Square solver across world lexicons.

Combines three tiers of open dictionary sources cached locally (configured via
ALPHASATOR_CACHE_DIR, defaulting to .cache/):
  - Tier 1: Official Scrabble dictionaries (kamilmielnik/scrabble-dictionaries)
            + expanded Hunspell dictionaries (wooorm/dictionaries)
  - Tier 2: Wiktionary/Kaikki + LibreOffice multilingual wordlists
            (eymenefealtun/all-words-in-all-languages)
  - Optional: verified AVL/DIEC2/DCVB data JSON via SATOR_VALENCIA_JSON env var

Solves strict 4-way symmetric 5x5 Sator squares with script-aware Unicode normalization,
enriches top words with Wiktionary definitions, and emits sharded JSON assets into public/data/.
"""

from __future__ import annotations

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import datetime, timezone
import argparse
import json
import os
from pathlib import Path
import re
import time
import unicodedata
import urllib.parse
import urllib.request

ROOT_DIR = Path(__file__).resolve().parent.parent
PUBLIC_DATA_DIR = ROOT_DIR / "public" / "data"
LANG_OUT_DIR = PUBLIC_DATA_DIR / "languages"

CACHE_DIR = Path(os.environ.get("ALPHASATOR_CACHE_DIR", str(ROOT_DIR / ".cache")))
HUNSPELL_CACHE = CACHE_DIR / "hunspell"
SCRABBLE_CACHE = CACHE_DIR / "scrabble"
ALLWORDS_CACHE = CACHE_DIR / "allwords"
WORDLIST_CACHE = CACHE_DIR / "wordlists"
WIKT_CACHE_PATH = CACHE_DIR / "wikt_defs.json"

SCRABBLE_BASE = "https://raw.githubusercontent.com/kamilmielnik/scrabble-dictionaries/master"
ALLWORDS_BASE = "https://raw.githubusercontent.com/eymenefealtun/all-words-in-all-languages/main"

# Tier 1: Official Scrabble dictionaries (authoritative word lists)
SCRABBLE_WORDLISTS: dict[str, tuple[str, str]] = {
    "en": ("Collins CSW24 Scrabble", f"{SCRABBLE_BASE}/english/csw24.txt"),
    "es": ("FILE 2027 RC1 Scrabble", f"{SCRABBLE_BASE}/spanish/file-2027-rc1.txt"),
    "fr": ("ODS9 Scrabble", f"{SCRABBLE_BASE}/french/ods9.txt"),
    "it": ("ZINGA Scrabble", f"{SCRABBLE_BASE}/italian/zinga.txt"),
    "de": ("Tanglet DE", f"{SCRABBLE_BASE}/german/german.txt"),
    "nl": ("OpenTaal NL (full)", f"{SCRABBLE_BASE}/dutch/opentaal.txt"),
    "pl": ("SJP.PL Scrabble", f"{SCRABBLE_BASE}/polish/sjp.txt"),
    "ro": ("LOC 6.0 Scrabble", f"{SCRABBLE_BASE}/romanian/loc-6.0.txt"),
    "is": ("Netskrafl IS", f"{SCRABBLE_BASE}/icelandic/netskrafl.txt"),
    "nb": ("NSF-ordlista 2026", f"{SCRABBLE_BASE}/norwegian/nsf2026.txt"),
    "tr": ("TDK / TLA", f"{SCRABBLE_BASE}/turkish/tla.txt"),
}

# Tier 2: Wiktionary/Kaikki + LibreOffice multilingual wordlists (comma-separated)
ALLWORDS_MAP: dict[str, str] = {
    # Romance
    "es": "Spanish",
    "fr": "French",
    "it": "Italian",
    "pt": "Portuguese",
    "gl": "Galician",
    "ro": "Romanian",
    "oc": "Occitan",
    "fur": "Friulian",
    "la": "Latin",
    "ast": "Asturian",
    "an": "Aragonese",
    "sc": "Sardinian",
    # Germanic
    "en": "English",
    "de": "German",
    "nl": "Dutch",
    "sv": "Swedish",
    "da": "Danish",
    "nb": "Norwegian",
    "is": "Icelandic",
    "fo": "Faroese",
    "fy": "Frisian",
    "lb": "Luxembourgish",
    "af": "Afrikaans",
    "yi": "Yiddish",
    # Slavic
    "ru": "Russian",
    "uk": "Ukrainian",
    "bg": "Bulgarian",
    "sr": "Serbian",
    "mk": "Macedonian",
    "pl": "Polish",
    "cs": "Czech",
    "sk": "Slovak",
    "hr": "Croatian",
    "sl": "Slovenian",
    "be": "Belarusian",
    "bs": "Bosnian",
    # Hellenic & Indo-European
    "el": "Greek",
    "sq": "Albanian",
    # Uralic & Baltic
    "hu": "Hungarian",
    "et": "Estonian",
    "fi": "Finnish",
    "lt": "Lithuanian",
    "lv": "Latvian",
    # Celtic & Isolate
    "ga": "Irish",
    "gd": "Scots Gaelic",
    "cy": "Welsh",
    "br": "Breton",
    "eu": "Basque",
    # Semitic & Iranian
    "he": "Hebrew",
    "fa": "Persian",
    "ar": "Arabic",
    "mt": "Maltese",
    # Turkic & Caucasian
    "tr": "Turkish",
    "tk": "Turkmen",
    "hy": "Armenian",
    "ka": "Georgian",
    "az": "Azerbaijani",
    "kk": "Kazakh",
    "uz": "Uzbek",
    "tt": "Tatar",
    "ky": "Kyrgyz",
    # Asian, Austronesian & African
    "mn": "Mongolian",
    "vi": "Vietnamese",
    "ko": "Korean",
    "ne": "Nepali",
    "hi": "Hindi",
    "ja": "Japanese",
    "id": "Indonesian",
    "ms": "Malay",
    "tl": "Filipino",
    "sw": "Swahili",
    "rw": "Kinyarwanda",
    # Constructed
    "eo": "Esperanto",
}

_VALENCIA_ENV = os.environ.get("SATOR_VALENCIA_JSON", "").strip()
SATOR_VALENCIA_JSON: Path | None = Path(_VALENCIA_ENV) if _VALENCIA_ENV else None

RAW_BASE = "https://raw.githubusercontent.com/wooorm/dictionaries/main/dictionaries"
UA = "AlphaSator/1.1 (+https://github.com/Afksauri/AlphaSator)"

MAX_STORED_SQUARES = 250
MAX_SQUARES_ENUMERATE = 100_000
MAX_WIKT_TOP_SQUARES = 20
MAX_WIKT_WORDS_PER_LANG = 60
MAX_SFX_PER_WORD = 600


@dataclass(frozen=True)
class LangSpec:
    code: str
    name: str
    native_name: str
    family: str
    script: str
    rtl: bool
    wikt_code: str
    hunspell_path: str
    allow_capitalized: bool = False
    caseless: bool = False
    from_valencia_json: bool = False


LANG_CATALOG: list[LangSpec] = [
    # Romance
    LangSpec("ca-valencia", "Valencian", "Valencià", "Romance", "Latin", False, "ca", "ca-valencia", from_valencia_json=True),
    LangSpec("ca", "Catalan", "Català", "Romance", "Latin", False, "ca", "ca", from_valencia_json=True),
    LangSpec("es", "Spanish", "Español", "Romance", "Latin", False, "es", "es"),
    LangSpec("fr", "French", "Français", "Romance", "Latin", False, "fr", "fr"),
    LangSpec("it", "Italian", "Italiano", "Romance", "Latin", False, "it", "it"),
    LangSpec("pt", "Portuguese", "Português", "Romance", "Latin", False, "pt", "pt"),
    LangSpec("gl", "Galician", "Galego", "Romance", "Latin", False, "gl", "gl"),
    LangSpec("ro", "Romanian", "Română", "Romance", "Latin", False, "ro", "ro"),
    LangSpec("oc", "Occitan", "Occitan", "Romance", "Latin", False, "oc", "oc"),
    LangSpec("fur", "Friulian", "Furlan", "Romance", "Latin", False, "fur", "fur"),
    LangSpec("la", "Latin", "Latina", "Romance", "Latin", False, "la", "la"),
    LangSpec("ast", "Asturian", "Asturianu", "Romance", "Latin", False, "ast", ""),
    LangSpec("an", "Aragonese", "Aragonés", "Romance", "Latin", False, "an", ""),
    LangSpec("sc", "Sardinian", "Sardu", "Romance", "Latin", False, "sc", ""),
    # Germanic
    LangSpec("en", "English", "English", "Germanic", "Latin", False, "en", "en"),
    LangSpec("de", "German", "Deutsch", "Germanic", "Latin", False, "de", "de", allow_capitalized=True),
    LangSpec("nl", "Dutch", "Nederlands", "Germanic", "Latin", False, "nl", "nl"),
    LangSpec("sv", "Swedish", "Svenska", "Germanic", "Latin", False, "sv", "sv"),
    LangSpec("da", "Danish", "Dansk", "Germanic", "Latin", False, "da", "da"),
    LangSpec("nb", "Norwegian Bokmål", "Norsk bokmål", "Germanic", "Latin", False, "no", "nb"),
    LangSpec("nn", "Norwegian Nynorsk", "Norsk nynorsk", "Germanic", "Latin", False, "nn", "nn"),
    LangSpec("is", "Icelandic", "Íslenska", "Germanic", "Latin", False, "is", "is"),
    LangSpec("fo", "Faroese", "Føroyskt", "Germanic", "Latin", False, "fo", "fo"),
    LangSpec("fy", "West Frisian", "Frysk", "Germanic", "Latin", False, "fy", "fy"),
    LangSpec("lb", "Luxembourgish", "Lëtzebuergesch", "Germanic", "Latin", False, "lb", "lb", allow_capitalized=True),
    LangSpec("nds", "Low German", "Plattdüütsch", "Germanic", "Latin", False, "nds", "nds", allow_capitalized=True),
    LangSpec("af", "Afrikaans", "Afrikaans", "Germanic", "Latin", False, "af", ""),
    LangSpec("yi", "Yiddish", "ייִדיש", "Germanic", "Hebrew", True, "yi", "", caseless=True),
    # Slavic
    LangSpec("ru", "Russian", "Русский", "Slavic", "Cyrillic", False, "ru", "ru"),
    LangSpec("uk", "Ukrainian", "Українська", "Slavic", "Cyrillic", False, "uk", "uk"),
    LangSpec("bg", "Bulgarian", "Български", "Slavic", "Cyrillic", False, "bg", "bg"),
    LangSpec("sr", "Serbian (Cyrillic)", "Српски", "Slavic", "Cyrillic", False, "sr", "sr"),
    LangSpec("sr-Latn", "Serbian (Latin)", "Srpski", "Slavic", "Latin", False, "sr", "sr-Latn"),
    LangSpec("mk", "Macedonian", "Македонски", "Slavic", "Cyrillic", False, "mk", "mk"),
    LangSpec("pl", "Polish", "Polski", "Slavic", "Latin", False, "pl", "pl"),
    LangSpec("cs", "Czech", "Čeština", "Slavic", "Latin", False, "cs", "cs"),
    LangSpec("sk", "Slovak", "Slovenčina", "Slavic", "Latin", False, "sk", "sk"),
    LangSpec("hr", "Croatian", "Hrvatski", "Slavic", "Latin", False, "hr", "hr"),
    LangSpec("sl", "Slovenian", "Slovenščina", "Slavic", "Latin", False, "sl", "sl"),
    LangSpec("be", "Belarusian", "Беларуская", "Slavic", "Cyrillic", False, "be", ""),
    LangSpec("bs", "Bosnian", "Bosanski", "Slavic", "Latin", False, "bs", ""),
    # Hellenic & Indo-European
    LangSpec("el", "Greek", "Ελληνικά", "Hellenic", "Greek", False, "el", "el"),
    LangSpec("sq", "Albanian", "Shqip", "Indo-European", "Latin", False, "sq", ""),
    # Uralic & Baltic
    LangSpec("hu", "Hungarian", "Magyar", "Uralic & Baltic", "Latin", False, "hu", "hu"),
    LangSpec("et", "Estonian", "Eesti", "Uralic & Baltic", "Latin", False, "et", "et"),
    LangSpec("fi", "Finnish", "Suomi", "Uralic & Baltic", "Latin", False, "fi", ""),
    LangSpec("lt", "Lithuanian", "Lietuvių", "Uralic & Baltic", "Latin", False, "lt", "lt"),
    LangSpec("lv", "Latvian", "Latviešu", "Uralic & Baltic", "Latin", False, "lv", "lv"),
    LangSpec("ltg", "Latgalian", "Latgalīšu", "Uralic & Baltic", "Latin", False, "ltg", "ltg"),
    # Celtic & Isolate
    LangSpec("ga", "Irish", "Gaeilge", "Celtic & Isolate", "Latin", False, "ga", "ga"),
    LangSpec("gd", "Scottish Gaelic", "Gàidhlig", "Celtic & Isolate", "Latin", False, "gd", "gd"),
    LangSpec("cy", "Welsh", "Cymraeg", "Celtic & Isolate", "Latin", False, "cy", "cy"),
    LangSpec("br", "Breton", "Brezhoneg", "Celtic & Isolate", "Latin", False, "br", "br"),
    LangSpec("eu", "Basque", "Euskara", "Celtic & Isolate", "Latin", False, "eu", "eu"),
    # Semitic & Iranian
    LangSpec("he", "Hebrew", "עברית", "Semitic & Iranian", "Hebrew", True, "he", "he", caseless=True),
    LangSpec("fa", "Persian", "فارسی", "Semitic & Iranian", "Arabic", True, "fa", "fa", caseless=True),
    LangSpec("ar", "Arabic", "العربية", "Semitic & Iranian", "Arabic", True, "ar", "", caseless=True),
    LangSpec("mt", "Maltese", "Malti", "Semitic & Iranian", "Latin", False, "mt", ""),
    # Turkic & Caucasian
    LangSpec("tr", "Turkish", "Türkçe", "Turkic & Caucasian", "Latin", False, "tr", "tr"),
    LangSpec("tk", "Turkmen", "Türkmençe", "Turkic & Caucasian", "Latin", False, "tk", "tk"),
    LangSpec("hy", "Armenian", "Հայերեն", "Turkic & Caucasian", "Armenian", False, "hy", "hy"),
    LangSpec("ka", "Georgian", "ქართული", "Turkic & Caucasian", "Georgian", False, "ka", "ka", caseless=True),
    LangSpec("az", "Azerbaijani", "Azərbaycanca", "Turkic & Caucasian", "Latin", False, "az", ""),
    LangSpec("kk", "Kazakh", "Қазақша", "Turkic & Caucasian", "Cyrillic", False, "kk", ""),
    LangSpec("uz", "Uzbek", "Oʻzbekcha", "Turkic & Caucasian", "Latin", False, "uz", ""),
    LangSpec("tt", "Tatar", "Татарча", "Turkic & Caucasian", "Cyrillic", False, "tt", ""),
    LangSpec("ky", "Kyrgyz", "Кыргызча", "Turkic & Caucasian", "Cyrillic", False, "ky", ""),
    # Austronesian
    LangSpec("id", "Indonesian", "Bahasa Indonesia", "Austronesian", "Latin", False, "id", ""),
    LangSpec("ms", "Malay", "Bahasa Melayu", "Austronesian", "Latin", False, "ms", ""),
    LangSpec("tl", "Filipino / Tagalog", "Tagalog", "Austronesian", "Latin", False, "tl", ""),
    # Asian & African
    LangSpec("mn", "Mongolian", "Монгол", "Asian & African", "Cyrillic", False, "mn", "mn"),
    LangSpec("vi", "Vietnamese", "Tiếng Việt", "Asian & African", "Latin", False, "vi", "vi"),
    LangSpec("ko", "Korean", "한국어", "Asian & African", "Hangul", False, "ko", "ko", caseless=True),
    LangSpec("ne", "Nepali", "नेपाली", "Asian & African", "Devanagari", False, "ne", "ne", caseless=True),
    LangSpec("hi", "Hindi", "हिन्दी", "Asian & African", "Devanagari", False, "hi", "", caseless=True),
    LangSpec("ja", "Japanese (Kana)", "日本語 (かな)", "Asian & African", "Kana", False, "ja", "", caseless=True),
    LangSpec("sw", "Swahili", "Kiswahili", "Asian & African", "Latin", False, "sw", ""),
    LangSpec("rw", "Kinyarwanda", "Ikinyarwanda", "Asian & African", "Latin", False, "rw", "rw"),
    # Constructed
    LangSpec("eo", "Esperanto", "Esperanto", "Constructed", "Latin", False, "eo", "eo"),
    LangSpec("ia", "Interlingua", "Interlingua", "Constructed", "Latin", False, "ia", "ia"),
    LangSpec("ie", "Interlingue", "Interlingue", "Constructed", "Latin", False, "ie", "ie"),
    LangSpec("tlh-Latn", "Klingon", "tlhIngan Hol", "Constructed", "Latin", False, "en", "tlh-Latn", allow_capitalized=True),
]

HEBREW_SOFIT = str.maketrans({"ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ"})
PERSIAN_FOLD = str.maketrans({"ي": "ی", "ك": "ک", "أ": "ا", "إ": "ا", "آ": "ا", "ؤ": "و", "ئ": "ی", "ة": "ه", "ٱ": "ا"})
ARABIC_FOLD = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ى": "ي", "ة": "ه", "ی": "ي", "ک": "ك"})
PERSIAN_STRIP_RE = re.compile(r"[\u064b-\u065f\u0670\u0640\u200c\u200d\u200e\u200f]")
SKIP_TOKEN_RE = re.compile(r"[-'’.,;:!?/\\()\d_\"«»\[\]{}*+@#$%^&~`|<>=]")


def normalize_word_for_script(raw: str, script: str, lang_code: str = "") -> str | None:
    """Normalize a candidate word to its 5-character script-canonical Sator token."""
    w = unicodedata.normalize("NFC", raw.strip())
    if not w or SKIP_TOKEN_RE.search(w) or any(ch.isspace() for ch in w):
        return None

    if script == "Latin":
        low = w.lower()
        if any(bad in low for bad in ("ß", "æ", "œ", "þ", "ð", "ø", "ł", "đ")):
            # Fold ł/đ/ø only if desired? Reject ligatures/special non-decomposing Latin letters for strict clarity.
            if any(bad in low for bad in ("ß", "æ", "œ")):
                return None
            low = low.replace("ł", "l").replace("đ", "d").replace("ø", "o").replace("ð", "d").replace("þ", "th")
        low = low.replace("ı", "i").replace("İ", "i")
        nfd = unicodedata.normalize("NFD", low)
        stripped = "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")
        if len(stripped) != 5:
            return None
        if not all("a" <= ch <= "z" for ch in stripped):
            return None
        return stripped.upper()

    if script == "Greek":
        low = w.lower().replace("ς", "σ")
        nfd = unicodedata.normalize("NFD", low)
        stripped = "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")
        if len(stripped) != 5:
            return None
        if not all("\u03b1" <= ch <= "\u03c9" for ch in stripped):
            return None
        return stripped.upper()

    if script == "Cyrillic":
        low = w.lower().replace("ё", "е")
        if len(low) != 5:
            return None
        if not all("\u0400" <= ch <= "\u04ff" and ch.isalpha() for ch in low):
            return None
        return low.upper()

    if script == "Hebrew":
        nfd = unicodedata.normalize("NFD", w)
        stripped = "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")
        folded = stripped.translate(HEBREW_SOFIT)
        if len(folded) != 5:
            return None
        if not all("\u05d0" <= ch <= "\u05ea" for ch in folded):
            return None
        return folded

    if script == "Arabic":
        stripped = PERSIAN_STRIP_RE.sub("", w)
        folded = stripped.translate(ARABIC_FOLD if lang_code == "ar" else PERSIAN_FOLD)
        if len(folded) != 5:
            return None
        if not all(("\u0600" <= ch <= "\u06ff" or ch == "\u06a9" or ch == "\u06cc") and ch.isalpha() for ch in folded):
            return None
        return folded

    if script == "Kana":
        if len(w) != 5:
            return None
        is_hira = all("\u3041" <= ch <= "\u3096" or ch == "\u30fc" for ch in w)
        is_kata = all("\u30a1" <= ch <= "\u30fa" or ch == "\u30fc" for ch in w)
        if not (is_hira or is_kata):
            return None
        return w

    if script == "Armenian":
        low = w.lower()
        if len(low) != 5:
            return None
        if not all("\u0561" <= ch <= "\u0587" for ch in low):
            return None
        return low.upper()

    if script == "Georgian":
        if len(w) != 5:
            return None
        if not all("\u10d0" <= ch <= "\u10ff" for ch in w):
            return None
        return w

    if script == "Hangul":
        if len(w) != 5:
            return None
        if not all("\uac00" <= ch <= "\ud7af" for ch in w):
            return None
        return w

    if script == "Devanagari":
        # Group by visible Unicode codepoints (best-effort 5-char pure Devanagari)
        if len(w) != 5:
            return None
        if not all("\u0900" <= ch <= "\u097f" for ch in w):
            return None
        return w

    return None


def _is_exact_raw(raw: str, norm: str, script: str) -> bool:
    if script in ("Hebrew", "Arabic", "Georgian", "Hangul", "Devanagari", "Kana"):
        return raw == norm
    return raw.upper() == norm


@dataclass
class AffixRule:
    kind: str  # PFX or SFX
    flag: str
    cross_product: bool
    strip: str
    add: str
    cont_flags: tuple[str, ...]
    condition: str
    _cond_re: re.Pattern[str] | None = field(default=None, init=False, repr=False)

    def __post_init__(self) -> None:
        if self.condition and self.condition != ".":
            pattern = f"^{self.condition}" if self.kind == "PFX" else f"{self.condition}$"
            try:
                self._cond_re = re.compile(pattern, re.IGNORECASE)
            except re.error:
                self._cond_re = None

    def apply(self, word: str) -> str | None:
        if self.condition != ".":
            if self._cond_re is None or not self._cond_re.search(word):
                return None
        if self.kind == "SFX":
            if self.strip:
                if not word.endswith(self.strip):
                    return None
                base = word[: -len(self.strip)]
            else:
                base = word
            return base + self.add
        else:
            if self.strip:
                if not word.startswith(self.strip):
                    return None
                base = word[len(self.strip) :]
            else:
                base = word
            return self.add + base


@dataclass
class AffixConfig:
    encoding: str = "utf-8"
    flag_mode: str = "ascii"
    forbidden_flag: str = ""
    pfx: dict[str, list[AffixRule]] = field(default_factory=lambda: defaultdict(list))
    sfx: dict[str, list[AffixRule]] = field(default_factory=lambda: defaultdict(list))


def _split_flags(raw_flags: str, flag_mode: str) -> list[str]:
    clean = raw_flags.strip()
    if not clean:
        return []
    if flag_mode == "long":
        return [clean[i : i + 2] for i in range(0, len(clean) - (len(clean) % 2), 2)]
    if flag_mode == "num":
        return [tok for tok in clean.split(",") if tok]
    return list(clean)


def _decode_bytes(raw: bytes, preferred: str) -> str:
    candidates = [preferred, "utf-8", "iso-8859-1", "latin-1"]
    seen: set[str] = set()
    for enc in candidates:
        key = enc.lower()
        if key in seen:
            continue
        seen.add(key)
        try:
            return raw.decode(enc)
        except (LookupError, UnicodeDecodeError):
            continue
    return raw.decode("utf-8", errors="replace")


def parse_affix_file(aff_path: Path) -> AffixConfig:
    raw_bytes = aff_path.read_bytes()
    encoding = "utf-8"
    for line in raw_bytes.decode("latin-1", errors="ignore").splitlines()[:100]:
        parts = line.strip().split()
        if len(parts) >= 2 and parts[0].upper() == "SET":
            declared = parts[1]
            encoding = "utf-8" if declared.upper() in ("UTF-8", "UTF8") else declared
            break

    cfg = AffixConfig(encoding=encoding)
    text = _decode_bytes(raw_bytes, encoding)
    headers: dict[tuple[str, str], bool] = {}

    for raw_line in text.splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line:
            continue
        parts = line.split()
        cmd = parts[0]
        if cmd == "FLAG" and len(parts) >= 2:
            cfg.flag_mode = parts[1].lower()
        elif cmd == "FORBIDDENWORD" and len(parts) >= 2:
            cfg.forbidden_flag = parts[1]
        elif cmd in ("SFX", "PFX") and len(parts) >= 4:
            flag = parts[1]
            if len(parts) == 4 and parts[2] in ("Y", "N") and parts[3].isdigit():
                headers[(cmd, flag)] = parts[2] == "Y"
                continue
            if len(parts) >= 5:
                strip_raw = "" if parts[2] == "0" else parts[2]
                add_field = parts[3]
                if "/" in add_field:
                    add_raw, cont_raw = add_field.split("/", 1)
                    cont_flags = tuple(_split_flags(cont_raw, cfg.flag_mode))
                else:
                    add_raw = add_field
                    cont_flags = ()
                add_clean = "" if add_raw == "0" else add_raw
                cond = parts[4]
                rule = AffixRule(
                    kind=cmd,
                    flag=flag,
                    cross_product=headers.get((cmd, flag), False),
                    strip=strip_raw,
                    add=add_clean,
                    cont_flags=cont_flags,
                    condition=cond,
                )
                target = cfg.sfx if cmd == "SFX" else cfg.pfx
                target[flag].append(rule)
    return cfg


@dataclass
class WordMeta:
    norm: str
    raw_forms: set[str] = field(default_factory=set)
    lemmas: set[str] = field(default_factory=set)
    exact: bool = False
    is_lemma: bool = False
    tier: int = 2  # 1 = Scrabble/Hunspell authoritative, 2 = Wiktionary/AllWords


def expand_hunspell(dic_path: Path, aff_path: Path, spec: LangSpec) -> dict[str, WordMeta]:
    cfg = parse_affix_file(aff_path)
    text = _decode_bytes(dic_path.read_bytes(), cfg.encoding)
    lines = text.splitlines()
    if lines and lines[0].strip().isdigit():
        lines = lines[1:]

    words_meta: dict[str, WordMeta] = {}

    def register(form: str, lemma: str, *, is_lemma: bool) -> None:
        if not form:
            return
        if not spec.caseless and not spec.allow_capitalized and form[0].isupper():
            return
        norm = normalize_word_for_script(form, spec.script, spec.code)
        if not norm:
            return
        meta = words_meta.get(norm)
        if meta is None:
            meta = WordMeta(norm=norm, tier=1)
            words_meta[norm] = meta
        else:
            meta.tier = 1
        low_form = form if spec.caseless else form.lower()
        low_lemma = lemma if spec.caseless else lemma.lower()
        if len(meta.raw_forms) < 8:
            meta.raw_forms.add(low_form)
        if len(meta.lemmas) < 8:
            meta.lemmas.add(low_lemma)
        if _is_exact_raw(low_form, norm, spec.script):
            meta.exact = True
        if is_lemma:
            meta.is_lemma = True

    for raw_line in lines:
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        token = line.split()[0]
        if "/" in token:
            base, raw_flags = token.split("/", 1)
            flags = _split_flags(raw_flags, cfg.flag_mode)
        else:
            base, flags = token, []

        if not base:
            continue
        if not spec.caseless and not spec.allow_capitalized and base[0].isupper():
            continue
        if cfg.forbidden_flag and cfg.forbidden_flag in flags:
            continue

        register(base, base, is_lemma=True)

        # Skip heavy affix expansion for very long stems (>10 chars) unless short suffix stripping could reach 5
        if len(base) > 12:
            continue

        sfx_forms: list[tuple[str, bool]] = []
        for fl in flags:
            rules = cfg.sfx.get(fl, ())
            for rule in rules:
                out = rule.apply(base)
                if not out or len(out) > 14:
                    continue
                if len(out) <= 8:
                    register(out, base, is_lemma=False)
                if len(sfx_forms) < MAX_SFX_PER_WORD:
                    sfx_forms.append((out, rule.cross_product))
                for cfl in rule.cont_flags:
                    if len(sfx_forms) >= MAX_SFX_PER_WORD:
                        break
                    for crule in cfg.sfx.get(cfl, ()):
                        cout = crule.apply(out)
                        if cout and len(cout) <= 8:
                            register(cout, base, is_lemma=False)

        for fl in flags:
            for rule in cfg.pfx.get(fl, ()):
                out = rule.apply(base)
                if out and len(out) <= 8:
                    register(out, base, is_lemma=False)
                if rule.cross_product:
                    for s_word, s_cross in sfx_forms:
                        if s_cross and len(s_word) <= 8:
                            xout = rule.apply(s_word)
                            if xout and len(xout) <= 8:
                                register(xout, base, is_lemma=False)

    return words_meta


def verify_sator_square(rows: tuple[str, ...], valid_words: set[str]) -> bool:
    if len(rows) != 5 or any(len(w) != 5 for w in rows):
        return False
    if len(set(rows)) != 5:
        return False
    if any(w not in valid_words for w in rows):
        return False
    cols_tb = tuple("".join(rows[r][c] for r in range(5)) for c in range(5))
    rows_rl = tuple(rows[4 - r][::-1] for r in range(5))
    cols_bt = tuple("".join(rows[4 - r][4 - c] for r in range(5)) for c in range(5))
    return cols_tb == rows and rows_rl == rows and cols_bt == rows


def find_sator_squares(vocab: set[str], max_count: int = MAX_SQUARES_ENUMERATE) -> tuple[list[tuple[str, ...]], bool]:
    reversibles = sorted(w for w in vocab if w != w[::-1] and w[::-1] in vocab)
    palindromes = sorted(w for w in vocab if w == w[::-1])

    rev_by_outer: dict[tuple[str, str], list[str]] = defaultdict(list)
    for w in reversibles:
        rev_by_outer[(w[0], w[4])].append(w)

    pal_by_prefix: dict[tuple[str, str], list[str]] = defaultdict(list)
    for w in palindromes:
        pal_by_prefix[(w[0], w[1])].append(w)

    seen: set[tuple[str, ...]] = set()
    squares: list[tuple[str, ...]] = []
    capped = False

    for w1 in reversibles:
        w5 = w1[::-1]
        for w2 in rev_by_outer.get((w1[1], w1[3]), ()):
            if w2 == w1 or w2 == w5:
                continue
            w4 = w2[::-1]
            for w3 in pal_by_prefix.get((w1[2], w2[2]), ()):
                if w3 in (w1, w2, w4, w5):
                    continue
                candidate = (w1, w2, w3, w4, w5)
                canonical = min(candidate, tuple(reversed(candidate)))
                if canonical not in seen and verify_sator_square(canonical, vocab):
                    seen.add(canonical)
                    squares.append(canonical)
                    if len(squares) >= max_count:
                        capped = True
                        return squares, capped
    return squares, capped


def pick_best_raw(meta: WordMeta, script: str) -> str:
    if not meta.raw_forms:
        return meta.norm.lower() if script not in ("Hebrew", "Arabic", "Georgian", "Hangul", "Devanagari", "Kana") else meta.norm
    # Prefer exact unaccented lemma, then exact unaccented form, then any lemma, then shortest form
    def key(f: str) -> tuple[int, int, str]:
        is_ex = 0 if _is_exact_raw(f, meta.norm, script) else 1
        is_lem = 0 if f in meta.lemmas else 1
        return (is_ex, is_lem, f)
    return min(meta.raw_forms, key=key)


def pick_best_lemma(meta: WordMeta, fallback: str) -> str:
    if not meta.lemmas:
        return fallback
    if fallback in meta.lemmas:
        return fallback
    return min(meta.lemmas, key=lambda l: (len(l), l))


def score_square(sq: tuple[str, ...], words_meta: dict[str, WordMeta]) -> tuple[int, int, int, int, tuple[str, ...]]:
    metas = [words_meta[w] for w in sq]
    exact_cnt = sum(1 for m in metas if m.exact)
    tier_sum = sum(m.tier for m in metas)  # lower is better (5 = all Tier-1 Scrabble/Hunspell)
    lemma_cnt = sum(1 for m in metas if m.is_lemma)
    distinct_letters = len(set("".join(sq)))
    return (-exact_cnt, tier_sum, -lemma_cnt, -distinct_letters, sq)


def download_stream(url: str, dest: Path, timeout: int = 90) -> bool:
    if dest.is_file() and dest.stat().st_size > 100:
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=timeout) as resp, tmp.open("wb") as fh:
            while True:
                chunk = resp.read(1024 * 256)
                if not chunk:
                    break
                fh.write(chunk)
        if tmp.stat().st_size > 50:
            tmp.replace(dest)
            return True
        tmp.unlink(missing_ok=True)
        return False
    except Exception as exc:
        tmp.unlink(missing_ok=True)
        print(f"  [WARN] Download failed ({url.rsplit('/', 1)[-1]}): {exc}")
        return False


def download_hunspell(spec: LangSpec) -> tuple[Path | None, Path | None]:
    if not spec.hunspell_path:
        return None, None
    lang_dir = HUNSPELL_CACHE / spec.code
    dic_path = lang_dir / "index.dic"
    aff_path = lang_dir / "index.aff"
    if dic_path.is_file() and aff_path.is_file() and dic_path.stat().st_size > 100 and aff_path.stat().st_size > 0:
        return dic_path, aff_path

    lang_dir.mkdir(parents=True, exist_ok=True)
    for fname, dest in (("index.dic", dic_path), ("index.aff", aff_path)):
        url = f"{RAW_BASE}/{spec.hunspell_path}/{fname}"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            data = urllib.request.urlopen(req, timeout=25).read()
            dest.write_bytes(data)
        except Exception as exc:
            print(f"  [SKIP] Download failed for {spec.code}/{fname}: {exc}")
            return None, None
    return dic_path, aff_path


def download_scrabble(spec: LangSpec) -> Path | None:
    if spec.code not in SCRABBLE_WORDLISTS:
        return None
    _label, url = SCRABBLE_WORDLISTS[spec.code]
    dest = SCRABBLE_CACHE / f"{spec.code}.txt"
    return dest if download_stream(url, dest, timeout=60) else None


def download_allwords(spec: LangSpec) -> Path | None:
    folder = ALLWORDS_MAP.get(spec.code)
    if not folder:
        return None
    url = f"{ALLWORDS_BASE}/{urllib.parse.quote(folder)}/{urllib.parse.quote(folder)}.txt"
    dest = ALLWORDS_CACHE / f"{spec.code}.txt"
    return dest if download_stream(url, dest, timeout=90) else None


def clean_def(text: str, max_len: int = 240) -> str:
    cleaned = re.sub(r"\s+", " ", text or "").strip()
    if len(cleaned) <= max_len:
        return cleaned
    cut = cleaned[:max_len].rsplit(" ", 1)[0].rstrip(" ,;:")
    return f"{cut}…"


def extract_wikt_section(extract: str, target_lang_name: str) -> str:
    """Extract a concise definition line from a Wiktionary plaintext extract."""
    if not extract:
        return ""
    # Try to slice the section matching the target language name (e.g. "== Spanish ==")
    base_name = target_lang_name.split("(")[0].strip()
    sec_re = re.compile(rf"(?m)^==\s*{re.escape(base_name)}\s*==\s*$")
    m = sec_re.search(extract)
    body = extract
    if m:
        rest = extract[m.end() :]
        next_sec = re.search(r"(?m)^==[^=].*?==\s*$", rest)
        body = rest[: next_sec.start()] if next_sec else rest
    # Drop subheadings and pronunciation/etymology-only noise; keep informative lines
    lines = []
    for raw_ln in body.splitlines():
        ln = raw_ln.strip()
        if not ln or ln.startswith("="):
            continue
        lines.append(ln)
    if not lines:
        return ""
    return clean_def(" ".join(lines[:3]), max_len=240)


def load_wikt_cache() -> dict[str, str]:
    if WIKT_CACHE_PATH.is_file():
        try:
            data = json.loads(WIKT_CACHE_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except (OSError, json.JSONDecodeError):
            pass
    return {}


def save_wikt_cache(cache: dict[str, str]) -> None:
    WIKT_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    WIKT_CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")


def fetch_wikt_batch(host: str, titles: list[str], lang_filter_name: str | None = None) -> dict[str, str]:
    if not titles:
        return {}
    params = {
        "action": "query",
        "prop": "extracts",
        "exintro": "0",
        "explaintext": "1",
        "redirects": "1",
        "format": "json",
        "titles": "|".join(titles[:50]),
    }
    url = f"https://{host}/w/api.php?{urllib.parse.urlencode(params)}"
    found: dict[str, str] = {}
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        data = json.loads(urllib.request.urlopen(req, timeout=18).read().decode("utf-8", "replace"))
    except Exception:
        return found

    pages = data.get("query", {}).get("pages", {})
    for pdata in pages.values():
        if "missing" in pdata:
            continue
        title = str(pdata.get("title") or "").strip()
        extract = str(pdata.get("extract") or "")
        if not title or not extract:
            continue
        if lang_filter_name:
            defn = extract_wikt_section(extract, lang_filter_name)
        else:
            lines = [ln.strip() for ln in extract.splitlines() if ln.strip() and not ln.strip().startswith("=")]
            defn = clean_def(" ".join(lines[:3]), max_len=240)
        if defn:
            found[title.lower()] = defn
            found[title] = defn
    return found


def enrich_definitions(shards: list[tuple[LangSpec, dict]], wikt_cache: dict[str, str]) -> int:
    """Batch-fetch concise Wiktionary definitions for top words in solved languages."""
    tasks: list[tuple[str, str, str | None, list[str]]] = []
    for spec, payload in shards:
        if spec.from_valencia_json or not payload["squares"]:
            continue
        # Collect unique words from top 50 squares
        seen: set[str] = set()
        needed_en: list[str] = []
        for sq in payload["squares"][:MAX_WIKT_TOP_SQUARES]:
            for tok in sq["rows"]:
                wobj = payload["words"].get(tok)
                if not wobj or wobj.get("def"):
                    continue
                raw = wobj["raw"]
                key = f"{spec.code}:{raw}"
                if key in seen:
                    continue
                seen.add(key)
                if key in wikt_cache:
                    wobj["def"] = wikt_cache[key]
                    continue
                if len(needed_en) < MAX_WIKT_WORDS_PER_LANG:
                    needed_en.append(raw)
        for i in range(0, len(needed_en), 50):
            chunk = needed_en[i : i + 50]
            tasks.append((spec.code, "en.wiktionary.org", spec.name if spec.code != "en" else "English", chunk))

    if not tasks:
        return 0

    fetched_total = 0
    results_by_lang: dict[str, dict[str, str]] = defaultdict(dict)

    print(f"Fetching Wiktionary definitions ({len(tasks)} batches across {len({t[0] for t in tasks})} languages)...")
    with ThreadPoolExecutor(max_workers=6) as pool:
        future_map = {
            pool.submit(fetch_wikt_batch, host, chunk, filter_name): (code, chunk)
            for code, host, filter_name, chunk in tasks
        }
        for fut in as_completed(future_map):
            code, _chunk = future_map[fut]
            res = fut.result()
            results_by_lang[code].update(res)

    # Apply results and record cache (including negative markers as empty string to avoid re-fetching)
    for spec, payload in shards:
        if spec.from_valencia_json:
            continue
        found = results_by_lang.get(spec.code, {})
        for sq in payload["squares"][:MAX_WIKT_TOP_SQUARES]:
            for tok in sq["rows"]:
                wobj = payload["words"].get(tok)
                if not wobj or wobj.get("def"):
                    continue
                raw = wobj["raw"]
                key = f"{spec.code}:{raw}"
                defn = found.get(raw) or found.get(raw.lower()) or ""
                if defn:
                    wobj["def"] = defn
                    wikt_cache[key] = defn
                    fetched_total += 1
                else:
                    wikt_cache.setdefault(key, "")

    save_wikt_cache(wikt_cache)
    return fetched_total


def build_from_valencia_json(spec: LangSpec, valencia_data: dict) -> dict:
    """Reuse verified AVL/DIEC2/DCVB squares and definitions read-only from Sator-Valencia."""
    corpus_key = "valencia" if spec.code == "ca-valencia" else "catala"
    all_squares = valencia_data.get("squares", [])
    words_src = valencia_data.get("words", {})

    filtered = [
        sq for sq in all_squares
        if corpus_key in sq.get("corpora", [])
        and ((corpus_key == "valencia" and sq.get("avlVerified")) or (corpus_key == "catala" and sq.get("diec2Verified")))
    ]
    exact_count_total = sum(1 for sq in filtered if sq.get("exactCount") == 5)
    stored = filtered[:MAX_STORED_SQUARES]

    out_squares = []
    used_tokens: set[str] = set()
    for i, sq in enumerate(stored, start=1):
        rows = sq["rows"]
        used_tokens.update(rows)
        out_squares.append({
            "id": sq["id"],
            "index": i,
            "rows": rows,
            "exactCount": sq.get("exactCount", 0),
            "lemmaCount": sum(1 for r in rows if words_src.get(r, {}).get("lemma") == words_src.get(r, {}).get("raw")),
            "verified": True,
        })

    out_words = {}
    for tok in sorted(used_tokens):
        w = words_src.get(tok)
        if not w:
            continue
        out_words[tok] = {
            "norm": w["norm"],
            "raw": w["raw"],
            "lemma": w.get("lemma") or w["raw"],
            "exact": bool(w.get("exact", False)),
            "def": w.get("def") or w.get("dcvbDef") or "",
        }

    return {
        "meta": {
            "code": spec.code,
            "name": spec.name,
            "nativeName": spec.native_name,
            "family": spec.family,
            "script": spec.script,
            "rtl": spec.rtl,
            "wiktCode": spec.wikt_code,
            "source": "AVL DNV · Sator-Valencia" if spec.code == "ca-valencia" else "IEC DIEC2 · Sator-Valencia",
            "vocabCount": valencia_data.get("meta", {}).get("totalVocab", len(out_words)),
            "totalSquaresFound": len(filtered),
            "exactSquaresFound": exact_count_total,
            "storedSquares": len(out_squares),
            "searchCapped": False,
        },
        "words": out_words,
        "squares": out_squares,
    }


def _ingest_word_token(
    words_meta: dict[str, WordMeta],
    raw: str,
    spec: LangSpec,
    *,
    tier: int,
    allow_all_caps: bool = False,
) -> None:
    w = raw.strip()
    if not w or len(w) > 12:
        return
    if not spec.caseless and not spec.allow_capitalized and w[0].isupper():
        if not (allow_all_caps and w.isupper()):
            return
    norm = normalize_word_for_script(w, spec.script, spec.code)
    if not norm:
        return
    low_w = w if spec.caseless else w.lower()
    meta = words_meta.get(norm)
    if meta is None:
        words_meta[norm] = WordMeta(
            norm=norm,
            raw_forms={low_w},
            lemmas={low_w},
            exact=_is_exact_raw(low_w, norm, spec.script),
            is_lemma=True,
            tier=tier,
        )
    else:
        if len(meta.raw_forms) < 8:
            meta.raw_forms.add(low_w)
        if _is_exact_raw(low_w, norm, spec.script):
            meta.exact = True
        if tier < meta.tier:
            meta.tier = tier


def _ingest_comma_stream(words_meta: dict[str, WordMeta], path: Path, spec: LangSpec, *, tier: int) -> None:
    """Memory-friendly streaming reader for comma-separated multi-million-word files."""
    tail = ""
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        while True:
            chunk = fh.read(1024 * 512)
            if not chunk:
                break
            data = tail + chunk
            parts = data.split(",")
            tail = parts.pop()
            for tok in parts:
                if tok:
                    _ingest_word_token(words_meta, tok, spec, tier=tier)
        if tail:
            for tok in tail.replace("\n", ",").split(","):
                if tok:
                    _ingest_word_token(words_meta, tok, spec, tier=tier)


def _ingest_line_file(
    words_meta: dict[str, WordMeta],
    path: Path,
    spec: LangSpec,
    *,
    tier: int,
    allow_all_caps: bool = True,
) -> None:
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        for raw_ln in fh:
            s = raw_ln.strip()
            if not s or s.startswith("#"):
                continue
            tok = s.split()[0]
            if tok:
                _ingest_word_token(words_meta, tok, spec, tier=tier, allow_all_caps=allow_all_caps)


def solve_language(spec: LangSpec, valencia_data: dict | None, *, skip_allwords: bool = False) -> tuple[LangSpec, dict | None]:
    if spec.from_valencia_json:
        if not valencia_data:
            return spec, None
        payload = build_from_valencia_json(spec, valencia_data)
        print(f"  [OK] {spec.code:12s} ({spec.script:10s}) — {payload['meta']['totalSquaresFound']:6d} squares ({payload['meta']['exactSquaresFound']:5d} exact) [verified reuse]")
        return spec, payload

    t0 = time.perf_counter()
    words_meta: dict[str, WordMeta] = {}
    sources_used: list[str] = []

    # Tier 1a: Hunspell (with affix expansion)
    dic_path, aff_path = download_hunspell(spec)
    if dic_path and aff_path:
        try:
            words_meta = expand_hunspell(dic_path, aff_path, spec)
            sources_used.append(f"Hunspell ({spec.hunspell_path})")
        except Exception as exc:
            print(f"  [WARN] {spec.code:12s} Hunspell expand failed: {exc}")

    # Tier 1b: Official Scrabble dictionary
    scrab_path = download_scrabble(spec)
    if scrab_path is not None:
        scrab_label, _url = SCRABBLE_WORDLISTS[spec.code]
        try:
            _ingest_line_file(words_meta, scrab_path, spec, tier=1, allow_all_caps=True)
            sources_used.insert(0, scrab_label)
        except Exception as exc:
            print(f"  [WARN] {spec.code:12s} Scrabble ingest failed: {exc}")

    # Tier 2: Wiktionary/Kaikki + LibreOffice multilingual wordlist
    if not skip_allwords and spec.code in ALLWORDS_MAP:
        aw_path = download_allwords(spec)
        if aw_path is not None:
            try:
                _ingest_comma_stream(words_meta, aw_path, spec, tier=2)
                sources_used.append("Wiktionary/Kaikki")
            except Exception as exc:
                print(f"  [WARN] {spec.code:12s} AllWords ingest failed: {exc}")

    if not words_meta:
        print(f"  [SKIP] {spec.code:12s} — no dictionary data available")
        return spec, None

    source_label = " + ".join(sources_used) if sources_used else spec.code
    vocab = set(words_meta.keys())
    raw_squares, capped = find_sator_squares(vocab, max_count=MAX_SQUARES_ENUMERATE)
    raw_squares.sort(key=lambda sq: score_square(sq, words_meta))

    exact_total = sum(1 for sq in raw_squares if all(words_meta[w].exact for w in sq))
    stored = raw_squares[:MAX_STORED_SQUARES]

    out_squares = []
    used_tokens: set[str] = set()
    for i, sq in enumerate(stored, start=1):
        used_tokens.update(sq)
        out_squares.append({
            "id": "-".join(sq),
            "index": i,
            "rows": list(sq),
            "exactCount": sum(1 for w in sq if words_meta[w].exact),
            "lemmaCount": sum(1 for w in sq if words_meta[w].is_lemma),
            "verified": False,
        })

    out_words = {}
    for tok in sorted(used_tokens):
        meta = words_meta[tok]
        raw = pick_best_raw(meta, spec.script)
        lemma = pick_best_lemma(meta, raw)
        out_words[tok] = {
            "norm": tok,
            "raw": raw,
            "lemma": lemma,
            "exact": meta.exact,
            "def": "",
        }

    dt = time.perf_counter() - t0
    cap_tag = "+" if capped else ""
    print(f"  [OK] {spec.code:12s} ({spec.script:10s}) — vocab={len(vocab):6d} | {len(raw_squares):6d}{cap_tag} squares ({exact_total:5d} exact) [{dt:.2f}s]  [{source_label}]")

    return spec, {
        "meta": {
            "code": spec.code,
            "name": spec.name,
            "nativeName": spec.native_name,
            "family": spec.family,
            "script": spec.script,
            "rtl": spec.rtl,
            "wiktCode": spec.wikt_code,
            "source": source_label,
            "vocabCount": len(vocab),
            "totalSquaresFound": len(raw_squares),
            "exactSquaresFound": exact_total,
            "storedSquares": len(out_squares),
            "searchCapped": capped,
        },
        "words": out_words,
        "squares": out_squares,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="AlphaSator Universal Solver")
    parser.add_argument(
        "--only",
        default="",
        help="Comma-separated language codes to re-solve incrementally (e.g. en,it,de,nl,fr)",
    )
    parser.add_argument(
        "--skip-defs",
        action="store_true",
        help="Skip Wiktionary definition enrichment",
    )
    parser.add_argument(
        "--skip-allwords",
        action="store_true",
        help="Skip Tier-2 AllWords downloads/ingestion",
    )
    args = parser.parse_args()
    only_codes = {c.strip() for c in args.only.split(",") if c.strip()}

    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    LANG_OUT_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    valencia_data = None
    if SATOR_VALENCIA_JSON is not None and SATOR_VALENCIA_JSON.is_file():
        valencia_data = json.loads(SATOR_VALENCIA_JSON.read_text(encoding="utf-8"))

    target_specs = [s for s in LANG_CATALOG if not only_codes or s.code in only_codes]
    print(f"=== AlphaSator Universal Solver ({len(target_specs)} target languages) ===")
    print(f"Pre-fetching Tier-1 (Hunspell + Scrabble) and Tier-2 (Wiktionary/Kaikki) to {CACHE_DIR} ...")
    with ThreadPoolExecutor(max_workers=8) as pool:
        futs = []
        for spec in target_specs:
            if spec.from_valencia_json:
                continue
            if spec.hunspell_path:
                futs.append(pool.submit(download_hunspell, spec))
            if spec.code in SCRABBLE_WORDLISTS:
                futs.append(pool.submit(download_scrabble, spec))
            if not args.skip_allwords and spec.code in ALLWORDS_MAP:
                futs.append(pool.submit(download_allwords, spec))
        for f in as_completed(futs):
            f.result()

    print("Expanding vocabularies and solving 5x5 Sator squares ...")
    solved_map: dict[str, dict] = {}
    if only_codes:
        for shard_file in LANG_OUT_DIR.glob("*.json"):
            try:
                solved_map[shard_file.stem] = json.loads(shard_file.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                pass

    solved_shards_for_defs: list[tuple[LangSpec, dict]] = []
    for spec in target_specs:
        _sp, payload = solve_language(spec, valencia_data, skip_allwords=args.skip_allwords)
        if payload is not None:
            solved_map[spec.code] = payload
            solved_shards_for_defs.append((spec, payload))
            shard_path = LANG_OUT_DIR / f"{spec.code}.json"
            shard_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    if not args.skip_defs and solved_shards_for_defs:
        wikt_cache = load_wikt_cache()
        fetched = enrich_definitions(solved_shards_for_defs, wikt_cache)
        print(f"Wiktionary enrichment complete: {fetched} new definitions cached/applied.")
        for spec, payload in solved_shards_for_defs:
            if spec.from_valencia_json:
                continue
            shard_path = LANG_OUT_DIR / f"{spec.code}.json"
            shard_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    summaries = []
    total_squares_global = 0
    total_exact_global = 0
    total_vocab_global = 0
    scripts_with_squares: set[str] = set()

    for spec in LANG_CATALOG:
        payload = solved_map.get(spec.code)
        if not payload:
            continue
        meta = payload["meta"]
        total_squares_global += meta["totalSquaresFound"]
        total_exact_global += meta["exactSquaresFound"]
        total_vocab_global += meta["vocabCount"]
        if meta["totalSquaresFound"] > 0:
            scripts_with_squares.add(spec.script)

        top_sq = payload["squares"][0] if payload["squares"] else None
        top_words = (
            [payload["words"].get(tok, {}).get("raw", tok.lower()) for tok in top_sq["rows"]]
            if top_sq
            else []
        )

        freq: dict[str, int] = defaultdict(int)
        for sq in payload["squares"][:60]:
            for tok in sq["rows"]:
                freq[tok] += 1
        quick_chips = [tok for tok, _ in sorted(freq.items(), key=lambda kv: (-kv[1], kv[0]))[:8]]

        summaries.append({
            **meta,
            "topSquare": top_sq["rows"] if top_sq else None,
            "topWords": top_words,
            "quickChips": quick_chips,
        })

    summaries.sort(key=lambda s: (-s["totalSquaresFound"], -s["exactSquaresFound"], s["name"]))

    langs_with_squares = sum(1 for s in summaries if s["totalSquaresFound"] > 0)
    index_payload = {
        "meta": {
            "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "languagesAnalyzed": len(summaries),
            "languagesWithSquares": langs_with_squares,
            "totalSquaresGlobal": total_squares_global,
            "totalExactSquaresGlobal": total_exact_global,
            "totalVocabGlobal": total_vocab_global,
            "scriptsCovered": sorted(scripts_with_squares),
        },
        "languages": summaries,
    }

    index_path = PUBLIC_DATA_DIR / "index.json"
    index_path.write_text(json.dumps(index_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n=== AlphaSator Global Census ===")
    print(f"Languages analyzed : {len(summaries)}")
    print(f"Languages w/squares: {langs_with_squares}")
    print(f"Scripts solved     : {', '.join(sorted(scripts_with_squares))}")
    print(f"Total 5x5 squares  : {total_squares_global:,} ({total_exact_global:,} exact)")
    print(f"Total 5-letter voc : {total_vocab_global:,}")
    print(f"Output written to  : {PUBLIC_DATA_DIR}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
