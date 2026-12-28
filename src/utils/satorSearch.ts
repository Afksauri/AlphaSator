import type { FilterMode, SatorSquare, SatorWord } from '../types';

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

export function normalizeQuery(input: string, script: string = 'Latin'): string {
  const clean = input.normalize('NFC').trim();
  if (!clean) return '';

  if (script === 'Hebrew') {
    const stripped = clean.normalize('NFD').replace(/\p{M}/gu, '');
    let out = '';
    for (const ch of stripped) {
      out += HEBREW_SOFIT[ch] ?? ch;
    }
    return out;
  }

  if (script === 'Arabic') {
    const stripped = clean.replace(/[\u064b-\u065f\u0670\u0640\u200c\u200d\u200e\u200f]/g, '');
    const usesPersianLetters = /[یپچژگک]/.test(stripped);
    const table = usesPersianLetters ? PERSIAN_FOLD : ARABIC_FOLD;
    let out = '';
    for (const ch of stripped) {
      out += table[ch] ?? ch;
    }
    return out;
  }

  if (script === 'Greek') {
    const lower = clean.toLowerCase().replace(/ς/g, 'σ');
    return lower.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
  }

  if (script === 'Cyrillic') {
    return clean.toLowerCase().replace(/ё/g, 'е').toUpperCase();
  }

  if (
    script === 'Georgian' ||
    script === 'Hangul' ||
    script === 'Devanagari' ||
    script === 'Kana'
  ) {
    return clean;
  }

  if (script === 'Armenian') {
    return clean.toLowerCase().toUpperCase();
  }

  if (script === 'Universal') {
    return clean.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
  }

  // Latin default
  const lower = clean
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ł/g, 'l')
    .replace(/đ/g, 'd')
    .replace(/ø/g, 'o')
    .replace(/ð/g, 'd')
    .replace(/þ/g, 'th');
  return lower.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
}

