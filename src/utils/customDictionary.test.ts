import { gzipSync, strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { detectScriptFromTokens, parseDictionaryInputs } from './dictionaryParser';
import { verifySatorSymmetry } from './satorSearch';
import { exportSquaresAsCsv, exportSquaresAsJson, solveCustomDictionary } from './satorSolver';

const enc = (s: string) => new TextEncoder().encode(s);

const DEFAULT_OPTS = {
  script: 'auto' as const,
  normalizeDiacritics: true,
  includeCapitalized: false,
  includeAllCaps: true,
};

describe('custom dictionary multi-format parser', () => {
  it('parses plain text (lines, comma-separated, comments)', () => {
    const res = parseDictionaryInputs(
      [
        {
          name: 'latin.txt',
          buffer: enc('# comment\nsator\narepo, tenet, opera\nrotas'),
        },
      ],
      undefined,
    );
    const words = res.entries.map((e) => e.raw);
    expect(words).toEqual(['sator', 'arepo', 'tenet', 'opera', 'rotas']);
    expect(res.formatsDetected).toContain('Plain text');
  });

  it('parses Hunspell .dic + .aff with SFX/PFX expansion', () => {
    const aff = [
      'SET UTF-8',
      'SFX S Y 1',
      'SFX S 0 s .',
      'PFX P Y 1',
      'PFX P 0 t .',
    ].join('\n');
    const dic = [
      '4',
      'rota/S',
      'sator',
      'arepo',
      'enet/P',
      'opera',
    ].join('\n');
    const res = parseDictionaryInputs(
      [
        { name: 'test.aff', buffer: enc(aff) },
        { name: 'test.dic', buffer: enc(dic) },
      ],
      undefined,
    );
    const raws = new Set(res.entries.map((e) => e.raw));
    expect(raws.has('rotas')).toBe(true);
    expect(raws.has('tenet')).toBe(true);
    expect(res.affixExpanded).toBe(true);
    expect(res.formatsDetected).toContain('Hunspell DIC+AFF');
  });

  it('parses CSV and TSV with header columns and definitions', () => {
    const csv = 'word,lemma,definition\nsator,sator,"sower, planter"\narepo,arepo,plowman\ntenet,teneo,holds\nopera,opus,works\nrotas,rota,wheels';
    const resCsv = parseDictionaryInputs([{ name: 'latin.csv', buffer: enc(csv) }], undefined);
    expect(resCsv.entries[0]).toMatchObject({ raw: 'sator', def: 'sower, planter' });

    const tsv = 'word\tdefinition\nsator\tsower\narepo\tplowman\ntenet\tholds\nopera\tworks\nrotas\twheels';
    const resTsv = parseDictionaryInputs([{ name: 'latin.tsv', buffer: enc(tsv) }], undefined);
    expect(resTsv.entries).toHaveLength(5);
    expect(resTsv.entries[2].def).toBe('holds');
  });

  it('parses JSON array, map, object list, and Kaikki JSONL', () => {
    const arr = parseDictionaryInputs(
      [{ name: 'a.json', buffer: enc(JSON.stringify(['sator', 'arepo', 'tenet', 'opera', 'rotas'])) }],
      undefined,
    );
    expect(arr.entries).toHaveLength(5);

    const map = parseDictionaryInputs(
      [{ name: 'm.json', buffer: enc(JSON.stringify({ sator: 'sower', rotas: 'wheels' })) }],
      undefined,
    );
    expect(map.entries[0]).toMatchObject({ raw: 'sator', def: 'sower' });

    const objs = parseDictionaryInputs(
      [{ name: 'o.json', buffer: enc(JSON.stringify([{ headword: 'opera', gloss: 'works' }])) }],
      undefined,
    );
    expect(objs.entries[0]).toMatchObject({ raw: 'opera', def: 'works' });

    const jsonl = [
      JSON.stringify({
        word: 'rota',
        forms: [{ form: 'rotas' }],
        senses: [{ glosses: ['wheel'] }],
      }),
      JSON.stringify({ word: 'sator', senses: [{ glosses: ['sower'] }] }),
    ].join('\n');
    const jl = parseDictionaryInputs([{ name: 'kaikki.jsonl', buffer: enc(jsonl) }], undefined);
    const raws = new Set(jl.entries.map((e) => e.raw));
    expect(raws.has('rotas')).toBe(true);
    expect(raws.has('sator')).toBe(true);
    expect(jl.formatsDetected).toContain('JSONL / Kaikki');
  });

  it('parses XML/XDXF, Lingvo DSL, HTML, and Markdown', () => {
    const xdxf = '<xdxf><ar><k>sator</k><def>sower</def></ar><ar><k>rotas</k><def>wheels</def></ar></xdxf>';
    const xmlRes = parseDictionaryInputs([{ name: 'd.xdxf', buffer: enc(xdxf) }], undefined);
    expect(xmlRes.entries[0]).toMatchObject({ raw: 'sator', def: 'sower' });

    const dsl = '#NAME "Test"\nsator\n  [m1]sower[/m]\nrotas\n  wheels';
    const dslRes = parseDictionaryInputs([{ name: 'd.dsl', buffer: enc(dsl) }], undefined);
    expect(dslRes.entries[0]).toMatchObject({ raw: 'sator', def: 'sower' });

    const html = '<html><body><script>ignore()</script><p>sator arepo tenet opera rotas</p></body></html>';
    const htmlRes = parseDictionaryInputs([{ name: 'd.html', buffer: enc(html) }], undefined);
    expect(htmlRes.entries.map((e) => e.raw)).toContain('tenet');

    const md = '# Words\n- **sator**\n- `ignored`\n- rotas';
    const mdRes = parseDictionaryInputs([{ name: 'd.md', buffer: enc(md) }], undefined);
    expect(mdRes.entries.map((e) => e.raw)).toContain('sator');
  });

  it('decompresses .gz and .oxt/.zip archives with paired .dic + .aff', () => {
    const gzBytes = gzipSync(strToU8('sator\narepo\ntenet\nopera\nrotas\n'));
    const gzRes = parseDictionaryInputs([{ name: 'latin.txt.gz', buffer: gzBytes }], undefined);
    expect(gzRes.entries).toHaveLength(5);
    expect(gzRes.formatsDetected).toContain('GZIP');

    const oxtBytes = zipSync({
      'la.aff': strToU8('SET UTF-8\nSFX S Y 1\nSFX S 0 s .\n'),
      'la.dic': strToU8('5\nsator\narepo\ntenet\nopera\nrota/S\n'),
    });
    const oxtRes = parseDictionaryInputs([{ name: 'dict.oxt', buffer: oxtBytes }], undefined);
    expect(oxtRes.entries.map((e) => e.raw)).toContain('rotas');
    expect(oxtRes.affixExpanded).toBe(true);
    expect(oxtRes.formatsDetected).toContain('LibreOffice OXT');
  });
});

describe('custom Sator solver end-to-end', () => {
  it('auto-detects scripts accurately', () => {
    expect(detectScriptFromTokens([{ raw: 'sator' }, { raw: 'tenet' }])).toBe('Latin');
    expect(detectScriptFromTokens([{ raw: 'закоп' }, { raw: 'показ' }])).toBe('Cyrillic');
    expect(detectScriptFromTokens([{ raw: 'λόγος' }, { raw: 'πάσαι' }])).toBe('Greek');
    expect(detectScriptFromTokens([{ raw: 'שלום' }, { raw: 'רוטור' }])).toBe('Hebrew');
    expect(detectScriptFromTokens([{ raw: 'كتاب' }, { raw: 'مكتب' }])).toBe('Arabic');
    expect(detectScriptFromTokens([{ raw: 'さくらんぼ' }])).toBe('Kana');
  });

  it('solves canonical Latin square with strict symmetry, definitions, and exports', () => {
    const tsv = [
      'sator\tsower',
      'arepo\tplowman',
      'tenet\tholds',
      'opera\tworks',
      'rotas\twheels',
    ].join('\n');
    const result = solveCustomDictionary([], tsv, {
      ...DEFAULT_OPTS,
      dictionaryName: 'Pompeii Test',
    });

    expect(result.diagnostics.totalSquaresFound).toBe(1);
    expect(result.diagnostics.exactSquaresFound).toBe(1);
    expect(result.diagnostics.detectedScript).toBe('Latin');
    expect(verifySatorSymmetry(result.dataset.squares[0].rows)).toBe(true);
    expect(result.dataset.words.SATOR?.def).toBe('sower');

    const jsonOut = exportSquaresAsJson(result.dataset);
    expect(JSON.parse(jsonOut).squares).toHaveLength(1);
    const csvOut = exportSquaresAsCsv(result.dataset);
    expect(csvOut).toContain('index,w1,w2,w3,w4,w5');
    expect(csvOut).toContain('SATOR');
  });

  it('returns clean diagnostic funnel when 0 squares are found', () => {
    const result = solveCustomDictionary([], 'hello\nworld\nalpha\nbravo\n', DEFAULT_OPTS);
    expect(result.diagnostics.totalSquaresFound).toBe(0);
    expect(result.diagnostics.fiveLetterCount).toBe(4);
    expect(result.diagnostics.reversiblesCount).toBe(0);
    expect(result.diagnostics.palindromesCount).toBe(0);
    expect(result.dataset.squares).toHaveLength(0);
  });
});
