import React, { useEffect, useState } from 'react';
import type { LanguageSummary, SatorSquare, SatorWord, ViewMode } from '../types';
import { fetchLiveDefinition } from '../utils/wiktionaryLookup';
import { SatorMatrix } from './SatorMatrix';

type SatorCardProps = {
  square: SatorSquare;
  wordsMap: Record<string, SatorWord>;
  language: LanguageSummary;
  viewMode: ViewMode;
  showGrid: boolean;
  showCross: boolean;
  highlightedIndices?: number[];
  onSelect: (square: SatorSquare) => void;
};

export const SatorCard: React.FC<SatorCardProps> = ({
  square,
  wordsMap,
  language,
  viewMode,
  showGrid,
  showCross,
  highlightedIndices = [],
  onSelect,
}) => {
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);
  const [liveDef, setLiveDef] = useState<string>('');
  const [loadingDef, setLoadingDef] = useState<boolean>(false);

  const matchedSet = new Set(highlightedIndices);
  const hoveredToken = hoveredRow !== null ? square.rows[hoveredRow] : null;
  const hoveredWord = hoveredToken ? wordsMap[hoveredToken] : undefined;
  const staticDef = hoveredWord?.def || '';
  const displayedDef = staticDef || liveDef;

  useEffect(() => {
    setLiveDef('');
    if (!hoveredWord || staticDef) {
      setLoadingDef(false);
      return;
    }
    let cancelled = false;
    setLoadingDef(true);
    fetchLiveDefinition(hoveredWord.raw, language.code, language.name, language.wiktCode).then(
      (res) => {
        if (!cancelled) {
          setLiveDef(res);
          setLoadingDef(false);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [hoveredWord, staticDef, language.code, language.name, language.wiktCode]);

  const badgeLabel =
    square.exactCount === 5
      ? language.code === 'ca-valencia'
        ? 'AVL · 5/5 exact'
        : '5/5 exact'
      : language.code === 'ca-valencia'
        ? 'AVL verified'
        : `${square.exactCount}/5 exact`;

  const badgeClass = square.exactCount === 5 ? 'is-curated' : 'is-avl';

  return (
    <article className={`sator-card sator-card--${viewMode}`}>
      <button
        type="button"
        className="sator-card__trigger"
        onClick={() => onSelect(square)}
        aria-label={`Open square ${square.rows.join(' ')}`}
      >
        <header className="sator-card__head">
          <span className="sator-card__num">№ {String(square.index).padStart(3, '0')}</span>
          <span className={`sator-card__badge ${badgeClass}`}>{badgeLabel}</span>
        </header>

        <div className="sator-card__stone">
          <SatorMatrix
            rows={square.rows}
            size={viewMode === 'monument' ? 'monument' : 'card'}
            rtl={language.rtl}
            showGrid={showGrid}
            showCross={showCross}
            highlightedIndices={highlightedIndices}
            hoveredIndex={hoveredRow}
            onRowHover={setHoveredRow}
          />
        </div>

        <footer className="sator-card__foot">
          {hoveredWord && (
            <div className="word-def-tooltip" role="tooltip" dir={language.rtl ? 'rtl' : 'ltr'}>
              <div className="word-def-tooltip__head">
                <span className="word-def-tooltip__raw">{hoveredWord.raw}</span>
                {hoveredWord.lemma && hoveredWord.lemma !== hoveredWord.raw && (
                  <span className="word-def-tooltip__lemma">({hoveredWord.lemma})</span>
                )}
              </div>
              <p className="word-def-tooltip__body">
                {displayedDef
                  ? displayedDef
                  : loadingDef
                    ? 'Looking up definition on Wiktionary…'
                    : `Click square for dictionary links (${language.name}).`}
              </p>
            </div>
          )}
          <div className="sator-card__words" dir={language.rtl ? 'rtl' : 'ltr'}>
            {square.rows.map((token, idx) => {
              const word = wordsMap[token];
              const display = word?.raw ?? token.toLowerCase();
              const isMatch = matchedSet.has(idx) || hoveredRow === idx;
              const hasAccent = word ? !word.exact : false;
              return (
                <React.Fragment key={`${square.id}-${idx}`}>
                  <span
                    className={`word-chip ${isMatch ? 'is-match' : ''} ${
                      hasAccent ? 'is-accented' : ''
                    }`}
                    onMouseEnter={() => setHoveredRow(idx)}
                    onMouseLeave={() => setHoveredRow(null)}
                  >
                    {display}
                    {hasAccent ? '*' : ''}
                  </span>
                  {idx < 4 && <span className="word-sep">·</span>}
                </React.Fragment>
              );
            })}
          </div>
        </footer>
      </button>
    </article>
  );
};
