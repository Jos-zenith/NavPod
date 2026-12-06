'use client';

import { useEffect, useRef } from 'react';

/**
 * Runs `callback` immediately (next tick) and then every `intervalMs`. Changing `key` restarts the
 * schedule (e.g. when the selected device changes). The latest callback is always used.
 */
export function usePolling(callback: () => void | Promise<void>, intervalMs: number, key: unknown = null, enabled = true) {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  });
  useEffect(() => {
    if (!enabled) return;
    const run = () => void saved.current();
    const first = setTimeout(run, 0);
    const id = setInterval(run, intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [intervalMs, key, enabled]);
}
