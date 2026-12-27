const STEP_MS = 500;

export function countdown(ms: number, done: () => void): () => void {
  let left = ms;
  let timer = 0;
  const wait = () => {
    const part = Math.max(0, Math.min(STEP_MS, left));
    timer = window.setTimeout(() => {
      left -= part;
      if (left > 0) wait();
      else done();
    }, part);
  };
  wait();
  return () => window.clearTimeout(timer);
}
