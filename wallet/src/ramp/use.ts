import { useCallback, useEffect, useState } from 'react';
import { loadRamp, type RampInfo } from './market';

export function useRamp(wanted = true): { info: RampInfo | null; failed: boolean; retry: () => void } {
  const [info, setInfo] = useState<RampInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    setFailed(false);
    loadRamp().then(
      (r) => alive && setInfo(r),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [tries, wanted]);
  const retry = useCallback(() => setTries((n) => n + 1), []);
  return { info, failed, retry };
}
