import React, { useEffect, useState } from 'react';
import type { LanguageSummary, ReadingAxis, SatorSquare, SatorWord } from '../types';
import { generateSatorSvg } from '../utils/satorSearch';
import { fetchLiveDefinition, getDictionaryLinks } from '../utils/wiktionaryLookup';
import { SatorMatrix } from './SatorMatrix';

type SatorModalProps = {
  square: SatorSquare | null;
  wordsMap: Record<string, SatorWord>;
  language: LanguageSummary;
  defaultShowGrid?: boolean;
  defaultShowCross?: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
};

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const AXIS_OPTIONS: Array<{ id: ReadingAxis; label: string }> = [
  { id: 'all', label: 'Full square' },
  { id: 'lr', label: '→ Horizontal' },
  { id: 'tb', label: '↓ Vertical' },
  { id: 'rl', label: '← Reverse' },
  { id: 'cross', label: '✚ Central cross' },
];

export const SatorModal: React.FC<SatorModalProps> = ({
  square,
  wordsMap,
  language,
  defaultShowGrid = true,
  defaultShowCross = true,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
}) => {
  const [axis, setAxis] = useState<ReadingAxis>('all');
  const [showGrid, setShowGrid] = useState(defaultShowGrid);
  const [showCross, setShowCross] = useState(defaultShowCross);
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);
  const [copiedState, setCopiedState] = useState<'grid' | 'link' | null>(null);
  const [liveDefs, setLiveDefs] = useState<Record<string, string>>({});

  useEffect(() => {
    setAxis('all');
    setShowGrid(defaultShowGrid);
    setShowCross(defaultShowCross);
    setHoveredRow(null);
    setCopiedState(null);
    setLiveDefs({});
  }, [square?.id, defaultShowGrid, defaultShowCross]);

  useEffect(() => {
    if (!square) return;
    let cancelled = false;
    for (const token of square.rows) {
      const w = wordsMap[token];
      if (!w || w.def) continue;
      fetchLiveDefinition(w.raw, language.code, language.name, language.wiktCode).then((def) => {
        if (!cancelled && def) {
          setLiveDefs((prev) => ({ ...prev, [token]: def }));
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [square, wordsMap, language.code, language.name, language.wiktCode]);

  useEffect(() => {
    if (!square) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
      else if (ev.key === 'ArrowLeft' && hasPrev) onPrev();
      else if (ev.key === 'ArrowRight' && hasNext) onNext();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [square, hasPrev, hasNext, onPrev, onNext, onClose]);

  if (!square) return null;

  const handleCopyGrid = async () => {
    const text = square.rows.map((r) => Array.from(r).join(' ')).join('\n');
    if (await copyTextSafe(text)) {
      setCopiedState('grid');
      window.setTimeout(() => setCopiedState(null), 1800);
    }
  };

  const handleCopyLink = async () => {
    if (await copyTextSafe(window.location.href)) {
      setCopiedState('link');
      window.setTimeout(() => setCopiedState(null), 1800);
    }
  };

  const handleDownloadSvg = () => {
    const svg = generateSatorSvg(square.rows, {
      showGrid,
      showCross,
      rtl: language.rtl,
      caption: `ALPHASATOR · ${language.name.toUpperCase()} · #${square.index}`,
    });
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alphasator-${language.code}-${square.index}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Details for square ${square.rows.join(' ')}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet">
        <header className="modal-sheet__top">
          <div className="modal-sheet__meta">
            <span className="modal-sheet__index">№ {String(square.index).padStart(3, '0')}</span>
            <span className="modal-sheet__title">
              {language.name} · {square.exactCount}/5 exact
            </span>
          </div>
          <div className="modal-sheet__nav">
            <button
              type="button"
              className="icon-btn"
              disabled={!hasPrev}
              onClick={onPrev}
              title="Previous square (←)"
            >
              ←
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={!hasNext}
              onClick={onNext}
              title="Next square (→)"
            >
              →
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>
        </header>

        <div className="modal-sheet__body">
          <div className="modal-sheet__left">
            <div className="modal-sheet__stone">
              <SatorMatrix
                rows={square.rows}
                size="monument"
                rtl={language.rtl}
                showGrid={showGrid}
                showCross={showCross}
                hoveredIndex={hoveredRow}
                activeDirection={axis}
                onRowHover={setHoveredRow}
              />
            </div>

            <div className="axis-pills" role="group" aria-label="Reading axis">
              {AXIS_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`pill-btn ${axis === opt.id ? 'is-active' : ''}`}
                  onClick={() => setAxis(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="modal-sheet__toggles">
              <label className="check-toggle">
                <input
                  type="checkbox"
                  checked={showGrid}
                  onChange={(e) => setShowGrid(e.target.checked)}
                />
                <span>Incised grid</span>
              </label>
              <label className="check-toggle">
                <input
                  type="checkbox"
                  checked={showCross}
                  onChange={(e) => setShowCross(e.target.checked)}
                />
                <span>Central cross</span>
              </label>
            </div>

            <div className="modal-sheet__actions">
              <button type="button" className="action-btn" onClick={handleCopyGrid}>
                {copiedState === 'grid' ? 'Copied' : 'Copy square'}
              </button>
              <button type="button" className="action-btn" onClick={handleCopyLink}>
                {copiedState === 'link' ? 'Link copied' : 'Copy link'}
              </button>
              <button type="button" className="action-btn is-primary" onClick={handleDownloadSvg}>
                Download SVG
              </button>
            </div>
          </div>

          <div className="modal-sheet__right">
            <div className="lexicon-list">
              {square.rows.map((token, idx) => {
                const word = wordsMap[token];
                const raw = word?.raw ?? token.toLowerCase();
                const lemma = word?.lemma ?? raw;
                const def = word?.def || liveDefs[token] || '';
                const links = getDictionaryLinks(lemma || raw, language.code, language.wiktCode);
                const isRowActive = hoveredRow === idx;

                return (
                  <div
                    key={`${square.id}-word-${idx}`}
                    className={`lexicon-item ${isRowActive ? 'is-hovered' : ''}`}
                    onMouseEnter={() => setHoveredRow(idx)}
                    onMouseLeave={() => setHoveredRow(null)}
                  >
                    <div className="lexicon-item__head">
                      <div className="lexicon-item__tokens" dir={language.rtl ? 'rtl' : 'ltr'}>
                        <span className="lexicon-item__upper">{token}</span>
                        <span className="lexicon-item__raw">{raw}</span>
                        {lemma && lemma !== raw && (
                          <span className="lexicon-item__lemma">({lemma})</span>
                        )}
                        {word && !word.exact && (
                          <span className="lexicon-item__accent-tag">diacritic</span>
                        )}
                      </div>
                      <div className="lexicon-item__links">
                        {links.map((lnk) => (
                          <a
                            key={lnk.label}
                            href={lnk.url}
                            target="_blank"
                            rel="noreferrer"
                            className="lexicon-item__link"
                          >
                            {lnk.label} ↗
                          </a>
                        ))}
                      </div>
                    </div>

                    {def && (
                      <p className="lexicon-item__def" dir={language.rtl ? 'rtl' : 'ltr'}>
                        {def}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
