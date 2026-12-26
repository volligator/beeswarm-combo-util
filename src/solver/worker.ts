import { optimizeHive, type OptimizationInput, type OptimizationResult } from './optimizer';

self.onmessage = (ev: MessageEvent<OptimizationInput>) => {
  try {
    const result: OptimizationResult = optimizeHive(ev.data);
    self.postMessage({ ok: true, result });
  } catch (err) {
    self.postMessage({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
