import React from 'react';
import type { ReadingAxis } from '../types';

type SatorMatrixProps = {
  rows: readonly string[];
  size?: 'mini' | 'card' | 'monument' | 'hero';
  rtl?: boolean;
  showGrid?: boolean;
  showCross?: boolean;
  highlightedIndices?: number[];
  hoveredIndex?: number | null;
  activeDirection?: ReadingAxis;
  onRowHover?: (index: number | null) => void;
};

export const SatorMatrix: React.FC<SatorMatrixProps> = ({
  rows,
  size = 'card',
  rtl = false,
  showGrid = true,
  showCross = true,
  highlightedIndices = [],
  hoveredIndex = null,
  activeDirection = 'all',
  onRowHover,
}) => {
  const highlightedSet = new Set(highlightedIndices);

  const isCellActiveByDirection = (r: number, c: number): boolean => {
    if (activeDirection === 'cross') return r === 2 || c === 2;
    if (activeDirection === 'lr') return r === 0 || r === 2 || r === 4;
    if (activeDirection === 'tb') return c === 0 || c === 2 || c === 4;
    if (activeDirection === 'rl') return r === 4 || r === 2;
    if (activeDirection === 'bt') return c === 4 || c === 2;
    return false;
  };

  return (
    <div
      className={`sator-matrix sator-matrix--${size} ${showGrid ? 'sator-matrix--grid' : ''} ${
        rtl ? 'sator-matrix--rtl' : ''
      }`}
      dir={rtl ? 'rtl' : 'ltr'}
      role="grid"
      aria-label={`Sator square ${rows.join(' ')}`}
      onMouseLeave={() => onRowHover?.(null)}
    >
      {rows.map((row, r) =>
        Array.from(row).map((letter, c) => {
          const isCross = showCross && (r === 2 || c === 2);
          const isCenter = showCross && r === 2 && c === 2;
          const isSearchMatch = highlightedSet.has(r) || highlightedSet.has(c);
          const isHovered = hoveredIndex !== null && (hoveredIndex === r || hoveredIndex === c);
          const isDirActive = activeDirection !== 'all' && isCellActiveByDirection(r, c);

          const classes = [
            'sator-cell',
            isCross ? 'is-cross' : '',
            isCenter ? 'is-center' : '',
            isSearchMatch ? 'is-match' : '',
            isHovered ? 'is-hovered' : '',
            isDirActive ? 'is-axis' : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <div
              key={`${r}-${c}`}
              role="gridcell"
              className={classes}
              onMouseEnter={() => onRowHover?.(r)}
            >
              <span>{letter}</span>
            </div>
          );
        }),
      )}
    </div>
  );
};
