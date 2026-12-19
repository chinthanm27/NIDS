'use client';
import { MotionConfig } from 'framer-motion';
import { useEffect } from 'react';
import { useReducedMotion, useMediaQuery } from '@/lib/hooks';
import { useSettings, useUi } from '@/lib/store';

/** Applies theme/accent/motion settings to <html> and restores the session user. */
export function Providers({ children }: { children: React.ReactNode }) {
  const { theme, accent } = useSettings();
  const systemLight = useMediaQuery('(prefers-color-scheme: light)');
  const reduced = useReducedMotion();

  useEffect(() => {
    useSettings.persist.rehydrate();
    try {
      const u = sessionStorage.getItem('ns-user');
      if (u) useUi.getState().set({ user: JSON.parse(u) });
    } catch { /* storage blocked */ }
  }, []);

  useEffect(() => {
    const el = document.documentElement;
    el.dataset.theme = theme === 'system' ? (systemLight ? 'light' : 'dark') : theme;
    el.dataset.accent = accent;
    el.dataset.reducedMotion = String(reduced);
  }, [theme, accent, systemLight, reduced]);

  return <MotionConfig reducedMotion={reduced ? 'always' : 'never'}>{children}</MotionConfig>;
}
