import { gunzipSync, unzipSync } from 'fflate';

export type ScriptChoice =
  | 'auto'
  | 'Latin'
  | 'Cyrillic'
  | 'Greek'
  | 'Hebrew'
  | 'Arabic'
  | 'Armenian'
  | 'Georgian'
  | 'Hangul'
  | 'Devanagari'
  | 'Kana'
  | 'Universal';

export type ResolvedScript = Exclude<ScriptChoice, 'auto'>;

export type CustomParseOptions = {
  script: ScriptChoice;
  normalizeDiacritics: boolean;
  includeCapitalized: boolean;
  includeAllCaps: boolean;
  dictionaryName?: string;
};

export type RawFileInput = {
  name: string;
  buffer: Uint8Array;
};

export type ExtractedEntry = {
  raw: string;
  lemma?: string;
  def?: string;
  isLemma?: boolean;
};

export type ParsedDictionaryResult = {
  entries: ExtractedEntry[];
  formatsDetected: string[];
  filesProcessed: string[];
  affixExpanded: boolean;
  rawEntriesCount: number;
};

export type ParseProgressFn = (stage: string, percent: number, detail?: string) => void;

const MAX_SFX_PER_WORD = 400;
const MAX_TOTAL_ENTRIES = 1_500_000;

function getExt(filename: string): string {
  const clean = filename.toLowerCase().trim();
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx) : '';
}

function stripExt(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(0, idx) : filename;
}

function normalizeTextDecoderEncoding(declared: string): string {
  const key = declared.trim().toLowerCase();
  if (!key) return 'utf-8';
  if (key === 'utf8' || key === 'utf-8') return 'utf-8';
  if (key === 'iso8859-1' || key === 'iso-8859-1' || key === 'latin1' || key === 'latin-1') {
    return 'windows-1252';
  }
  if (key === 'iso8859-2' || key === 'iso-8859-2' || key === 'latin2' || key === 'latin-2') {
    return 'iso-8859-2';
  }
  if (key === 'iso8859-15' || key === 'iso-8859-15' || key === 'latin9') {
    return 'iso-8859-15';
  }
  if (key === 'microsoft-cp1251' || key === 'cp1251') return 'windows-1251';
  if (key === 'microsoft-cp1252' || key === 'cp1252') return 'windows-1252';
  if (key === 'koi8-r') return 'koi8-r';
  return key;
}

