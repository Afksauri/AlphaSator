import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AtlasIndex, LanguageDataset } from '../types';
import {
  filterAndRankSquares,
  generateSatorSvg,
  normalizeQuery,
  tokenizeQuery,
  verifySatorSymmetry,
} from './satorSearch';

describe('universal script normalization', () => {
  it('normalizes Latin diacritics and special letters', () => {
    expect(normalizeQuery('època', 'Latin')).toBe('EPOCA');
    expect(normalizeQuery('naïve', 'Latin')).toBe('NAIVE');
    expect(normalizeQuery('łódź', 'Latin')).toBe('LODZ');
    expect(normalizeQuery('straße', 'Latin')).toBe('STRASSE');
  });

  it('normalizes Greek final sigma and tonos', () => {
    expect(normalizeQuery('λόγος', 'Greek')).toBe('ΛΟΓΟΣ');
    expect(normalizeQuery('πάσα', 'Greek')).toBe('ΠΑΣΑ');
  });

  it('normalizes Cyrillic yo while keeping letters intact', () => {
    expect(normalizeQuery('ёлка', 'Cyrillic')).toBe('ЕЛКА');
    expect(normalizeQuery('майор', 'Cyrillic')).toBe('МАЙОР');
  });

  it('normalizes Hebrew niqqud and final sofit forms', () => {
    expect(normalizeQuery('שָׁלוֹם', 'Hebrew')).toBe('שלומ');
    expect(normalizeQuery('ארץ', 'Hebrew')).toBe('ארצ');
  });

  it('normalizes Arabic, Persian, Kana, and Universal scripts', () => {
    expect(normalizeQuery('أحمد', 'Arabic')).toBe('احمد');
    expect(normalizeQuery('کِتَاب', 'Arabic')).toBe('کتاب');
    expect(normalizeQuery('さくらんぼ', 'Kana')).toBe('さくらんぼ');
    expect(normalizeQuery('café', 'Universal')).toBe('CAFE');
  });

  it('tokenizes multi-word queries', () => {
    expect(tokenizeQuery('atrac, carta · época', 'Latin')).toEqual(['ATRAC', 'CARTA', 'EPOCA']);
  });
});

describe('Sator symmetry and SVG generation', () => {
  it('validates true 4-way Sator squares and rejects invalid ones', () => {
    expect(verifySatorSymmetry(['ROTAS', 'OPERA', 'TENET', 'AREPO', 'SATOR'])).toBe(true);
    expect(verifySatorSymmetry(['SATOR', 'AREPO', 'TENET', 'OPERA', 'ROTAS'])).toBe(true);
    expect(verifySatorSymmetry(['HELLO', 'WORLD', 'TENET', 'DLROW', 'OLLEH'])).toBe(false);
    expect(verifySatorSymmetry(['TENET', 'TENET', 'TENET', 'TENET', 'TENET'])).toBe(false);
  });

  it('ranks exact matches above definition matches', () => {
    const squares = [
      {
        id: 'ROTAS-OPERA-TENET-AREPO-SATOR',
        index: 1,
        rows: ['ROTAS', 'OPERA', 'TENET', 'AREPO', 'SATOR'],
        exactCount: 5,
        lemmaCount: 5,
        verified: true,
      },
      {
        id: 'ATRAC-TRAPA-RAJAR-APART-CARTA',
        index: 2,
        rows: ['ATRAC', 'TRAPA', 'RAJAR', 'APART', 'CARTA'],
        exactCount: 5,
        lemmaCount: 2,
        verified: true,
      },
    ];
    const words = {
      ROTAS: { norm: 'ROTAS', raw: 'rotas', lemma: 'rota', exact: true, def: 'wheel' },
      OPERA: { norm: 'OPERA', raw: 'opera', lemma: 'opera', exact: true, def: 'work' },
      TENET: { norm: 'TENET', raw: 'tenet', lemma: 'teneo', exact: true, def: 'holds' },
      AREPO: { norm: 'AREPO', raw: 'arepo', lemma: 'arepo', exact: true, def: 'plowman' },
      SATOR: { norm: 'SATOR', raw: 'sator', lemma: 'sator', exact: true, def: 'sower' },
      ATRAC: { norm: 'ATRAC', raw: 'atrac', lemma: 'atrac', exact: true, def: 'sower note' },
      TRAPA: { norm: 'TRAPA', raw: 'trapa', lemma: 'trapa', exact: true, def: '' },
      RAJAR: { norm: 'RAJAR', raw: 'rajar', lemma: 'rajar', exact: true, def: '' },
      APART: { norm: 'APART', raw: 'apart', lemma: 'apart', exact: true, def: '' },
      CARTA: { norm: 'CARTA', raw: 'carta', lemma: 'carta', exact: true, def: '' },
    };

    const res = filterAndRankSquares(squares, words, {
      query: 'sator',
      filterMode: 'all',
      script: 'Latin',
    });
    expect(res.items[0]?.id).toBe('ROTAS-OPERA-TENET-AREPO-SATOR');
    expect(res.matchedWordsBySquareId['ROTAS-OPERA-TENET-AREPO-SATOR']).toEqual([4]);
  });

  it('generates valid SVG markup with RTL support', () => {
    const svg = generateSatorSvg(['שלומ', 'לדוד', 'ורבו', 'דודל', 'מולש'], {
      caption: 'ALPHASATOR · TEST',
      rtl: true,
    });
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('ALPHASATOR · TEST');
    expect(svg).toContain('</svg>');
  });
});

describe('generated AlphaSator dataset integrity', () => {
  const indexPath = path.resolve(process.cwd(), 'public', 'data', 'index.json');
  const hasDataset = fs.existsSync(indexPath);

  it.skipIf(!hasDataset)('contains solved languages across multiple scripts with strict symmetry', () => {
    const atlas = JSON.parse(fs.readFileSync(indexPath, 'utf-8')) as AtlasIndex;
    expect(atlas.meta.languagesAnalyzed).toBeGreaterThanOrEqual(20);
    expect(atlas.meta.languagesWithSquares).toBeGreaterThanOrEqual(10);
    expect(atlas.meta.scriptsCovered.length).toBeGreaterThanOrEqual(2);
    expect(atlas.meta.totalSquaresGlobal).toBeGreaterThan(0);

    const solved = atlas.languages.filter((l) => l.totalSquaresFound > 0).slice(0, 12);
    for (const lang of solved) {
      const shardPath = path.resolve(
        process.cwd(),
        'public',
        'data',
        'languages',
        `${lang.code}.json`,
      );
      expect(fs.existsSync(shardPath)).toBe(true);
      const shard = JSON.parse(fs.readFileSync(shardPath, 'utf-8')) as LanguageDataset;
      expect(shard.squares.length).toBeGreaterThan(0);
      for (const sq of shard.squares.slice(0, 15)) {
        expect(verifySatorSymmetry(sq.rows), `${lang.code}: ${sq.rows.join(' ')}`).toBe(true);
      }
    }
  });
});
