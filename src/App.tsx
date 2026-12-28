import { useEffect, useMemo, useRef, useState } from 'react';
import { AtlasHome } from './components/AtlasHome';
import { ControlsDrawer } from './components/ControlsDrawer';
import { CustomSolverModal } from './components/CustomSolverModal';
import { OriginalSatorRef } from './components/OriginalSatorRef';
import { SatorCard } from './components/SatorCard';
import { SatorModal } from './components/SatorModal';
import type {
  AtlasIndex,
  CustomSolveDiagnostics,
  FilterMode,
  LanguageDataset,
  LanguageSummary,
  SatorSquare,
  ViewMode,
} from './types';
import { filterAndRankSquares } from './utils/satorSearch';
import {
  type CustomSolveResult,
  exportSquaresAsCsv,
  exportSquaresAsJson,
} from './utils/satorSolver';

const PAGE_SIZE = 36;

function readInitialParams(): { lang: string | null; q: string; sq: string | null } {
  if (typeof window === 'undefined') return { lang: null, q: '', sq: null };
  const params = new URLSearchParams(window.location.search);
  return {
    lang: params.get('lang'),
    q: params.get('q') ?? '',
    sq: params.get('sq'),
  };
}

export default function App() {
  const initial = useMemo(() => readInitialParams(), []);
  const [atlas, setAtlas] = useState<AtlasIndex | null>(null);
  const [atlasError, setAtlasError] = useState<string | null>(null);

  const [activeLangCode, setActiveLangCode] = useState<string | null>(initial.lang);
  const [shardCache, setShardCache] = useState<Record<string, LanguageDataset>>({});
  const [loadingLang, setLoadingLang] = useState(false);

  const [query, setQuery] = useState(initial.q);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [showCross, setShowCross] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showRef, setShowRef] = useState(false);
  const [controlsOpen, setControlsOpen] = useState<boolean>(() => Boolean(initial.q.trim()));
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selectedSquare, setSelectedSquare] = useState<SatorSquare | null>(null);
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customLanguages, setCustomLanguages] = useState<LanguageSummary[]>([]);
  const [customDiagnostics, setCustomDiagnostics] = useState<Record<string, CustomSolveDiagnostics>>(
    {},
  );
  const pendingSqRef = useRef<string | null>(initial.sq);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetch('/data/index.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<AtlasIndex>;
      })
      .then((data) => setAtlas(data))
      .catch((err: unknown) => setAtlasError(String(err)));
  }, []);

  const allLanguages = useMemo(
    () => (atlas ? [...customLanguages, ...atlas.languages] : customLanguages),
    [atlas, customLanguages],
  );

  const activeLanguage = useMemo(
    () => allLanguages.find((l) => l.code === activeLangCode) ?? null,
    [allLanguages, activeLangCode],
  );

  const activeDataset = activeLangCode ? shardCache[activeLangCode] ?? null : null;
  const activeCustomDiag = activeLangCode ? customDiagnostics[activeLangCode] ?? null : null;

  useEffect(() => {
    if (!activeLangCode) return;
    if (shardCache[activeLangCode]) {
      if (pendingSqRef.current) {
        const found = shardCache[activeLangCode].squares.find(
          (s) => s.id === pendingSqRef.current,
        );
        if (found) setSelectedSquare(found);
        pendingSqRef.current = null;
      }
      return;
    }

    if (activeLangCode.startsWith('custom-')) {
      setActiveLangCode(null);
      return;
    }

    let cancelled = false;
    setLoadingLang(true);
    fetch(`/data/languages/${encodeURIComponent(activeLangCode)}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<LanguageDataset>;
      })
      .then((data) => {
        if (cancelled) return;
        setShardCache((prev) => ({ ...prev, [activeLangCode]: data }));
        setLoadingLang(false);
        if (pendingSqRef.current) {
          const found = data.squares.find((s) => s.id === pendingSqRef.current);
          if (found) setSelectedSquare(found);
          pendingSqRef.current = null;
        }
      })
      .catch(() => {
        if (!cancelled) setLoadingLang(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeLangCode, shardCache]);

  const { items: matchedSquares, matchedWordsBySquareId } = useMemo(() => {
    if (!activeDataset || !activeLanguage) {
      return { items: [], matchedWordsBySquareId: {} };
    }
    return filterAndRankSquares(activeDataset.squares, activeDataset.words, {
      query,
      filterMode,
      script: activeLanguage.script,
    });
  }, [activeDataset, activeLanguage, query, filterMode]);

  const exactStoredCount = useMemo(
    () => activeDataset?.squares.filter((s) => s.exactCount === 5).length ?? 0,
    [activeDataset],
  );

  const handleSelectLanguage = (code: string) => {
    setActiveLangCode(code);
    setQuery('');
    setFilterMode('all');
    setSelectedSquare(null);
    setVisibleCount(PAGE_SIZE);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleGoHome = () => {
    setActiveLangCode(null);
    setQuery('');
    setSelectedSquare(null);
    setControlsOpen(false);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleCustomSolved = (result: CustomSolveResult) => {
    const code = result.summary.code;
    setCustomLanguages((prev) => [result.summary, ...prev]);
    setShardCache((prev) => ({ ...prev, [code]: result.dataset }));
    setCustomDiagnostics((prev) => ({ ...prev, [code]: result.diagnostics }));
    setActiveLangCode(code);
    setQuery('');
    setFilterMode('all');
    setSelectedSquare(null);
    setVisibleCount(PAGE_SIZE);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleRemoveCustom = (code: string) => {
    setCustomLanguages((prev) => prev.filter((l) => l.code !== code));
    setShardCache((prev) => {
      const next = { ...prev };
      delete next[code];
      return next;
    });
    setCustomDiagnostics((prev) => {
      const next = { ...prev };
      delete next[code];
      return next;
    });
    if (activeLangCode === code) {
      handleGoHome();
    }
  };

  const triggerDownload = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    if (controlsOpen) searchInputRef.current?.focus();
  }, [controlsOpen]);

  useEffect(() => {
    if (selectedSquare || !activeLangCode) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
      if (ev.key === '/' && !inInput) {
        ev.preventDefault();
        setControlsOpen(true);
      } else if (ev.key === 'Escape' && controlsOpen) {
        setControlsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [controlsOpen, selectedSquare, activeLangCode]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [query, filterMode, viewMode, activeLangCode]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = activeLanguage
      ? `ALPHASATOR · ${activeLanguage.name.toUpperCase()} — 5×5 Sator Squares`
      : 'AlphaSator — Universal 5×5 Sator Square Atlas';
  }, [activeLanguage]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const shareable = Boolean(activeLangCode && !activeLangCode.startsWith('custom-'));
    if (shareable && activeLangCode) params.set('lang', activeLangCode);
    else params.delete('lang');

    if (shareable && query.trim()) params.set('q', query.trim());
    else params.delete('q');

    if (shareable && selectedSquare) params.set('sq', selectedSquare.id);
    else params.delete('sq');

    const qs = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, [activeLangCode, query, selectedSquare]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || visibleCount >= matchedSquares.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(prev + PAGE_SIZE, matchedSquares.length));
        }
      },
      { rootMargin: '420px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visibleCount, matchedSquares.length]);

  const visibleSquares = useMemo(
    () => matchedSquares.slice(0, visibleCount),
    [matchedSquares, visibleCount],
  );

  const selectedPos = useMemo(() => {
    if (!selectedSquare) return -1;
    return matchedSquares.findIndex((s) => s.id === selectedSquare.id);
  }, [matchedSquares, selectedSquare]);

  const hasMore = visibleCount < matchedSquares.length;

  return (
    <div className="app-shell">
      <div className="stone-grain" aria-hidden="true" />

      <header className="site-header">
        <div className="site-header__inner">
          <div className="site-header__brand">
            <button type="button" className="brand-home-btn" onClick={handleGoHome}>
              <h1 className="site-title">
                {activeLanguage ? `ALPHASATOR · ${activeLanguage.name.toUpperCase()}` : 'ALPHASATOR'}
              </h1>
            </button>
            <p className="site-subtitle">
              {activeLanguage
                ? `${activeLanguage.nativeName} · ${activeLanguage.totalSquaresFound.toLocaleString()}${activeLanguage.searchCapped ? '+' : ''} squares · ${activeLanguage.script}`
                : atlas
                  ? `${atlas.meta.languagesWithSquares} languages · ${atlas.meta.totalSquaresGlobal.toLocaleString()} squares · ${atlas.meta.scriptsCovered.length} scripts`
                  : 'Universal 5×5 Sator Square Atlas'}
            </p>
          </div>

          <div className="site-header__actions">
            <button
              type="button"
              className="pill-btn custom-upload-btn"
              onClick={() => setCustomModalOpen(true)}
            >
              ↑ Custom Dictionary
            </button>
            {activeLanguage ? (
              <>
                <button type="button" className="pill-btn" onClick={handleGoHome}>
                  ← World Atlas
                </button>
                {!controlsOpen && query.trim() && (
                  <button
                    type="button"
                    className="active-query-pill"
                    onClick={() => setQuery('')}
                    title="Clear active search"
                  >
                    «{query.trim()}» ×
                  </button>
                )}
                <button
                  type="button"
                  className={`controls-toggle-btn ${controlsOpen ? 'is-open' : ''}`}
                  aria-expanded={controlsOpen}
                  onClick={() => setControlsOpen((v) => !v)}
                >
                  {controlsOpen ? '✕ Close' : '⌕ Search & options'}
                </button>
              </>
            ) : (
              <button
                type="button"
                className={`pill-btn ${showRef ? 'is-active' : ''}`}
                onClick={() => setShowRef((v) => !v)}
              >
                Pompeii 79 AD ref
              </button>
            )}
          </div>
        </div>

        {controlsOpen && activeLanguage && activeDataset && atlas && (
          <ControlsDrawer
            languages={allLanguages}
            activeLanguage={activeLanguage}
            filterMode={filterMode}
            viewMode={viewMode}
            query={query}
            showCross={showCross}
            showGrid={showGrid}
            showRef={showRef}
            matchedCount={matchedSquares.length}
            storedCount={activeDataset.squares.length}
            exactStoredCount={exactStoredCount}
            searchInputRef={searchInputRef}
            onSelectLanguage={handleSelectLanguage}
            onQueryChange={setQuery}
            onFilterModeChange={setFilterMode}
            onViewModeChange={setViewMode}
            onToggleCross={() => setShowCross((v) => !v)}
            onToggleGrid={() => setShowGrid((v) => !v)}
            onToggleRef={() => setShowRef((v) => !v)}
          />
        )}
      </header>

      <OriginalSatorRef open={showRef} onClose={() => setShowRef(false)} />

      <main className="catalog-main">
        {atlasError && (
          <div className="empty-state">
            <p className="empty-state__title">Failed to load atlas index: {atlasError}</p>
          </div>
        )}

        {!atlas && !atlasError && (
          <div className="empty-state">
            <p className="empty-state__title">Loading global Sator atlas…</p>
          </div>
        )}

        {atlas && !activeLangCode && (
          <AtlasHome
            atlas={atlas}
            customLanguages={customLanguages}
            onSelectLanguage={handleSelectLanguage}
            onOpenCustomSolver={() => setCustomModalOpen(true)}
            onRemoveCustom={handleRemoveCustom}
          />
        )}

        {atlas && activeLangCode && loadingLang && !activeDataset && (
          <div className="empty-state">
            <p className="empty-state__title">
              Loading {activeLanguage?.name ?? activeLangCode} squares…
            </p>
          </div>
        )}

        {atlas && activeLanguage && activeDataset && (
          <>
            {activeLanguage.isCustom && activeCustomDiag && (
              <div className="custom-banner">
                <div className="custom-banner__info">
                  <strong>Custom Dictionary Solved</strong> ·{' '}
                  <span>{activeCustomDiag.formatsDetected.join(', ') || 'text'}</span> ·{' '}
                  <span>{activeCustomDiag.detectedScript}</span> ·{' '}
                  <span>{activeCustomDiag.fiveLetterCount.toLocaleString()} 5-letter forms</span> ·{' '}
                  <span>{activeCustomDiag.reversiblesCount.toLocaleString()} reversibles</span> ·{' '}
                  <span>{activeCustomDiag.palindromesCount.toLocaleString()} palindromes</span> ·{' '}
                  <span>{activeCustomDiag.elapsedMs} ms</span>
                  {activeCustomDiag.affixExpanded ? ' · Affix expanded' : ''}
                </div>
                <div className="custom-banner__actions">
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() =>
                      triggerDownload(
                        exportSquaresAsJson(activeDataset),
                        `${activeLanguage.code}.json`,
                        'application/json;charset=utf-8',
                      )
                    }
                  >
                    Export JSON
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() =>
                      triggerDownload(
                        exportSquaresAsCsv(activeDataset),
                        `${activeLanguage.code}.csv`,
                        'text/csv;charset=utf-8',
                      )
                    }
                  >
                    Export CSV
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() => setCustomModalOpen(true)}
                  >
                    Upload another
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() => handleRemoveCustom(activeLanguage.code)}
                  >
                    Remove
                  </button>
                </div>
              </div>
            )}

            {activeDataset.meta.totalSquaresFound > activeDataset.squares.length && (
              <div className="shard-banner">
                Showing the top <strong>{activeDataset.squares.length}</strong> ranked squares out of{' '}
                <strong>
                  {activeDataset.meta.totalSquaresFound.toLocaleString()}
                  {activeDataset.meta.searchCapped ? '+' : ''}
                </strong>{' '}
                solved in {activeLanguage.name} ({activeDataset.meta.source}).
              </div>
            )}

            {matchedSquares.length === 0 ? (
              <div className="empty-state">
                <p className="empty-state__title">
                  No matches{query.trim() ? ` for «${query.trim()}»` : ''} in this filter.
                </p>
                <div className="empty-state__actions">
                  {query.trim() && (
                    <button type="button" className="action-btn" onClick={() => setQuery('')}>
                      Clear search
                    </button>
                  )}
                  {filterMode !== 'all' && (
                    <button
                      type="button"
                      className="action-btn is-primary"
                      onClick={() => setFilterMode('all')}
                    >
                      Show all ({activeDataset.squares.length})
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className={`catalog-grid catalog-grid--${viewMode}`}>
                  {visibleSquares.map((sq) => (
                    <SatorCard
                      key={sq.id}
                      square={sq}
                      wordsMap={activeDataset.words}
                      language={activeLanguage}
                      viewMode={viewMode}
                      showGrid={showGrid}
                      showCross={showCross}
                      highlightedIndices={matchedWordsBySquareId[sq.id]}
                      onSelect={setSelectedSquare}
                    />
                  ))}
                </div>

                {hasMore && (
                  <div className="load-more-wrap" ref={sentinelRef}>
                    <button
                      type="button"
                      className="action-btn"
                      onClick={() =>
                        setVisibleCount((prev) =>
                          Math.min(prev + PAGE_SIZE, matchedSquares.length),
                        )
                      }
                    >
                      Load more ({visibleSquares.length} of {matchedSquares.length})
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>

      <footer className="site-footer">
        <span>
          Open sources: Scrabble (CSW24, ODS9, FILE 2027, ZINGA, OpenTaal, SJP, LOC, Netskrafl) ·
          Wiktionary / Kaikki · LibreOffice / Hunspell · AVL DNV / IEC DIEC2 / DCVB
        </span>
        <span>* Word with diacritic or orthographic mark in normal spelling</span>
        <span className="site-footer__credit">
          AlphaSator · Developed by Jordi Palau &amp; Fran Yera (December 2026)
        </span>
      </footer>

      <CustomSolverModal
        open={customModalOpen}
        onClose={() => setCustomModalOpen(false)}
        onSolved={handleCustomSolved}
      />

      {activeLanguage && activeDataset && (
        <SatorModal
          square={selectedSquare}
          wordsMap={activeDataset.words}
          language={activeLanguage}
          defaultShowGrid={showGrid}
          defaultShowCross={showCross}
          hasPrev={selectedPos > 0}
          hasNext={selectedPos >= 0 && selectedPos < matchedSquares.length - 1}
          onPrev={() => {
            if (selectedPos > 0) setSelectedSquare(matchedSquares[selectedPos - 1]);
          }}
          onNext={() => {
            if (selectedPos >= 0 && selectedPos < matchedSquares.length - 1) {
              setSelectedSquare(matchedSquares[selectedPos + 1]);
            }
          }}
          onClose={() => setSelectedSquare(null)}
        />
      )}
    </div>
  );
}
