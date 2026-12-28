export type SatorWord = {
  norm: string;
  raw: string;
  lemma: string;
  exact: boolean;
  def: string;
};

export type SatorSquare = {
  id: string;
  index: number;
  rows: string[];
  exactCount: number;
  lemmaCount: number;
  verified: boolean;
};

export type LanguageSummary = {
  code: string;
  name: string;
  nativeName: string;
  family: string;
  script: string;
  rtl: boolean;
  wiktCode: string;
  source: string;
  vocabCount: number;
  totalSquaresFound: number;
  exactSquaresFound: number;
  storedSquares: number;
  searchCapped: boolean;
  topSquare: string[] | null;
  topWords: string[];
  quickChips: string[];
  isCustom?: boolean;
};

export type CustomSolveDiagnostics = {
  formatsDetected: string[];
  filesProcessed: string[];
  rawEntriesCount: number;
  fiveLetterCount: number;
  reversiblesCount: number;
  palindromesCount: number;
  totalSquaresFound: number;
  exactSquaresFound: number;
  elapsedMs: number;
  detectedScript: string;
  affixExpanded: boolean;
  searchCapped: boolean;
};

export type AtlasIndex = {
  meta: {
    generatedAt: string;
    languagesAnalyzed: number;
    languagesWithSquares: number;
    totalSquaresGlobal: number;
    totalExactSquaresGlobal: number;
    totalVocabGlobal: number;
    scriptsCovered: string[];
  };
  languages: LanguageSummary[];
};

export type LanguageDataset = {
  meta: Omit<LanguageSummary, 'topSquare' | 'topWords' | 'quickChips'>;
  words: Record<string, SatorWord>;
  squares: SatorSquare[];
};

export type FilterMode = 'all' | 'exact';
export type ViewMode = 'grid' | 'monument';
export type ReadingAxis = 'all' | 'lr' | 'tb' | 'rl' | 'bt' | 'cross';
