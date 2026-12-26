import type { OptimizationInput, OptimizationResult } from './optimizer';

let activeWorker: Worker | null = null;
let activeReject: ((reason?: unknown) => void) | null = null;

/**
 * Memory-sensitive Web Worker launcher:
 * - Cancels & terminates any previous in-flight worker immediately.
 * - Spawns a fresh Web Worker ONLY while solving.
 * - Terminates the worker as soon as results arrive so all solver scratch buffers
 *   (Int32Arrays, placement lists, candidate graphs) are reclaimed immediately!
 */
export function runOptimizationAsync(input: OptimizationInput): Promise<OptimizationResult> {
  cancelOptimization();

  return new Promise<OptimizationResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    activeWorker = worker;
    activeReject = reject;

    const cleanup = () => {
      if (activeWorker === worker) {
        activeWorker = null;
        activeReject = null;
      }
      worker.terminate();
    };

    worker.onmessage = (ev: MessageEvent<{ ok: boolean; result?: OptimizationResult; error?: string }>) => {
      cleanup();
      if (ev.data.ok && ev.data.result) {
        resolve(ev.data.result);
      } else {
        reject(new Error(ev.data.error || 'Optimization failed'));
      }
    };

    worker.onmessageerror = () => {
      cleanup();
      reject(new Error('Optimizer worker message deserialization error'));
    };

    worker.onerror = (err) => {
      cleanup();
      reject(new Error(err.message || 'Optimizer worker error'));
    };

    worker.postMessage(input);
  });
}

export function cancelOptimization(): void {
  if (activeWorker) {
    activeWorker.terminate();
    activeWorker = null;
  }
  if (activeReject) {
    activeReject(new DOMException('Cancelled', 'AbortError'));
    activeReject = null;
  }
}