export function decodeSmartBytes(bytes: Uint8Array, preferredEncoding?: string): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }

  const candidates: string[] = [];
  if (preferredEncoding) {
    candidates.push(normalizeTextDecoderEncoding(preferredEncoding));
  }
  candidates.push('utf-8', 'windows-1252', 'iso-8859-1');

  const seen = new Set<string>();
  for (const enc of candidates) {
    if (seen.has(enc)) continue;
    seen.add(enc);
    try {
      const dec = new TextDecoder(enc, { fatal: enc === 'utf-8' });
      return dec.decode(bytes);
    } catch {
      // try next fallback encoding
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function sniffHunspellEncoding(bytes: Uint8Array): string | undefined {
  const sample = new TextDecoder('iso-8859-1').decode(bytes.subarray(0, 4096));
  for (const line of sample.split(/\r?\n/).slice(0, 100)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 2 && parts[0].toUpperCase() === 'SET') {
      return parts[1];
    }
  }
  return undefined;
}

function flattenArchives(inputs: RawFileInput[], formats: Set<string>): RawFileInput[] {
  const out: RawFileInput[] = [];
  for (const input of inputs) {
    const ext = getExt(input.name);
    if (ext === '.gz') {
      formats.add('GZIP');
      try {
        const decompressed = gunzipSync(input.buffer);
        const innerName = stripExt(input.name) || 'dictionary.txt';
        out.push(...flattenArchives([{ name: innerName, buffer: decompressed }], formats));
      } catch {
        // Fallback: keep raw if not valid gzip
        out.push(input);
      }
      continue;
    }

    if (ext === '.zip' || ext === '.oxt') {
      formats.add(ext === '.oxt' ? 'LibreOffice OXT' : 'ZIP');
      try {
        const files = unzipSync(input.buffer);
        for (const [entryPath, data] of Object.entries(files)) {
          if (!data || data.length === 0) continue;
          if (entryPath.endsWith('/') || entryPath.includes('__MACOSX/')) continue;
          const baseName = entryPath.split('/').pop() || entryPath;
          const innerExt = getExt(baseName);
          if (
            innerExt === '.dic' ||
            innerExt === '.aff' ||
            innerExt === '.txt' ||
            innerExt === '.csv' ||
            innerExt === '.tsv' ||
            innerExt === '.json' ||
            innerExt === '.jsonl' ||
            innerExt === '.ndjson' ||
            innerExt === '.xml' ||
            innerExt === '.xdxf' ||
            innerExt === '.dsl' ||
            innerExt === '.md' ||
            innerExt === '.html' ||
            innerExt === '.htm' ||
            innerExt === '.lst' ||
            innerExt === '.words' ||
            innerExt === '.lex' ||
            innerExt === '.gz'
          ) {
            if (innerExt === '.gz') {
              out.push(...flattenArchives([{ name: entryPath, buffer: data }], formats));
            } else {
              out.push({ name: entryPath, buffer: data });
            }
          }
        }
      } catch {
        out.push(input);
      }
      continue;
    }

    out.push(input);
  }
  return out;
}

// --- Hunspell parser & affix expander ---

type AffixRule = {
  kind: 'PFX' | 'SFX';
  crossProduct: boolean;
  strip: string;
  add: string;
  contFlags: string[];
  condition: string;
  condRe: RegExp | null;
};

type AffixConfig = {
  encoding: string;
  flagMode: 'ascii' | 'long' | 'num' | 'utf-8';
  forbiddenFlag: string;
  pfx: Map<string, AffixRule[]>;
  sfx: Map<string, AffixRule[]>;
};

function splitHunspellFlags(rawFlags: string, flagMode: AffixConfig['flagMode']): string[] {
  const clean = rawFlags.trim();
  if (!clean) return [];
  if (flagMode === 'long') {
    const out: string[] = [];
    for (let i = 0; i + 1 < clean.length; i += 2) {
      out.push(clean.slice(i, i + 2));
    }
    return out;
  }
  if (flagMode === 'num') {
    return clean.split(',').filter(Boolean);
  }
  return Array.from(clean);
}

function compileAffixCond(kind: 'PFX' | 'SFX', cond: string): RegExp | null {
  if (!cond || cond === '.') return null;
  try {
    return new RegExp(kind === 'PFX' ? `^${cond}` : `${cond}$`, 'i');
  } catch {
    return null;
  }
}

function applyAffixRule(rule: AffixRule, word: string): string | null {
  if (rule.condition !== '.') {
    if (!rule.condRe || !rule.condRe.test(word)) return null;
  }
  if (rule.kind === 'SFX') {
    if (rule.strip) {
      if (!word.endsWith(rule.strip)) return null;
      return word.slice(0, word.length - rule.strip.length) + rule.add;
    }
    return word + rule.add;
  }
  if (rule.strip) {
    if (!word.startsWith(rule.strip)) return null;
    return rule.add + word.slice(rule.strip.length);
  }
  return rule.add + word;
}

function parseAffixFile(bytes: Uint8Array): AffixConfig {
  const declared = sniffHunspellEncoding(bytes);
  const text = decodeSmartBytes(bytes, declared);
  const cfg: AffixConfig = {
    encoding: declared || 'utf-8',
    flagMode: 'ascii',
    forbiddenFlag: '',
    pfx: new Map(),
    sfx: new Map(),
  };

  const headers = new Map<string, boolean>();
  for (const rawLine of text.split(/\r?\n/)) {
    const hashIdx = rawLine.indexOf('#');
    const line = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0];

    if (cmd === 'FLAG' && parts.length >= 2) {
      const m = parts[1].toLowerCase();
      if (m === 'long' || m === 'num' || m === 'utf-8') cfg.flagMode = m;
    } else if (cmd === 'FORBIDDENWORD' && parts.length >= 2) {
      cfg.forbiddenFlag = parts[1];
    } else if ((cmd === 'SFX' || cmd === 'PFX') && parts.length >= 4) {
      const flag = parts[1];
      if (parts.length === 4 && (parts[2] === 'Y' || parts[2] === 'N') && /^\d+$/.test(parts[3])) {
        headers.set(`${cmd}:${flag}`, parts[2] === 'Y');
        continue;
      }
      if (parts.length >= 5) {
        const stripRaw = parts[2] === '0' ? '' : parts[2];
        const addField = parts[3];
        let addRaw = addField;
        let contFlags: string[] = [];
        const slashIdx = addField.indexOf('/');
        if (slashIdx >= 0) {
          addRaw = addField.slice(0, slashIdx);
          contFlags = splitHunspellFlags(addField.slice(slashIdx + 1), cfg.flagMode);
        }
        const addClean = addRaw === '0' ? '' : addRaw;
        const cond = parts[4];
        const rule: AffixRule = {
          kind: cmd,
          crossProduct: headers.get(`${cmd}:${flag}`) ?? false,
          strip: stripRaw,
          add: addClean,
          contFlags,
          condition: cond,
          condRe: compileAffixCond(cmd, cond),
        };
        const target = cmd === 'SFX' ? cfg.sfx : cfg.pfx;
        let bucket = target.get(flag);
        if (!bucket) {
          bucket = [];
          target.set(flag, bucket);
        }
        bucket.push(rule);
      }
    }
  }
  return cfg;
}

