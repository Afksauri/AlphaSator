import React from 'react';
import type { FilterMode, LanguageSummary, ViewMode } from '../types';
import { normalizeQuery } from '../utils/satorSearch';

type ControlsDrawerProps = {
  languages: LanguageSummary[];
  activeLanguage: LanguageSummary;
  filterMode: FilterMode;
  viewMode: ViewMode;
  query: string;
  showCross: boolean;
  showGrid: boolean;
  showRef: boolean;
  matchedCount: number;
  storedCount: number;
  exactStoredCount: number;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onSelectLanguage: (code: string) => void;
  onQueryChange: (q: string) => void;
  onFilterModeChange: (m: FilterMode) => void;
  onViewModeChange: (v: ViewMode) => void;
  onToggleCross: () => void;
  onToggleGrid: () => void;
  onToggleRef: () => void;
};

export const ControlsDrawer: React.FC<ControlsDrawerProps> = ({
  languages,
  activeLanguage,
  filterMode,
  viewMode,
  query,
  showCross,
  showGrid,
  showRef,
  matchedCount,
  storedCount,
  exactStoredCount,
  searchInputRef,
  onSelectLanguage,
  onQueryChange,
  onFilterModeChange,
  onViewModeChange,
  onToggleCross,
  onToggleGrid,
  onToggleRef,
}) => {
  const solved = languages.filter((l) => l.totalSquaresFound > 0);
  const normQuery = normalizeQuery(query, activeLanguage.script);

  return (
    <div className="controls-drawer">
      <div className="controls-drawer__inner">
        <div className="corpus-row">
          <label className="chips-label" htmlFor="lang-switcher">
            Language:
          </label>
          <select
            id="lang-switcher"
            className="lang-select"
            value={activeLanguage.code}
            onChange={(e) => onSelectLanguage(e.target.value)}
          >
            {solved.map((l) => (
              <option key={l.code} value={l.code}>
                {l.nativeName} — {l.name} ({l.totalSquaresFound.toLocaleString()}
                {l.searchCapped ? '+' : ''})
              </option>
            ))}
          </select>
        </div>

        <div className="search-row">
          <div className="search-box">
            <span className="search-box__icon" aria-hidden="true">
              ⌕
            </span>
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder={`Search word, lemma or definition in ${activeLanguage.name}…`}
              aria-label="Search squares"
            />
            {query && (
              <button
                type="button"
                className="search-box__clear"
                onClick={() => onQueryChange('')}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>
          <div className="search-count">
            <strong>{matchedCount}</strong> / {storedCount}
          </div>
        </div>

        {activeLanguage.quickChips.length > 0 && (
          <div className="chips-row">
            <span className="chips-label">Frequent:</span>
            {activeLanguage.quickChips.map((chip) => {
              const active = normQuery === normalizeQuery(chip, activeLanguage.script);
              return (
                <button
                  key={chip}
                  type="button"
                  className={`word-pill ${active ? 'is-active' : ''}`}
                  dir={activeLanguage.rtl ? 'rtl' : 'ltr'}
                  onClick={() => onQueryChange(active ? '' : chip)}
                >
                  {chip}
                </button>
              );
            })}
          </div>
        )}

        <div className="controls-row">
          <div className="filter-pills" role="tablist" aria-label="Filter mode">
            <button
              type="button"
              role="tab"
              aria-selected={filterMode === 'all'}
              className={`pill-btn ${filterMode === 'all' ? 'is-active' : ''}`}
              onClick={() => onFilterModeChange('all')}
            >
              All ({storedCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filterMode === 'exact'}
              className={`pill-btn ${filterMode === 'exact' ? 'is-active' : ''}`}
              onClick={() => onFilterModeChange('exact')}
            >
              5/5 Exact ({exactStoredCount})
            </button>
          </div>

          <div className="view-controls">
            <div className="segmented" role="group" aria-label="View mode">
              <button
                type="button"
                className={viewMode === 'grid' ? 'is-active' : ''}
                onClick={() => onViewModeChange('grid')}
              >
                Grid
              </button>
              <button
                type="button"
                className={viewMode === 'monument' ? 'is-active' : ''}
                onClick={() => onViewModeChange('monument')}
              >
                Monument
              </button>
            </div>
            <button
              type="button"
              className={`pill-btn ${showCross ? 'is-active' : ''}`}
              onClick={onToggleCross}
            >
              Central cross
            </button>
            <button
              type="button"
              className={`pill-btn ${showGrid ? 'is-active' : ''}`}
              onClick={onToggleGrid}
            >
              Grid lines
            </button>
            <button
              type="button"
              className={`pill-btn ${showRef ? 'is-active' : ''}`}
              onClick={onToggleRef}
            >
              Pompeii ref
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
