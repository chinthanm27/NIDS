'use client';
import { useEffect, useState } from 'react';
import { useSettings } from './store';

export function useMediaQuery(q: string) {
  const [m, setM] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(q);
    setM(mq.matches);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

export function useReducedMotion() {
  const pref = useSettings((s) => s.reducedMotion);
  const sys = useMediaQuery('(prefers-reduced-motion: reduce)');
  return pref === 'on' || (pref === 'system' && sys);
}

let webglCache: boolean | null = null;
export function hasWebGL() {
  if (webglCache !== null) return webglCache;
  try {
    const c = document.createElement('canvas');
    webglCache = !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    webglCache = false;
  }
  return webglCache;
}

export type Tier = 'none' | 'low' | 'high';
/** Graphics tier: 'none' => use 2D fallbacks, 'low' => no post-processing, fewer particles. */
export function useGraphicsTier(): Tier {
  const { quality, lowPerformance } = useSettings();
  const [tier, setTier] = useState<Tier>('low');
  useEffect(() => {
    if (!hasWebGL()) return setTier('none');
    if (lowPerformance || quality === 'low') return setTier('low');
    if (quality === 'high') return setTier('high');
    const cores = navigator.hardwareConcurrency ?? 4;
    const mobile = window.matchMedia('(max-width: 768px)').matches;
    setTier(cores >= 6 && !mobile ? 'high' : 'low');
  }, [quality, lowPerformance]);
  return tier;
}

/** Current time, or 0 until mounted (avoids server/client hydration mismatch). */
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