function parseHunspellDic(
  dicBytes: Uint8Array,
  affCfg: AffixConfig | null,
  pushEntry: (e: ExtractedEntry) => void,
): boolean {
  const text = decodeSmartBytes(dicBytes, affCfg?.encoding);
  const lines = text.split(/\r?\n/);
  const startIdx = lines.length > 0 && /^\d+$/.test(lines[0].trim()) ? 1 : 0;
  let expanded = false;

  for (let i = startIdx; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const token = line.split(/\s+/)[0];
    if (!token) continue;

    const slashIdx = token.indexOf('/');
    const base = slashIdx >= 0 ? token.slice(0, slashIdx) : token;
    const rawFlags = slashIdx >= 0 ? token.slice(slashIdx + 1) : '';
    if (!base) continue;

    if (!affCfg) {
      pushEntry({ raw: base, lemma: base, isLemma: true });
      continue;
    }

    const flags = rawFlags ? splitHunspellFlags(rawFlags, affCfg.flagMode) : [];
    if (affCfg.forbiddenFlag && flags.includes(affCfg.forbiddenFlag)) {
      continue;
    }

    pushEntry({ raw: base, lemma: base, isLemma: true });
    if (base.length > 12 || flags.length === 0) continue;

    const sfxForms: Array<{ word: string; cross: boolean }> = [];
    for (const fl of flags) {
      const rules = affCfg.sfx.get(fl);
      if (!rules) continue;
      for (const rule of rules) {
        const out = applyAffixRule(rule, base);
        if (!out || out.length > 14) continue;
        expanded = true;
        if (out.length <= 8) {
          pushEntry({ raw: out, lemma: base, isLemma: false });
        }
        if (sfxForms.length < MAX_SFX_PER_WORD) {
          sfxForms.push({ word: out, cross: rule.crossProduct });
        }
        for (const cfl of rule.contFlags) {
          if (sfxForms.length >= MAX_SFX_PER_WORD) break;
          const crules = affCfg.sfx.get(cfl);
          if (!crules) continue;
          for (const crule of crules) {
            const cout = applyAffixRule(crule, out);
            if (cout && cout.length <= 8) {
              pushEntry({ raw: cout, lemma: base, isLemma: false });
            }
          }
        }
      }
    }

    for (const fl of flags) {
      const rules = affCfg.pfx.get(fl);
      if (!rules) continue;
      for (const rule of rules) {
        const out = applyAffixRule(rule, base);
        if (out && out.length <= 8) {
          expanded = true;
          pushEntry({ raw: out, lemma: base, isLemma: false });
        }
        if (rule.crossProduct) {
          for (const sf of sfxForms) {
            if (sf.cross && sf.word.length <= 8) {
              const xout = applyAffixRule(rule, sf.word);
              if (xout && xout.length <= 8) {
                expanded = true;
                pushEntry({ raw: xout, lemma: base, isLemma: false });
              }
            }
          }
        }
      }
    }
  }
  return expanded;
}

