import React, { useState } from 'react';
import { SatorMatrix } from './SatorMatrix';

const ROTAS_ORIGINAL = ['ROTAS', 'OPERA', 'TENET', 'AREPO', 'SATOR'];
const SATOR_ORIGINAL = ['SATOR', 'AREPO', 'TENET', 'OPERA', 'ROTAS'];

type OriginalSatorRefProps = {
  open: boolean;
  onClose: () => void;
};

export const OriginalSatorRef: React.FC<OriginalSatorRefProps> = ({ open, onClose }) => {
  const [variant, setVariant] = useState<'rotas' | 'sator'>('rotas');
  if (!open) return null;

  const rows = variant === 'rotas' ? ROTAS_ORIGINAL : SATOR_ORIGINAL;

  return (
    <section className="ref-panel" aria-label="Archaeological reference Sator square from Pompeii">
      <div className="ref-panel__inner">
        <div className="ref-panel__matrix-wrap">
          <SatorMatrix rows={rows} size="hero" showGrid showCross />
          <div className="ref-panel__toggle" role="group" aria-label="Historical variant">
            <button
              type="button"
              className={`pill-btn ${variant === 'rotas' ? 'is-active' : ''}`}
              onClick={() => setVariant('rotas')}
            >
              ROTAS (Pompeii)
            </button>
            <button
              type="button"
              className={`pill-btn ${variant === 'sator' ? 'is-active' : ''}`}
              onClick={() => setVariant('sator')}
            >
              SATOR (Later)
            </button>
          </div>
        </div>

        <div className="ref-panel__copy">
          <div className="ref-panel__eyebrow">ARCHAEOLOGICAL MODEL · POMPEII, 79 AD</div>
          <h2>The 4-way palindromic square</h2>
          <p>
            A true <strong>Sator square</strong> reads the same five distinct 5-letter words
            left-to-right, top-to-bottom, right-to-left, and bottom-to-top, with a central
            palindrome forming an intersecting cross anchored at the center letter.
          </p>
          <p className="ref-panel__sub">
            AlphaSator applies this exact mathematical constraint across open Hunspell lexicons
            worldwide—spanning Latin, Cyrillic, Greek, Hebrew, Persian, Armenian, Georgian, and
            beyond.
          </p>
          <button type="button" className="text-btn" onClick={onClose}>
            Hide reference
          </button>
        </div>
      </div>
    </section>
  );
};
