import type { CustomParseOptions } from '../utils/dictionaryParser';
import { type CustomSolveResult, solveCustomDictionary } from '../utils/satorSolver';

export type SolverWorkerRequest = {
  id: number;
  files: Array<{ name: string; buffer: ArrayBuffer }>;
  pastedText?: string;
  options: CustomParseOptions;
};

export type SolverWorkerResponse =
  | {
      type: 'progress';
      id: number;
      stage: string;
      percent: number;
      detail?: string;
    }
  | {
      type: 'done';
      id: number;
      result: CustomSolveResult;
    }
  | {
      type: 'error';
      id: number;
      message: string;
    };

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<SolverWorkerRequest>) => void) | null;
  postMessage: (message: SolverWorkerResponse) => void;
};

ctx.onmessage = (event: MessageEvent<SolverWorkerRequest>) => {
  const { id, files, pastedText, options } = event.data;
  try {
    const inputs = files.map((f) => ({ name: f.name, buffer: new Uint8Array(f.buffer) }));
    const result = solveCustomDictionary(inputs, pastedText, options, (stage, percent, detail) => {
      const msg: SolverWorkerResponse = { type: 'progress', id, stage, percent, detail };
      ctx.postMessage(msg);
    });
    const done: SolverWorkerResponse = { type: 'done', id, result };
    ctx.postMessage(done);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const fail: SolverWorkerResponse = { type: 'error', id, message };
    ctx.postMessage(fail);
  }
};
