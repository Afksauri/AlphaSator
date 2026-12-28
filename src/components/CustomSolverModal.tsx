import React, { useEffect, useRef, useState } from 'react';
import type { CustomSolveDiagnostics } from '../types';
import type { CustomParseOptions, ScriptChoice } from '../utils/dictionaryParser';
import { type CustomSolveResult, solveCustomDictionary } from '../utils/satorSolver';
import type { SolverWorkerRequest, SolverWorkerResponse } from '../workers/satorSolver.worker';

type CustomSolverModalProps = {
  open: boolean;
  onClose: () => void;
  onSolved: (result: CustomSolveResult) => void;
};

const ACCEPTED_EXTS =
  '.txt,.dic,.aff,.csv,.tsv,.json,.jsonl,.ndjson,.xml,.xdxf,.dsl,.md,.html,.htm,.lst,.words,.lex,.zip,.gz,.oxt';

const SUPPORTED_FORMATS = [
  '.txt',
  '.dic + .aff',
  '.oxt / .zip',
  '.gz',
  '.csv / .tsv',
  '.json',
  '.jsonl (Kaikki)',
  '.xml / .xdxf',
  '.dsl',
  '.md / .html',
];

const SCRIPT_OPTIONS: Array<{ value: ScriptChoice; label: string }> = [
  { value: 'auto', label: 'Auto-detect script' },
  { value: 'Latin', label: 'Latin (A–Z)' },
  { value: 'Cyrillic', label: 'Cyrillic (А–Я)' },
  { value: 'Greek', label: 'Greek (Α–Ω)' },
  { value: 'Hebrew', label: 'Hebrew (RTL)' },
  { value: 'Arabic', label: 'Arabic / Persian (RTL)' },
  { value: 'Armenian', label: 'Armenian' },
  { value: 'Georgian', label: 'Georgian' },
  { value: 'Hangul', label: 'Hangul (Korean)' },
  { value: 'Devanagari', label: 'Devanagari' },
  { value: 'Kana', label: 'Japanese (Kana)' },
  { value: 'Universal', label: 'Universal (any 5 letters)' },
];

