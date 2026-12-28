import React, { useMemo, useState } from 'react';
import type { AtlasIndex, LanguageSummary } from '../types';
import { SatorMatrix } from './SatorMatrix';

type AtlasHomeProps = {
  atlas: AtlasIndex;
  customLanguages?: LanguageSummary[];
  onSelectLanguage: (code: string) => void;
  onOpenCustomSolver?: () => void;
  onRemoveCustom?: (code: string) => void;
};

export const AtlasHome: React.FC<AtlasHomeProps> = ({
  atlas,
  customLanguages = [],
  onSelectLanguage,
  onOpenCustomSolver,
  onRemoveCustom,
}) => {
  const [search, setSearch] = useState('');
  const [family, setFamily] = useState<string>('ALL');
  const [script, setScript] = useState<string>('ALL');
  const [showZero, setShowZero] = useState(false);

  const solved = useMemo(
    () => atlas.languages.filter((l) => l.totalSquaresFound > 0),
    [atlas.languages],
  );
  const unsolved = useMemo(
    () => atlas.languages.filter((l) => l.totalSquaresFound === 0),
    [atlas.languages],
  );

  const families = useMemo(() => {
    const set = new Set(solved.map((l) => l.family));
    return ['ALL', ...Array.from(set).sort()];
  }, [solved]);

  const scripts = useMemo(() => {
    const set = new Set(solved.map((l) => l.script));
    return ['ALL', ...Array.from(set).sort()];
  }, [solved]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return solved.filter((l) => {
      if (family !== 'ALL' && l.family !== family) return false;
      if (script !== 'ALL' && l.script !== script) return false;
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        l.nativeName.toLowerCase().includes(q) ||
        l.code.toLowerCase().includes(q) ||
        l.family.toLowerCase().includes(q) ||
        l.script.toLowerCase().includes(q)
      );
    });
  }, [solved, search, family, script]);

  const formatCount = (l: LanguageSummary) =>
    `${l.totalSquaresFound.toLocaleString()}${l.searchCapped ? '+' : ''}`;

  return (
    <div className="atlas-home">
      <section className="atlas-hero">
        <div className="atlas-hero__eyebrow">UNIVERSAL 5×5 PALINDROMIC SOLVER</div>
        <h2 className="atlas-hero__title">Every Sator square across world languages</h2>
        <p className="atlas-hero__lead">
          Exhaustive combinatorial search over open Hunspell lexicons and verified dictionaries,
          adapted to each writing system&apos;s orthography.
        </p>

        <div className="kpi-grid">
          <div className="kpi-card">
            <span className="kpi-card__value">{atlas.meta.languagesWithSquares}</span>
            <span className="kpi-card__label">Languages solved</span>
            <span className="kpi-card__sub">of {atlas.meta.languagesAnalyzed} analyzed</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-card__value">
              {atlas.meta.totalSquaresGlobal.toLocaleString()}
            </span>
            <span className="kpi-card__label">Sator squares</span>
            <span className="kpi-card__sub">
              {atlas.meta.totalExactSquaresGlobal.toLocaleString()} exact 5/5 unaccented
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-card__value">{atlas.meta.scriptsCovered.length}</span>
            <span className="kpi-card__label">Writing systems</span>
            <span className="kpi-card__sub">{atlas.meta.scriptsCovered.join(' · ')}</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-card__value">
              {atlas.meta.totalVocabGlobal.toLocaleString()}
            </span>
            <span className="kpi-card__label">5-letter forms</span>
            <span className="kpi-card__sub">expanded from open lexicons</span>
          </div>
        </div>

        {onOpenCustomSolver && (
          <div className="atlas-callout">
            <div className="atlas-callout__text">
              <strong>Bring your own dictionary.</strong> Upload <code>.txt</code>,{' '}
              <code>.dic/.aff</code>, <code>.oxt</code>, <code>.zip</code>, <code>.gz</code>,{' '}
              <code>.csv</code>, <code>.tsv</code>, <code>.json</code>, <code>.jsonl</code>,{' '}
              <code>.xml/.xdxf</code>, <code>.dsl</code> or paste any wordlist — solved locally in
              your browser.
            </div>
            <button
              type="button"
              className="action-btn is-primary"
              onClick={onOpenCustomSolver}
            >
              ↑ Upload custom dictionary
            </button>
          </div>
        )}
      </section>

      {customLanguages.length > 0 && (
        <section className="custom-section" aria-label="Your custom dictionaries">
          <div className="custom-section__head">
            <h3 className="custom-section__title">Your Custom Dictionaries</h3>
            <span className="chips-label">Session-only · processed locally</span>
          </div>
          <div className="lang-grid">
            {customLanguages.map((lang) => (
              <article key={lang.code} className="lang-card lang-card--custom">
                <button
                  type="button"
                  className="lang-card__trigger"
                  onClick={() => onSelectLanguage(lang.code)}
                >
                  <div className="lang-card__top">
                    <div className="lang-card__names">
                      <h3 className="lang-card__native" dir={lang.rtl ? 'rtl' : 'ltr'}>
                        {lang.nativeName}
                      </h3>
                      <span className="lang-card__en">{lang.source}</span>
                    </div>
                    <span className="lang-card__script">{lang.script}</span>
                  </div>
                  <div className="lang-card__body">
                    {lang.topSquare && (
                      <div className="lang-card__preview">
                        <SatorMatrix
                          rows={lang.topSquare}
                          size="mini"
                          rtl={lang.rtl}
                          showGrid
                          showCross
                        />
                      </div>
                    )}
                    <div className="lang-card__stats">
                      <div className="lang-card__count">
                        <strong>{formatCount(lang)}</strong>
                        <span>squares</span>
                      </div>
                      <div className="lang-card__meta">
                        <span>{lang.exactSquaresFound.toLocaleString()} exact 5/5</span>
                        <span>{lang.vocabCount.toLocaleString()} forms</span>
                      </div>
                    </div>
                  </div>
                </button>
                {onRemoveCustom && (
                  <button
                    type="button"
                    className="lang-card__remove"
                    onClick={() => onRemoveCustom(lang.code)}
                    aria-label={`Remove ${lang.name}`}
                  >
                    Remove
                  </button>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="atlas-filters" aria-label="Filter languages">
        <div className="search-row">
          <div className="search-box">
            <span className="search-box__icon" aria-hidden="true">
              ⌕
            </span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter language (e.g. Spanish, 日本, Greek, he, Cyrillic)…"
              aria-label="Filter languages"
            />
            {search && (
              <button
                type="button"
                className="search-box__clear"
                onClick={() => setSearch('')}
                aria-label="Clear language filter"
              >
                ×
              </button>
            )}
          </div>
          <div className="search-count">
            <strong>{filtered.length}</strong> languages
          </div>
        </div>

        <div className="atlas-filter-group">
          <span className="chips-label">Family:</span>
          {families.map((fam) => (
            <button
              key={fam}
              type="button"
              className={`pill-btn ${family === fam ? 'is-active' : ''}`}
              onClick={() => setFamily(fam)}
            >
              {fam === 'ALL' ? 'All families' : fam}
            </button>
          ))}
        </div>

        <div className="atlas-filter-group">
          <span className="chips-label">Script:</span>
          {scripts.map((sc) => (
            <button
              key={sc}
              type="button"
              className={`pill-btn ${script === sc ? 'is-active' : ''}`}
              onClick={() => setScript(sc)}
            >
              {sc === 'ALL' ? 'All scripts' : sc}
            </button>
          ))}
        </div>
      </section>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state__title">No solved languages match your filters.</p>
          <button
            type="button"
            className="action-btn"
            onClick={() => {
              setSearch('');
              setFamily('ALL');
              setScript('ALL');
            }}
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="lang-grid">
          {filtered.map((lang) => (
            <article key={lang.code} className="lang-card">
              <button
                type="button"
                className="lang-card__trigger"
                onClick={() => onSelectLanguage(lang.code)}
                aria-label={`Open ${lang.name} (${lang.nativeName}) — ${formatCount(lang)} Sator squares`}
              >
                <div className="lang-card__top">
                  <div className="lang-card__names">
                    <h3 className="lang-card__native" dir={lang.rtl ? 'rtl' : 'ltr'}>
                      {lang.nativeName}
                    </h3>
                    <span className="lang-card__en">
                      {lang.name} · <code>{lang.code}</code>
                    </span>
                  </div>
                  <span className="lang-card__script">{lang.script}</span>
                </div>

                <div className="lang-card__body">
                  {lang.topSquare && (
                    <div className="lang-card__preview">
                      <SatorMatrix
                        rows={lang.topSquare}
                        size="mini"
                        rtl={lang.rtl}
                        showGrid
                        showCross
                      />
                    </div>
                  )}
                  <div className="lang-card__stats">
                    <div className="lang-card__count">
                      <strong>{formatCount(lang)}</strong>
                      <span>squares</span>
                    </div>
                    <div className="lang-card__meta">
                      <span>{lang.exactSquaresFound.toLocaleString()} exact 5/5</span>
                      <span>{lang.vocabCount.toLocaleString()} forms</span>
                      <span>{lang.family}</span>
                    </div>
                    {lang.topWords.length > 0 && (
                      <div className="lang-card__topwords" dir={lang.rtl ? 'rtl' : 'ltr'}>
                        {lang.topWords.join(' · ')}
                      </div>
                    )}
                  </div>
                </div>
              </button>
            </article>
          ))}
        </div>
      )}

      {unsolved.length > 0 && (
        <section className="unsolved-section">
          <button
            type="button"
            className="text-btn"
            aria-expanded={showZero}
            onClick={() => setShowZero((v) => !v)}
          >
            {showZero ? 'Hide' : 'Show'} {unsolved.length} analyzed languages with 0 squares found
          </button>
          {showZero && (
            <div className="unsolved-list">
              {unsolved.map((l) => (
                <div key={l.code} className="unsolved-item">
                  <strong>{l.name}</strong> ({l.nativeName}, <code>{l.code}</code>) · {l.script} ·{' '}
                  {l.vocabCount.toLocaleString()} 5-letter forms
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