// --- CSV / TSV parser (RFC 4180) ---

function parseDelimitedRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((c) => c.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.trim().length > 0)) {
    rows.push(row);
  }
  return rows;
}

const WORD_HEADERS = new Set([
  'word',
  'term',
  'headword',
  'raw',
  'form',
  'token',
  'entry',
  'palabra',
  'paraula',
  'mot',
  'parola',
  'wort',
  'woord',
  'norm',
]);

const LEMMA_HEADERS = new Set(['lemma', 'lema', 'base', 'root', 'stem', 'canonical']);

const DEF_HEADERS = new Set([
  'def',
  'definition',
  'gloss',
  'meaning',
  'definicion',
  'definició',
  'definizione',
  'bedeutung',
  'description',
  'notes',
]);

function parseCsvOrTsv(text: string, delimiter: string, pushEntry: (e: ExtractedEntry) => void): void {
  const rows = parseDelimitedRows(text, delimiter);
  if (rows.length === 0) return;

  const first = rows[0].map((c) => c.trim().toLowerCase());
  let wordCol = first.findIndex((c) => WORD_HEADERS.has(c));
  const lemmaCol = first.findIndex((c) => LEMMA_HEADERS.has(c));
  const defCol = first.findIndex((c) => DEF_HEADERS.has(c));
  const hasHeader = wordCol >= 0 || lemmaCol >= 0 || defCol >= 0;
  if (wordCol < 0) wordCol = 0;

  const start = hasHeader ? 1 : 0;
  for (let i = start; i < rows.length; i += 1) {
    const r = rows[i];
    const w = (r[wordCol] ?? '').trim();
    if (!w) continue;
    const lemma = lemmaCol >= 0 ? (r[lemmaCol] ?? '').trim() : undefined;
    let def = defCol >= 0 ? (r[defCol] ?? '').trim() : undefined;
    if (!hasHeader && r.length >= 2 && !def) {
      const col1 = (r[1] ?? '').trim();
      if (delimiter === '\t' || col1.includes(' ') || col1.length > 16) {
        def = col1;
      } else {
        // Might be multiple words per row in a wordlist CSV
        for (const cell of r) {
          const cw = cell.trim();
          if (cw) pushEntry({ raw: cw, isLemma: true });
        }
        continue;
      }
    }
    pushEntry({ raw: w, lemma: lemma || w, def, isLemma: true });
  }
}

// --- JSON / JSONL (including Kaikki/Wiktextract) ---

function extractJsonObjectEntry(obj: Record<string, unknown>, pushEntry: (e: ExtractedEntry) => void): void {
  const wordVal =
    obj.word ?? obj.term ?? obj.headword ?? obj.raw ?? obj.norm ?? obj.lemma ?? obj.entry;
  const lemmaVal = typeof obj.lemma === 'string' ? obj.lemma.trim() : undefined;
  let defVal = '';
  if (typeof obj.def === 'string') defVal = obj.def;
  else if (typeof obj.definition === 'string') defVal = obj.definition;
  else if (typeof obj.gloss === 'string') defVal = obj.gloss;
  else if (typeof obj.meaning === 'string') defVal = obj.meaning;
  else if (Array.isArray(obj.senses)) {
    for (const s of obj.senses) {
      if (s && typeof s === 'object' && Array.isArray((s as Record<string, unknown>).glosses)) {
        const g = (s as { glosses: unknown[] }).glosses.find((x) => typeof x === 'string');
        if (typeof g === 'string' && g.trim()) {
          defVal = g.trim();
          break;
        }
      }
    }
  }

  if (typeof wordVal === 'string' && wordVal.trim()) {
    pushEntry({
      raw: wordVal.trim(),
      lemma: lemmaVal || wordVal.trim(),
      def: defVal || undefined,
      isLemma: true,
    });
  }

  // Kaikki / Wiktextract inflected forms
  if (Array.isArray(obj.forms)) {
    const baseLemma = typeof wordVal === 'string' ? wordVal.trim() : lemmaVal;
    for (const f of obj.forms) {
      if (f && typeof f === 'object') {
        const formStr = (f as Record<string, unknown>).form;
        if (typeof formStr === 'string' && formStr.trim()) {
          pushEntry({ raw: formStr.trim(), lemma: baseLemma, def: defVal || undefined, isLemma: false });
        }
      } else if (typeof f === 'string' && f.trim()) {
        pushEntry({ raw: f.trim(), lemma: baseLemma, def: defVal || undefined, isLemma: false });
      }
    }
  }
}