const LATIN_SAMPLE = `# Classic Pompeii 79 AD Latin Sator words + bonus terms
sator\tsower, planter, founder
arepo\tplowman (contested hapax legomenon)
tenet\tholds, keeps, maintains
opera\tworks, deeds, effort
rotas\twheels, rotations
malam\tevil, bad
mores\tcustoms, habits
seror\tto be joined
rores\tdews
salas\thalls
atlas\tmap collection
radar\tpalindromic word
level\tflat plane
`;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const CustomSolverModal: React.FC<CustomSolverModalProps> = ({
  open,
  onClose,
  onSolved,
}) => {
  const [tab, setTab] = useState<'files' | 'paste'>('files');
  const [files, setFiles] = useState<File[]>([]);
  const [pastedText, setPastedText] = useState('');
  const [dictionaryName, setDictionaryName] = useState('');
  const [script, setScript] = useState<ScriptChoice>('auto');
  const [normalizeDiacritics, setNormalizeDiacritics] = useState(true);
  const [includeCapitalized, setIncludeCapitalized] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [running, setRunning] = useState(false);
  const [progressStage, setProgressStage] = useState('');
  const [progressPercent, setProgressPercent] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [zeroDiag, setZeroDiag] = useState<CustomSolveDiagnostics | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const runIdRef = useRef(0);

  const stopWorker = () => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    setRunning(false);
  };

  useEffect(() => {
    if (!open) {
      stopWorker();
      setErrorMsg(null);
      setZeroDiag(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !running) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, running, onClose]);

  useEffect(() => {
    return () => {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
    };
  }, []);

  if (!open) return null;

  const addFiles = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    if (arr.length === 0) return;
    setErrorMsg(null);
    setZeroDiag(null);
    setFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}`));
      const next = [...prev];
      for (const f of arr) {
        const key = `${f.name}:${f.size}`;
        if (!seen.has(key)) {
          seen.add(key);
          next.push(f);
        }
      }
      return next;
    });
    if (!dictionaryName.trim() && arr[0]?.name) {
      setDictionaryName(arr[0].name.replace(/\.(gz|zip|oxt)$/i, '').replace(/\.[^.]+$/, ''));
    }
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleLoadSample = () => {
    setTab('paste');
    setPastedText(LATIN_SAMPLE);
    setDictionaryName('Pompeii Latin Sample');
    setScript('Latin');
    setErrorMsg(null);
    setZeroDiag(null);
  };

  const canRun =
    !running &&
    ((tab === 'files' && files.length > 0) || (tab === 'paste' && pastedText.trim().length > 0));

  const finishResult = (result: CustomSolveResult) => {
    setRunning(false);
    setProgressPercent(100);
    if (result.diagnostics.totalSquaresFound === 0) {
      setZeroDiag(result.diagnostics);
    } else {
      setZeroDiag(null);
      onSolved(result);
      onClose();
    }
  };

  const handleRun = async () => {
    if (!canRun) return;
    setErrorMsg(null);
    setZeroDiag(null);
    setRunning(true);
    setProgressStage('Reading dictionary…');
    setProgressPercent(5);

    const runId = ++runIdRef.current;
    const options: CustomParseOptions = {
      script,
      normalizeDiacritics,
      includeCapitalized,
      includeAllCaps: true,
      dictionaryName:
        dictionaryName.trim() ||
        (tab === 'files' && files[0]?.name
          ? files[0].name.replace(/\.(gz|zip|oxt)$/i, '').replace(/\.[^.]+$/, '')
          : 'Custom Dictionary'),
    };

    try {
      const preparedFiles =
        tab === 'files'
          ? await Promise.all(
              files.map(async (f) => ({
                name: f.name,
                buffer: await f.arrayBuffer(),
              })),
            )
          : [];
      const textPayload = tab === 'paste' ? pastedText : undefined;

      if (typeof Worker !== 'undefined') {
        try {
          const worker = new Worker(new URL('../workers/satorSolver.worker.ts', import.meta.url), {
            type: 'module',
          });
          workerRef.current = worker;

          worker.onmessage = (ev: MessageEvent<SolverWorkerResponse>) => {
            if (ev.data.id !== runId) return;
            if (ev.data.type === 'progress') {
              setProgressStage(ev.data.stage);
              setProgressPercent(ev.data.percent);
            } else if (ev.data.type === 'done') {
              worker.terminate();
              workerRef.current = null;
              finishResult(ev.data.result);
            } else if (ev.data.type === 'error') {
              worker.terminate();
              workerRef.current = null;
              setRunning(false);
              setErrorMsg(ev.data.message);
            }
          };

          worker.onerror = (ev) => {
            worker.terminate();
            workerRef.current = null;
            setRunning(false);
            setErrorMsg(ev.message || 'Worker failed while solving dictionary.');
          };

          const req: SolverWorkerRequest = {
            id: runId,
            files: preparedFiles,
            pastedText: textPayload,
            options,
          };
          worker.postMessage(
            req,
            preparedFiles.map((f) => f.buffer),
          );
          return;
        } catch {
          // Fallback to main thread if worker fails to instantiate
        }
      }

      const result = solveCustomDictionary(
        preparedFiles.map((f) => ({ name: f.name, buffer: new Uint8Array(f.buffer) })),
        textPayload,
        options,
        (stage, percent) => {
          setProgressStage(stage);
          setProgressPercent(percent);
        },
      );
      finishResult(result);
    } catch (err) {
      setRunning(false);
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Solve custom dictionary"
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
    >
      <div className="modal-sheet custom-modal">
        <header className="modal-sheet__top">
          <div className="modal-sheet__meta">
            <span className="modal-sheet__index">LOCAL SOLVER</span>
            <span className="modal-sheet__title">Custom Dictionary Lab</span>
          </div>
          <div className="modal-sheet__nav">
            <button
              type="button"
              className="icon-btn"
              disabled={running}
              onClick={onClose}
              aria-label="Close"
            >
              ✕
            </button>
          </div>
        </header>

        <div className="custom-modal__body">
          <p className="custom-modal__intro">
            Upload your own dictionary or paste a wordlist. AlphaSator parses, normalizes, and
            solves strict 5×5 Sator squares <strong>100% locally in your browser</strong> — no data
            leaves your device.
          </p>

          <div className="format-badges" aria-label="Supported formats">
            {SUPPORTED_FORMATS.map((fmt) => (
              <span key={fmt} className="format-badge">
                {fmt}
              </span>
            ))}
          </div>

          <div className="segmented custom-modal__tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'files'}
              className={tab === 'files' ? 'is-active' : ''}
              disabled={running}
              onClick={() => setTab('files')}
            >
              Upload files
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'paste'}
              className={tab === 'paste' ? 'is-active' : ''}
              disabled={running}
              onClick={() => setTab('paste')}
            >
              Paste wordlist / text
            </button>
          </div>

          {tab === 'files' ? (
            <div className="custom-modal__upload-area">
              <div
                className={`dropzone ${isDragging ? 'is-dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  addFiles(e.dataTransfer.files);
                }}
                onClick={() => !running && fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !running) {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={`${ACCEPTED_EXTS},*/*`}
                  className="dropzone__input"
                  onChange={(e) => {
                    if (e.target.files) addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <span className="dropzone__icon" aria-hidden="true">
                  ↑
                </span>
                <strong>Drop dictionary file(s) here or click to browse</strong>
                <span className="dropzone__hint">
                  Tip: drop a Hunspell <code>.dic</code> + <code>.aff</code> pair together, or a
                  LibreOffice <code>.oxt</code> / <code>.zip</code> / <code>.gz</code> archive.
                </span>
              </div>

              {files.length > 0 && (
                <ul className="queued-files">
                  {files.map((f, idx) => (
                    <li key={`${f.name}-${f.size}-${idx}`} className="queued-file">
                      <span className="queued-file__name">{f.name}</span>
                      <span className="queued-file__size">{formatBytes(f.size)}</span>
                      <button
                        type="button"
                        className="queued-file__remove"
                        disabled={running}
                        onClick={() => removeFile(idx)}
                        aria-label={`Remove ${f.name}`}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="custom-modal__paste-area">
              <div className="custom-modal__paste-head">
                <label className="chips-label" htmlFor="custom-paste-input">
                  One word per line, comma-separated, TSV (word + definition), JSON or prose:
                </label>
                <button
                  type="button"
                  className="text-btn"
                  disabled={running}
                  onClick={handleLoadSample}
                >
                  Load Latin SATOR sample
                </button>
              </div>
              <textarea
                id="custom-paste-input"
                className="custom-textarea"
                rows={7}
                disabled={running}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder={'sator\narepo\ntenet\nopera\nrotas'}
              />
            </div>
          )}

          <div className="custom-options-grid">
            <label className="custom-field">
              <span className="chips-label">Dictionary label</span>
              <input
                type="text"
                className="custom-input"
                disabled={running}
                value={dictionaryName}
                onChange={(e) => setDictionaryName(e.target.value)}
                placeholder="e.g. My Italian List"
              />
            </label>

            <label className="custom-field">
              <span className="chips-label">Writing system</span>
              <select
                className="lang-select"
                disabled={running}
                value={script}
                onChange={(e) => setScript(e.target.value as ScriptChoice)}
              >
                {SCRIPT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="custom-checks">
            <label className="check-toggle">
              <input
                type="checkbox"
                disabled={running}
                checked={normalizeDiacritics}
                onChange={(e) => setNormalizeDiacritics(e.target.checked)}
              />
              <span>Normalize diacritics / accents (marks non-exact words with *)</span>
            </label>
            <label className="check-toggle">
              <input
                type="checkbox"
                disabled={running}
                checked={includeCapitalized}
                onChange={(e) => setIncludeCapitalized(e.target.checked)}
              />
              <span>Include capitalized words (useful for German nouns or proper names)</span>
            </label>
          </div>

          {running && (
            <div className="solver-progress" aria-live="polite">
              <div className="solver-progress__row">
                <span>{progressStage || 'Processing…'}</span>
                <span>{progressPercent}%</span>
              </div>
              <div className="solver-progress__bar">
                <div
                  className="solver-progress__fill"
                  style={{ width: `${Math.max(4, Math.min(100, progressPercent))}%` }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="solver-error" role="alert">
              <strong>Could not solve dictionary:</strong> {errorMsg}
            </div>
          )}

          {zeroDiag && (
            <div className="solver-diag" role="status">
              <h4 className="solver-diag__title">No 5×5 Sator squares found in this input</h4>
              <div className="solver-diag__funnel">
                <div>
                  <strong>{zeroDiag.rawEntriesCount.toLocaleString()}</strong>
                  <span>parsed entries</span>
                </div>
                <span>→</span>
                <div>
                  <strong>{zeroDiag.fiveLetterCount.toLocaleString()}</strong>
                  <span>5-letter forms</span>
                </div>
                <span>→</span>
                <div>
                  <strong>{zeroDiag.reversiblesCount.toLocaleString()}</strong>
                  <span>reversible pairs</span>
                </div>
                <span>→</span>
                <div>
                  <strong>{zeroDiag.palindromesCount.toLocaleString()}</strong>
                  <span>palindromes</span>
                </div>
                <span>→</span>
                <div>
                  <strong>0</strong>
                  <span>squares</span>
                </div>
              </div>
              <p className="solver-diag__meta">
                Format: {zeroDiag.formatsDetected.join(', ') || 'text'} · Script:{' '}
                {zeroDiag.detectedScript}
                {zeroDiag.affixExpanded ? ' · Affix expanded' : ''} · {zeroDiag.elapsedMs} ms
              </p>
              <p className="solver-diag__tips">
                Tips: try including inflected word forms (or pair a Hunspell <code>.dic</code> with
                its <code>.aff</code> file), enable diacritic normalization, or upload a larger
                vocabulary.
              </p>
            </div>
          )}

          <div className="custom-modal__footer">
            {running ? (
              <button type="button" className="action-btn" onClick={stopWorker}>
                Cancel
              </button>
            ) : (
              <button type="button" className="action-btn" onClick={onClose}>
                Close
              </button>
            )}
            <button
              type="button"
              className="action-btn is-primary"
              disabled={!canRun}
              onClick={handleRun}
            >
              {running ? 'Solving…' : 'Solve Sator squares'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