export function tokenizeQuery(input: string, script: string = 'Latin'): string[] {
  const normalized = normalizeQuery(input, script);
  if (!normalized) return [];
  return normalized
    .split(/[\s,;·/]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export function passesFilterMode(sq: SatorSquare, mode: FilterMode): boolean {
  if (mode === 'exact') return sq.exactCount === 5;
  return true;
}

type SearchResult = {
  items: SatorSquare[];
  matchedWordsBySquareId: Record<string, number[]>;
};

export function filterAndRankSquares(
  squares: SatorSquare[],
  wordsMap: Record<string, SatorWord>,
  options: { query: string; filterMode: FilterMode; script?: string },
): SearchResult {
  const { query, filterMode, script = 'Latin' } = options;
  const filtered = squares.filter((sq) => passesFilterMode(sq, filterMode));
  const tokens = tokenizeQuery(query, script);

  if (tokens.length === 0) {
    return { items: filtered, matchedWordsBySquareId: {} };
  }

  const scored: Array<{ sq: SatorSquare; rank: number; matched: number[] }> = [];

  for (const sq of filtered) {
    let totalRank = 0;
    const matchedIndices = new Set<number>();
    let allTokensMatch = true;

    for (const tok of tokens) {
      let bestTokenRank = 0;

      for (let i = 0; i < sq.rows.length; i += 1) {
        const row = sq.rows[i];
        const word = wordsMap[row];
        const normRow = normalizeQuery(row, script);
        const normRaw = word ? normalizeQuery(word.raw, script) : '';
        const normLemma = word ? normalizeQuery(word.lemma, script) : '';
        const normDef = word?.def ? normalizeQuery(word.def, script) : '';

        if (normRow === tok || normRaw === tok) {
          bestTokenRank = Math.max(bestTokenRank, 100);
          matchedIndices.add(i);
        } else if (normRow.startsWith(tok) || normRaw.startsWith(tok)) {
          bestTokenRank = Math.max(bestTokenRank, 75);
          matchedIndices.add(i);
        } else if (normRow.includes(tok) || normRaw.includes(tok)) {
          bestTokenRank = Math.max(bestTokenRank, 55);
          matchedIndices.add(i);
        } else if (normLemma && normLemma === tok) {
          bestTokenRank = Math.max(bestTokenRank, 45);
          matchedIndices.add(i);
        } else if (normLemma && normLemma.includes(tok)) {
          bestTokenRank = Math.max(bestTokenRank, 30);
          matchedIndices.add(i);
        } else if (normDef && normDef.includes(tok)) {
          bestTokenRank = Math.max(bestTokenRank, 15);
          matchedIndices.add(i);
        }
      }

      if (bestTokenRank === 0) {
        allTokensMatch = false;
        break;
      }
      totalRank += bestTokenRank;
    }

    if (allTokensMatch) {
      scored.push({
        sq,
        rank: totalRank,
        matched: Array.from(matchedIndices).sort((a, b) => a - b),
      });
    }
  }

  scored.sort((a, b) => b.rank - a.rank || a.sq.index - b.sq.index);

  const matchedWordsBySquareId: Record<string, number[]> = {};
  for (const entry of scored) {
    if (entry.matched.length > 0) {
      matchedWordsBySquareId[entry.sq.id] = entry.matched;
    }
  }

  return {
    items: scored.map((entry) => entry.sq),
    matchedWordsBySquareId,
  };
}

export function verifySatorSymmetry(rows: readonly string[]): boolean {
  if (rows.length !== 5 || rows.some((r) => Array.from(r).length !== 5)) return false;
  if (new Set(rows).size !== 5) return false;
  const grid = rows.map((r) => Array.from(r));
  for (let r = 0; r < 5; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      if (grid[c][r] !== grid[r][c]) return false;
      if (grid[4 - r][4 - c] !== grid[r][c]) return false;
      if (grid[4 - c][4 - r] !== grid[r][c]) return false;
    }
  }
  return true;
}

export function generateSatorSvg(
  rows: readonly string[],
  options: { showGrid?: boolean; showCross?: boolean; caption?: string; rtl?: boolean } = {},
): string {
  const { showGrid = true, showCross = true, caption = '', rtl = false } = options;
  const size = 500;
  const pad = 70;
  const cell = (size - pad * 2) / 5;
  const lines: string[] = [];

  if (showGrid) {
    for (let i = 0; i <= 5; i += 1) {
      const pos = pad + i * cell;
      lines.push(
        `<line x1="${pad}" y1="${pos}" x2="${size - pad}" y2="${pos}" stroke="#191714" stroke-opacity="0.18" stroke-width="1"/>`,
      );
      lines.push(
        `<line x1="${pos}" y1="${pad}" x2="${pos}" y2="${size - pad}" stroke="#191714" stroke-opacity="0.18" stroke-width="1"/>`,
      );
    }
  }

  const letters: string[] = [];
  for (let r = 0; r < 5; r += 1) {
    const chars = Array.from(rows[r] ?? '');
    for (let c = 0; c < 5; c += 1) {
      const ch = chars[c] ?? '';
      const visualCol = rtl ? 4 - c : c;
      const x = pad + visualCol * cell + cell / 2;
      const y = pad + r * cell + cell / 2;
      const isCross = showCross && (r === 2 || c === 2);
      const isCenter = showCross && r === 2 && c === 2;
      const fill = isCross ? '#9B3B26' : '#191714';
      const weight = isCenter ? '600' : '500';
      const safeCh = ch.replace(/[<>&"]/g, '');
      letters.push(
        `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-family="Cinzel, Noto Serif, Georgia, serif" font-size="36" font-weight="${weight}" fill="${fill}">${safeCh}</text>`,
      );
    }
  }

  const safeCaption = caption.replace(/[<>&"]/g, '');
  const captionTag = safeCaption
    ? `<text x="${size / 2}" y="${size - 26}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="11" letter-spacing="2" fill="#6B6257">${safeCaption}</text>`
    : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">`,
    `<rect width="${size}" height="${size}" fill="#F4F0E8"/>`,
    `<rect x="24" y="24" width="${size - 48}" height="${size - 48}" fill="none" stroke="#191714" stroke-opacity="0.3" stroke-width="1.2"/>`,
    ...lines,
    ...letters,
    captionTag,
    `</svg>`,
  ].join('');
}