function parseJsonData(text: string, pushEntry: (e: ExtractedEntry) => void): void {
  const data = JSON.parse(text) as unknown;
  if (Array.isArray(data)) {
    for (const item of data) {
      if (typeof item === 'string') {
        if (item.trim()) pushEntry({ raw: item.trim(), isLemma: true });
      } else if (item && typeof item === 'object') {
        extractJsonObjectEntry(item as Record<string, unknown>, pushEntry);
      }
    }
    return;
  }

  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (obj.words && typeof obj.words === 'object') {
      if (Array.isArray(obj.words)) {
        for (const item of obj.words) {
          if (typeof item === 'string') {
            if (item.trim()) pushEntry({ raw: item.trim(), isLemma: true });
          } else if (item && typeof item === 'object') {
            extractJsonObjectEntry(item as Record<string, unknown>, pushEntry);
          }
        }
      } else {
        for (const [k, v] of Object.entries(obj.words as Record<string, unknown>)) {
          if (typeof v === 'string') {
            pushEntry({ raw: k, lemma: k, def: v, isLemma: true });
          } else if (v && typeof v === 'object') {
            const vo = v as Record<string, unknown>;
            const raw = typeof vo.raw === 'string' ? vo.raw : k;
            const lemma = typeof vo.lemma === 'string' ? vo.lemma : raw;
            const def =
              typeof vo.def === 'string'
                ? vo.def
                : typeof vo.definition === 'string'
                  ? vo.definition
                  : undefined;
            pushEntry({ raw, lemma, def, isLemma: true });
          }
        }
      }
      return;
    }

    // Generic { word: definition } map
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string') {
        pushEntry({ raw: k, lemma: k, def: v, isLemma: true });
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        pushEntry({ raw: k, lemma: k, isLemma: true });
      } else if (v && typeof v === 'object') {
        const vo = v as Record<string, unknown>;
        if (!('word' in vo) && !('raw' in vo) && !('term' in vo)) {
          extractJsonObjectEntry({ word: k, ...vo }, pushEntry);
        } else {
          extractJsonObjectEntry(vo, pushEntry);
        }
      }
    }
  }
}

function parseJsonLines(text: string, pushEntry: (e: ExtractedEntry) => void): void {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line[0] !== '{') continue;
    try {
      const obj = JSON.parse(line) as Record<string, unknown>;
      extractJsonObjectEntry(obj, pushEntry);
    } catch {
      // skip malformed line
    }
  }
}

// --- XML / XDXF / TEI / Kotus ---

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(s: string): string {
  return decodeXmlEntities(s.replace(/<[^>]+>/g, ' '));
}

