import type {
  CustomSolveDiagnostics,
  LanguageDataset,
  LanguageSummary,
  SatorSquare,
  SatorWord,
} from '../types';
import {
  type CustomParseOptions,
  type ParseProgressFn,
  type RawFileInput,
  type ResolvedScript,
  detectScriptFromTokens,
  parseDictionaryInputs,
} from './dictionaryParser';
import { verifySatorSymmetry } from './satorSearch';

const MAX_STORED_CUSTOM_SQUARES = 500;
const MAX_ENUMERATE_CUSTOM_SQUARES = 50_000;

const HEBREW_SOFIT: Record<string, string> = {
  ך: 'כ',
  ם: 'מ',
  ן: 'נ',
  ף: 'פ',
  ץ: 'צ',
};

const PERSIAN_FOLD: Record<string, string> = {
  ي: 'ی',
  ك: 'ک',
  أ: 'ا',
  إ: 'ا',
  آ: 'ا',
  ؤ: 'و',
  ئ: 'ی',
  ة: 'ه',
  ٱ: 'ا',
};

const ARABIC_FOLD: Record<string, string> = {
  أ: 'ا',
  إ: 'ا',
  آ: 'ا',
  ٱ: 'ا',
  ى: 'ي',
  ة: 'ه',
  ی: 'ي',
  ک: 'ك',
};