function parseXmlDictionary(text: string, pushEntry: (e: ExtractedEntry) => void): void {
  // Handle <ar><k>word</k><def>...</def></ar> or <entry><orth>word</orth>...</entry>
  const tagRegex =
    /<(k|orth|word|headword|key|lemma|s|form)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  const arBlockRegex = /<(ar|entry|st|record)\b[^>]*>([\s\S]*?)<\/\1>/gi;

  let foundBlocks = false;
  let blockMatch: RegExpExecArray | null;
  while ((blockMatch = arBlockRegex.exec(text)) !== null) {
    foundBlocks = true;
    const body = blockMatch[2];
    const headMatch = /<(k|orth|word|headword|key|lemma|s|form)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(body);
    if (!headMatch) continue;
    const raw = stripTags(headMatch[2]);
    if (!raw) continue;
    const defMatch = /<(def|sense|gloss|meaning|tr|dtrn)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(body);
    const def = defMatch ? stripTags(defMatch[2]).slice(0, 240) : undefined;
    pushEntry({ raw, lemma: raw, def, isLemma: true });
  }

  if (!foundBlocks) {
    let m: RegExpExecArray | null;
    while ((m = tagRegex.exec(text)) !== null) {
      const raw = stripTags(m[2]);
      if (raw) pushEntry({ raw, lemma: raw, isLemma: true });
    }
  }
}

// --- ABBYY Lingvo DSL ---

function parseDslDictionary(text: string, pushEntry: (e: ExtractedEntry) => void): void {
  let currentWord = '';
  let currentDef = '';

  const flush = () => {
    if (currentWord) {
      const cleanDef = currentDef
        .replace(/\[[^\]]*\]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 240);
      pushEntry({ raw: currentWord, lemma: currentWord, def: cleanDef || undefined, isLemma: true });
    }
    currentWord = '';
    currentDef = '';
  };

  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith('#')) continue;
    if (rawLine[0] === ' ' || rawLine[0] === '\t') {
      if (!currentDef) {
        currentDef = rawLine.trim();
      }
    } else {
      flush();
      currentWord = rawLine.trim();
    }
  }
  flush();
}

// --- HTML / Markdown / Plain text ---