const SKIP_TOKEN_RE = /[-'’.,;:!?/\\()\d_"«»[\]{}*+@#$%^&~`|<>=]/;

export function normalizeCustomWord(
  raw: string,
  script: ResolvedScript,
  normalizeDiacritics: boolean = true,
): string | null {
  const w = raw.normalize('NFC').trim();
  if (!w || SKIP_TOKEN_RE.test(w) || /\s/.test(w)) return null;

  if (script === 'Latin') {
    let low = w.toLowerCase();
    if (low.includes('ß') || low.includes('æ') || low.includes('œ')) return null;
    if (normalizeDiacritics) {
      low = low
        .replace(/ı/g, 'i')
        .replace(/ł/g, 'l')
        .replace(/đ/g, 'd')
        .replace(/ø/g, 'o')
        .replace(/ð/g, 'd')
        .replace(/þ/g, 'th')
        .normalize('NFD')
        .replace(/\p{M}/gu, '');
    }
    if (Array.from(low).length !== 5) return null;
    if (normalizeDiacritics && !/^[a-z]{5}$/.test(low)) return null;
    if (!normalizeDiacritics && !/^\p{L}{5}$/u.test(low)) return null;
    return low.toUpperCase();
  }

  if (script === 'Greek') {
    let low = w.toLowerCase().replace(/ς/g, 'σ');
    if (normalizeDiacritics) {
      low = low.normalize('NFD').replace(/\p{M}/gu, '');
    }
    const chars = Array.from(low);
    if (chars.length !== 5) return null;
    if (normalizeDiacritics && !chars.every((c) => c >= '\u03b1' && c <= '\u03c9')) return null;
    return low.toUpperCase();
  }

  if (script === 'Cyrillic') {
    const low = normalizeDiacritics ? w.toLowerCase().replace(/ё/g, 'е') : w.toLowerCase();
    const chars = Array.from(low);
    if (chars.length !== 5) return null;
    if (!chars.every((c) => c >= '\u0400' && c <= '\u04ff' && /\p{L}/u.test(c))) return null;
    return low.toUpperCase();
  }

  if (script === 'Hebrew') {
    const stripped = normalizeDiacritics ? w.normalize('NFD').replace(/\p{M}/gu, '') : w;
    let folded = '';
    for (const ch of stripped) {
      folded += normalizeDiacritics ? (HEBREW_SOFIT[ch] ?? ch) : ch;
    }
    const chars = Array.from(folded);
    if (chars.length !== 5) return null;
    if (!chars.every((c) => c >= '\u05d0' && c <= '\u05ea')) return null;
    return folded;
  }

  if (script === 'Arabic') {
    const stripped = normalizeDiacritics
      ? w.replace(/[\u064b-\u065f\u0670\u0640\u200c\u200d\u200e\u200f]/g, '')
      : w;
    const isPersian = /[یپچژگک]/.test(stripped);
    const table = isPersian ? PERSIAN_FOLD : ARABIC_FOLD;
    let folded = '';
    for (const ch of stripped) {
      folded += normalizeDiacritics ? (table[ch] ?? ch) : ch;
    }
    const chars = Array.from(folded);
    if (chars.length !== 5) return null;
    if (
      !chars.every(
        (c) => ((c >= '\u0600' && c <= '\u06ff') || c === '\u06a9' || c === '\u06cc') && /\p{L}/u.test(c),
      )
    ) {
      return null;
    }
    return folded;
  }

  if (script === 'Armenian') {
    const low = w.toLowerCase();
    const chars = Array.from(low);
    if (chars.length !== 5) return null;
    if (!chars.every((c) => c >= '\u0561' && c <= '\u0587')) return null;
    return low.toUpperCase();
  }

  if (script === 'Georgian') {
    const chars = Array.from(w);
    if (chars.length !== 5) return null;
    if (!chars.every((c) => c >= '\u10d0' && c <= '\u10ff')) return null;
    return w;
  }

  if (script === 'Hangul') {
    const chars = Array.from(w);
    if (chars.length !== 5) return null;
    if (!chars.every((c) => c >= '\uac00' && c <= '\ud7af')) return null;
    return w;
  }

  if (script === 'Devanagari') {
    const chars = Array.from(w);
    if (chars.length !== 5) return null;
    if (!chars.every((c) => c >= '\u0900' && c <= '\u097f')) return null;
    return w;
  }

  if (script === 'Kana') {
    const chars = Array.from(w);
    if (chars.length !== 5) return null;
    const isHira = chars.every((c) => (c >= '\u3041' && c <= '\u3096') || c === '\u30fc');
    const isKata = chars.every((c) => (c >= '\u30a1' && c <= '\u30fa') || c === '\u30fc');
    if (!isHira && !isKata) return null;
    return w;
  }

  // Universal fallback: any 5 Unicode letters
  const cleaned = normalizeDiacritics ? w.normalize('NFD').replace(/\p{M}/gu, '') : w;
  const chars = Array.from(cleaned);
  if (chars.length !== 5) return null;
  if (!chars.every((c) => /\p{L}/u.test(c))) return null;
  return cleaned.toUpperCase();
}

type WordMeta = {
  norm: string;
  rawForms: Set<string>;
  lemmas: Set<string>;
  exact: boolean;
  isLemma: boolean;
  def: string;
};

function isExactForm(raw: string, norm: string, script: ResolvedScript): boolean {
  if (
    script === 'Hebrew' ||
    script === 'Arabic' ||
    script === 'Georgian' ||
    script === 'Hangul' ||
    script === 'Devanagari' ||
    script === 'Kana'
  ) {
    return raw === norm;
  }
  return raw.toUpperCase() === norm;
}

function isCaselessScript(script: ResolvedScript): boolean {
  return (
    script === 'Hebrew' ||
    script === 'Arabic' ||
    script === 'Georgian' ||
    script === 'Hangul' ||
    script === 'Devanagari' ||
    script === 'Kana'
  );
}

function reverseStr(s: string): string {
  return Array.from(s).reverse().join('');
}

export type CustomSolveResult = {
  summary: LanguageSummary;
  dataset: LanguageDataset;
  diagnostics: CustomSolveDiagnostics;
};

export function solveCustomDictionary(
  inputs: RawFileInput[],
  pastedText: string | undefined,
  options: CustomParseOptions,
  onProgress?: ParseProgressFn,
): CustomSolveResult {
  const t0 = performance.now();

  const parsed = parseDictionaryInputs(inputs, pastedText, onProgress);
  const resolvedScript: ResolvedScript =
    options.script === 'auto' ? detectScriptFromTokens(parsed.entries) : options.script;
  const rtl = resolvedScript === 'Hebrew' || resolvedScript === 'Arabic';
  const caseless = isCaselessScript(resolvedScript);

  onProgress?.(
    `Normalizing ${parsed.entries.length.toLocaleString()} entries (${resolvedScript})…`,
    58,
  );

  const wordsMeta = new Map<string, WordMeta>();
  for (const entry of parsed.entries) {
    const raw = entry.raw.trim();
    if (!raw) continue;
    const firstChar = Array.from(raw)[0] ?? '';
    const isUpperStart = !caseless && firstChar !== firstChar.toLowerCase() && firstChar === firstChar.toUpperCase();
    const isAllCaps = !caseless && raw.length > 1 && raw === raw.toUpperCase() && raw !== raw.toLowerCase();

    if (isUpperStart && !options.includeCapitalized && !(options.includeAllCaps && isAllCaps)) {
      continue;
    }

    const norm = normalizeCustomWord(raw, resolvedScript, options.normalizeDiacritics);
    if (!norm) continue;

    const lowRaw = caseless ? raw : raw.toLowerCase();
    const lowLemma = caseless ? (entry.lemma || raw) : (entry.lemma || raw).toLowerCase();
    let meta = wordsMeta.get(norm);
    if (!meta) {
      meta = {
        norm,
        rawForms: new Set(),
        lemmas: new Set(),
        exact: false,
        isLemma: false,
        def: '',
      };
      wordsMeta.set(norm, meta);
    }
    if (meta.rawForms.size < 8) meta.rawForms.add(lowRaw);
    if (meta.lemmas.size < 8) meta.lemmas.add(lowLemma);
    if (isExactForm(lowRaw, norm, resolvedScript)) meta.exact = true;
    if (entry.isLemma) meta.isLemma = true;
    if (entry.def && !meta.def) meta.def = entry.def;
  }

  const vocab = Array.from(wordsMeta.keys());
  const vocabSet = new Set(vocab);
  const reversibles: string[] = [];
  const palindromes: string[] = [];

  for (const w of vocab) {
    const rev = reverseStr(w);
    if (w === rev) {
      palindromes.push(w);
    } else if (vocabSet.has(rev)) {
      reversibles.push(w);
    }
  }
  reversibles.sort();
  palindromes.sort();

  onProgress?.(
    `Solving 5×5 Sator squares (${reversibles.length.toLocaleString()} reversibles, ${palindromes.length.toLocaleString()} palindromes)…`,
    72,
  );

  const revByOuter = new Map<string, string[]>();
  for (const w of reversibles) {
    const chars = Array.from(w);
    const key = `${chars[0]}|${chars[4]}`;
    let list = revByOuter.get(key);
    if (!list) {
      list = [];
      revByOuter.set(key, list);
    }
    list.push(w);
  }

  const palByPrefix = new Map<string, string[]>();
  for (const w of palindromes) {
    const chars = Array.from(w);
    const key = `${chars[0]}|${chars[1]}`;
    let list = palByPrefix.get(key);
    if (!list) {
      list = [];
      palByPrefix.set(key, list);
    }
    list.push(w);
  }

  const seen = new Set<string>();
  const rawSquares: string[][] = [];
  let capped = false;

  outerLoop: for (let idx = 0; idx < reversibles.length; idx += 1) {
    const w1 = reversibles[idx];
    const c1 = Array.from(w1);
    const w5 = reverseStr(w1);
    const candidates2 = revByOuter.get(`${c1[1]}|${c1[3]}`);
    if (!candidates2) continue;

    for (const w2 of candidates2) {
      if (w2 === w1 || w2 === w5) continue;
      const c2 = Array.from(w2);
      const w4 = reverseStr(w2);
      const candidates3 = palByPrefix.get(`${c1[2]}|${c2[2]}`);
      if (!candidates3) continue;

      for (const w3 of candidates3) {
        if (w3 === w1 || w3 === w2 || w3 === w4 || w3 === w5) continue;
        const cand = [w1, w2, w3, w4, w5];
        const revCand = [w5, w4, w3, w2, w1];
        const keyFwd = cand.join('-');
        const keyRev = revCand.join('-');
        const canonicalKey = keyFwd <= keyRev ? keyFwd : keyRev;
        const canonical = keyFwd <= keyRev ? cand : revCand;

        if (!seen.has(canonicalKey) && verifySatorSymmetry(canonical)) {
          seen.add(canonicalKey);
          rawSquares.push(canonical);
          if (rawSquares.length >= MAX_ENUMERATE_CUSTOM_SQUARES) {
            capped = true;
            break outerLoop;
          }
        }
      }
    }
  }

  onProgress?.(`Ranking ${rawSquares.length.toLocaleString()} squares…`, 92);

  // Score: exactCount desc, lemmaCount desc, distinct letters desc, id asc
  const scored = rawSquares.map((sq) => {
    let exactCount = 0;
    let lemmaCount = 0;
    const letterSet = new Set<string>();
    for (const w of sq) {
      const m = wordsMeta.get(w);
      if (m?.exact) exactCount += 1;
      if (m?.isLemma) lemmaCount += 1;
      for (const ch of w) letterSet.add(ch);
    }
    return {
      sq,
      id: sq.join('-'),
      exactCount,
      lemmaCount,
      distinct: letterSet.size,
    };
  });

  scored.sort(
    (a, b) =>
      b.exactCount - a.exactCount ||
      b.lemmaCount - a.lemmaCount ||
      b.distinct - a.distinct ||
      a.id.localeCompare(b.id),
  );

  const exactSquaresFound = scored.filter((s) => s.exactCount === 5).length;
  const stored = scored.slice(0, MAX_STORED_CUSTOM_SQUARES);

  const outSquares: SatorSquare[] = stored.map((s, i) => ({
    id: s.id,
    index: i + 1,
    rows: s.sq,
    exactCount: s.exactCount,
    lemmaCount: s.lemmaCount,
    verified: true,
  }));

  const outWords: Record<string, SatorWord> = {};
  for (const sq of outSquares) {
    for (const tok of sq.rows) {
      if (outWords[tok]) continue;
      const meta = wordsMeta.get(tok);
      const rawForms = meta ? Array.from(meta.rawForms) : [];
      rawForms.sort((a, b) => {
        const ae = isExactForm(a, tok, resolvedScript) ? 0 : 1;
        const be = isExactForm(b, tok, resolvedScript) ? 0 : 1;
        if (ae !== be) return ae - be;
        const al = meta?.lemmas.has(a) ? 0 : 1;
        const bl = meta?.lemmas.has(b) ? 0 : 1;
        if (al !== bl) return al - bl;
        return a.localeCompare(b);
      });
      const bestRaw = rawForms[0] ?? (caseless ? tok : tok.toLowerCase());
      const lemmas = meta ? Array.from(meta.lemmas) : [];
      const bestLemma = lemmas.includes(bestRaw)
        ? bestRaw
        : lemmas.sort((a, b) => a.length - b.length || a.localeCompare(b))[0] ?? bestRaw;

      outWords[tok] = {
        norm: tok,
        raw: bestRaw,
        lemma: bestLemma,
        exact: meta?.exact ?? true,
        def: meta?.def ?? '',
      };
    }
  }

  const freq = new Map<string, number>();
  for (const sq of outSquares.slice(0, 60)) {
    for (const tok of sq.rows) {
      freq.set(tok, (freq.get(tok) ?? 0) + 1);
    }
  }
  const quickChips = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([tok]) => tok);

  const topSq = outSquares[0] ?? null;
  const topWords = topSq ? topSq.rows.map((tok) => outWords[tok]?.raw ?? tok.toLowerCase()) : [];

  const elapsedMs = Math.round(performance.now() - t0);
  const customId = `custom-${Date.now().toString(36)}`;
  const displayName =
    options.dictionaryName?.trim() ||
    (inputs[0]?.name ? inputs[0].name.replace(/\.[^.]+$/, '') : 'Custom Dictionary');

  const sourceLabel = `Custom (${parsed.formatsDetected.join(', ') || 'text'})`;

  const metaBase = {
    code: customId,
    name: displayName,
    nativeName: displayName,
    family: 'Custom',
    script: resolvedScript,
    rtl,
    wiktCode: 'en',
    source: sourceLabel,
    vocabCount: vocab.length,
    totalSquaresFound: scored.length,
    exactSquaresFound,
    storedSquares: outSquares.length,
    searchCapped: capped,
    isCustom: true,
  };

  const summary: LanguageSummary = {
    ...metaBase,
    topSquare: topSq ? topSq.rows : null,
    topWords,
    quickChips,
  };

  const dataset: LanguageDataset = {
    meta: metaBase,
    words: outWords,
    squares: outSquares,
  };

  const diagnostics: CustomSolveDiagnostics = {
    formatsDetected: parsed.formatsDetected,
    filesProcessed: parsed.filesProcessed,
    rawEntriesCount: parsed.rawEntriesCount,
    fiveLetterCount: vocab.length,
    reversiblesCount: reversibles.length,
    palindromesCount: palindromes.length,
    totalSquaresFound: scored.length,
    exactSquaresFound,
    elapsedMs,
    detectedScript: resolvedScript,
    affixExpanded: parsed.affixExpanded,
    searchCapped: capped,
  };

  onProgress?.('Done', 100);
  return { summary, dataset, diagnostics };
}

export function exportSquaresAsJson(dataset: LanguageDataset): string {
  return JSON.stringify(dataset, null, 2);
}

export function exportSquaresAsCsv(dataset: LanguageDataset): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = ['index,w1,w2,w3,w4,w5,exactCount,lemmaCount,rawForms'];
  for (const sq of dataset.squares) {
    const raws = sq.rows.map((r) => dataset.words[r]?.raw ?? r.toLowerCase()).join(' ');
    lines.push(
      [
        String(sq.index),
        ...sq.rows.map(esc),
        String(sq.exactCount),
        String(sq.lemmaCount),
        esc(raws),
      ].join(','),
    );
  }
  return lines.join('\n');
}