function parseHtmlOrMarkdown(text: string, isHtml: boolean, pushEntry: (e: ExtractedEntry) => void): void {
  let cleaned = text;
  if (isHtml) {
    cleaned = cleaned
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&');
  } else {
    cleaned = cleaned
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`]*`/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[#*_~>\[\]()]+/g, ' ');
  }
  const tokens = cleaned.split(/[\s,;:.!?/\\|"'«»“”‘’()[\]{}]+/);
  for (const tok of tokens) {
    if (tok) pushEntry({ raw: tok, isLemma: true });
  }
}

function parsePlainText(text: string, pushEntry: (e: ExtractedEntry) => void): void {
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    // Tab-separated word\tdefinition
    const tabIdx = line.indexOf('\t');
    if (tabIdx > 0) {
      const w = line.slice(0, tabIdx).trim();
      const rest = line.slice(tabIdx + 1).trim();
      if (w && !w.includes(' ')) {
        pushEntry({ raw: w, lemma: w, def: rest ? rest.slice(0, 240) : undefined, isLemma: true });
        continue;
      }
    }

    // Comma or semicolon separated lists (e.g. eymenefealtun format)
    if (line.includes(',') || line.includes(';')) {
      const parts = line.split(/[,;]+/);
      for (const p of parts) {
        const clean = p.trim();
        if (!clean) continue;
        if (clean.includes(' ')) {
          for (const wt of clean.split(/\s+/)) {
            if (wt) pushEntry({ raw: wt, isLemma: true });
          }
        } else {
          pushEntry({ raw: clean, isLemma: true });
        }
      }
      continue;
    }

    // Single word per line OR free-text prose
    if (!line.includes(' ')) {
      pushEntry({ raw: line, isLemma: true });
    } else {
      for (const wt of line.split(/[\s:.!?()[\]{}"'«»“”]+/)) {
        if (wt) pushEntry({ raw: wt, isLemma: true });
      }
    }
  }
}

function detectFormatFromContent(text: string): string {
  const head = text.trimStart().slice(0, 1024);
  if (!head) return 'plain';
  if (head.startsWith('[') || head.startsWith('{')) {
    const firstNewline = head.indexOf('\n');
    if (firstNewline > 0 && head[0] === '{') {
      const second = head.slice(firstNewline + 1).trimStart();
      if (second.startsWith('{')) return 'jsonl';
    }
    return 'json';
  }
  if (head.startsWith('<?xml') || head.startsWith('<xdxf') || head.startsWith('<dictionary') || head.startsWith('<TEI')) {
    return 'xml';
  }
  if (head.toLowerCase().startsWith('<!doctype html') || head.toLowerCase().startsWith('<html')) {
    return 'html';
  }
  if (head.includes('\t')) return 'tsv';
  return 'plain';
}

export function parseDictionaryInputs(
  inputs: RawFileInput[],
  pastedText: string | undefined,
  onProgress?: ParseProgressFn,
): ParsedDictionaryResult {
  const formats = new Set<string>();
  const filesProcessed: string[] = [];
  const entries: ExtractedEntry[] = [];
  let affixExpanded = false;

  const pushEntry = (e: ExtractedEntry) => {
    if (entries.length >= MAX_TOTAL_ENTRIES) return;
    entries.push(e);
  };

  onProgress?.('Preparing inputs…', 10);
  const flatFiles = flattenArchives(inputs, formats);

  // Pair .aff files with .dic files (by basename first, or single global .aff fallback)
  const affFiles = flatFiles.filter((f) => getExt(f.name) === '.aff');
  const affByStem = new Map<string, AffixConfig>();
  let fallbackAff: AffixConfig | null = null;
  for (const af of affFiles) {
    try {
      const cfg = parseAffixFile(af.buffer);
      const baseName = af.name.split('/').pop() || af.name;
      affByStem.set(stripExt(baseName).toLowerCase(), cfg);
      if (!fallbackAff) fallbackAff = cfg;
      filesProcessed.push(af.name);
      formats.add('Hunspell AFF');
    } catch {
      // ignore malformed affix file
    }
  }

  const dataFiles = flatFiles.filter((f) => getExt(f.name) !== '.aff');
  for (let i = 0; i < dataFiles.length; i += 1) {
    const file = dataFiles[i];
    const ext = getExt(file.name);
    filesProcessed.push(file.name);
    const pct = 15 + Math.round(((i + 1) / Math.max(dataFiles.length, 1)) * 35);
    onProgress?.(`Parsing ${file.name}…`, pct, `${entries.length.toLocaleString()} entries`);

    if (ext === '.dic') {
      const baseName = file.name.split('/').pop() || file.name;
      const stem = stripExt(baseName).toLowerCase();
      const aff = affByStem.get(stem) ?? (affFiles.length === 1 ? fallbackAff : null);
      formats.add(aff ? 'Hunspell DIC+AFF' : 'Hunspell DIC');
      if (parseHunspellDic(file.buffer, aff, pushEntry)) {
        affixExpanded = true;
      }
      continue;
    }

    const text = decodeSmartBytes(file.buffer);
    if (ext === '.json') {
      formats.add('JSON');
      try {
        parseJsonData(text, pushEntry);
      } catch {
        parseJsonLines(text, pushEntry);
      }
    } else if (ext === '.jsonl' || ext === '.ndjson') {
      formats.add('JSONL / Kaikki');
      parseJsonLines(text, pushEntry);
    } else if (ext === '.csv') {
      formats.add('CSV');
      parseCsvOrTsv(text, ',', pushEntry);
    } else if (ext === '.tsv') {
      formats.add('TSV');
      parseCsvOrTsv(text, '\t', pushEntry);
    } else if (ext === '.xml' || ext === '.xdxf') {
      formats.add(ext === '.xdxf' ? 'XDXF' : 'XML');
      parseXmlDictionary(text, pushEntry);
    } else if (ext === '.dsl') {
      formats.add('Lingvo DSL');
      parseDslDictionary(text, pushEntry);
    } else if (ext === '.html' || ext === '.htm') {
      formats.add('HTML');
      parseHtmlOrMarkdown(text, true, pushEntry);
    } else if (ext === '.md') {
      formats.add('Markdown');
      parseHtmlOrMarkdown(text, false, pushEntry);
    } else {
      const sniffed = detectFormatFromContent(text);
      if (sniffed === 'json') {
        formats.add('JSON');
        try {
          parseJsonData(text, pushEntry);
        } catch {
          parsePlainText(text, pushEntry);
        }
      } else if (sniffed === 'jsonl') {
        formats.add('JSONL / Kaikki');
        parseJsonLines(text, pushEntry);
      } else if (sniffed === 'xml') {
        formats.add('XML');
        parseXmlDictionary(text, pushEntry);
      } else if (sniffed === 'html') {
        formats.add('HTML');
        parseHtmlOrMarkdown(text, true, pushEntry);
      } else if (sniffed === 'tsv') {
        formats.add('TSV');
        parseCsvOrTsv(text, '\t', pushEntry);
      } else {
        formats.add('Plain text');
        parsePlainText(text, pushEntry);
      }
    }
  }

  if (pastedText && pastedText.trim()) {
    const trimmed = pastedText.trim();
    filesProcessed.push('Pasted input');
    const sniffed = detectFormatFromContent(trimmed);
    if (sniffed === 'json') {
      formats.add('JSON (pasted)');
      try {
        parseJsonData(trimmed, pushEntry);
      } catch {
        parsePlainText(trimmed, pushEntry);
      }
    } else if (sniffed === 'jsonl') {
      formats.add('JSONL (pasted)');
      parseJsonLines(trimmed, pushEntry);
    } else if (sniffed === 'xml') {
      formats.add('XML (pasted)');
      parseXmlDictionary(trimmed, pushEntry);
    } else if (sniffed === 'tsv') {
      formats.add('TSV (pasted)');
      parseCsvOrTsv(trimmed, '\t', pushEntry);
    } else {
      formats.add('Plain text (pasted)');
      parsePlainText(trimmed, pushEntry);
    }
  }

  return {
    entries,
    formatsDetected: Array.from(formats),
    filesProcessed,
    affixExpanded,
    rawEntriesCount: entries.length,
  };
}

export function detectScriptFromTokens(entries: ExtractedEntry[]): ResolvedScript {
  const counts: Record<ResolvedScript, number> = {
    Latin: 0,
    Cyrillic: 0,
    Greek: 0,
    Hebrew: 0,
    Arabic: 0,
    Armenian: 0,
    Georgian: 0,
    Hangul: 0,
    Devanagari: 0,
    Kana: 0,
    Universal: 0,
  };

  const step = Math.max(1, Math.floor(entries.length / 2500));
  for (let i = 0; i < entries.length; i += step) {
    const raw = entries[i].raw;
    for (const ch of raw) {
      const cp = ch.codePointAt(0) ?? 0;
      if ((cp >= 0x0041 && cp <= 0x024f) || (cp >= 0x1e00 && cp <= 0x1eff)) counts.Latin += 1;
      else if (cp >= 0x0400 && cp <= 0x04ff) counts.Cyrillic += 1;
      else if (cp >= 0x0370 && cp <= 0x03ff) counts.Greek += 1;
      else if (cp >= 0x0590 && cp <= 0x05ff) counts.Hebrew += 1;
      else if ((cp >= 0x0600 && cp <= 0x06ff) || cp === 0x06a9 || cp === 0x06cc) counts.Arabic += 1;
      else if (cp >= 0x0530 && cp <= 0x058f) counts.Armenian += 1;
      else if (cp >= 0x10a0 && cp <= 0x10ff) counts.Georgian += 1;
      else if (cp >= 0xac00 && cp <= 0xd7af) counts.Hangul += 1;
      else if (cp >= 0x0900 && cp <= 0x097f) counts.Devanagari += 1;
      else if (cp >= 0x3041 && cp <= 0x30fa) counts.Kana += 1;
    }
  }

  let best: ResolvedScript = 'Latin';
  let bestCount = 0;
  for (const [k, v] of Object.entries(counts) as Array<[ResolvedScript, number]>) {
    if (k === 'Universal') continue;
    if (v > bestCount) {
      bestCount = v;
      best = k;
    }
  }
  return bestCount === 0 ? 'Universal' : best;
}
