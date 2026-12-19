'use client';
import { AnimatePresence, motion } from 'framer-motion';
import { Check } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Logo } from '@/components/brand';
import { hasWebGL, useGraphicsTier, useReducedMotion } from '@/lib/hooks';
import { useData, useUi } from '@/lib/store';

const IntroGlobe = dynamic(() => import('@/three/OrbGlobe').then((m) => m.IntroGlobe), { ssr: false });
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
const SEEN = 'ns-booted';
const markSeen = () => { try { sessionStorage.setItem(SEEN, '1'); } catch { /* storage blocked */ } };

type Mode = 'hidden' | 'globe' | 'simple';

/**
 * Entrance shown once per session (and after every sign-in): particles assemble into the globe while
 * the real initialisation steps run behind it, then the camera dives through into the console.
 * Any click or key skips it. With reduced motion or no WebGL it is a plain progress screen that
 * closes the moment loading finishes.
 */
export function BootSequence() {
  const boot = useData((s) => s.boot);
  const ready = useData((s) => s.ready);
  const name = useUi((s) => s.user?.name);
  const tier = useGraphicsTier();
  const reduced = useReducedMotion();
  const [mode, setMode] = useState<Mode>('hidden');
  const [diving, setDiving] = useState(false);

  useIsoLayoutEffect(() => {
    let seen = false;
    try { seen = sessionStorage.getItem(SEEN) === '1'; } catch { /* storage blocked */ }
    const first: Mode = seen ? 'hidden' : hasWebGL() ? 'globe' : 'simple';
    setMode(first);
    useUi.setState({ introActive: first === 'globe' });
    return () => useUi.setState({ introActive: true }); // signed out: ready for the next entrance
  }, []);
  // settings load after mount, so honour reduced motion / 2D as soon as they are known
  useEffect(() => { if (mode === 'globe' && (reduced || tier === 'none')) { setMode('simple'); useUi.setState({ introActive: false }); } }, [mode, reduced, tier]);

  const close = useCallback(() => { markSeen(); setMode('hidden'); useUi.setState({ introActive: false }); }, []);
  const dive = useCallback(() => setDiving(true), []);

  useEffect(() => {
    if (!ready || mode === 'hidden') return;
    // simple: just let the last check mark render. globe: the scene closes itself; this covers a stalled GPU
    const t = setTimeout(close, mode === 'simple' ? 350 : 8000);
    return () => clearTimeout(t);
  }, [ready, mode, close]);

  useEffect(() => {
    if (mode === 'hidden') return;
    const onKey = (e: KeyboardEvent) => { if (['Escape', 'Enter', ' '].includes(e.key)) { e.preventDefault(); close(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, close]);

  const done = boot.filter((b) => b.done).length;
  const pct = Math.round((done / boot.length) * 100);
  const current = boot.find((b) => !b.done)?.label ?? 'Ready';
  const lines = name ? ['Welcome,', name.split(' ')[0]] : ['NIDS'];
  const title = lines.join(' ');

  return (
    <AnimatePresence>
      {mode === 'globe' && (
        <motion.div key="globe" data-intro className="fixed inset-0 z-[100] cursor-pointer overflow-hidden bg-[#05070B] text-white" onClick={close}
          initial={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.45, ease: 'easeOut' }}>
          <div className="absolute inset-0"><IntroGlobe tier={tier === 'high' ? 'high' : 'low'} ready={ready} onDive={dive} onDone={close} /></div>
          <motion.div className="pointer-events-none absolute inset-0" animate={{ opacity: diving ? 0 : 1 }} transition={{ duration: 0.35 }}
            style={{ background: 'radial-gradient(ellipse at center, transparent 45%, rgba(5,7,11,.85) 100%)' }} />
          <motion.div className="absolute inset-0 grid place-items-center" animate={{ opacity: diving ? 0 : 1, scale: diving ? 1.15 : 1 }} transition={{ duration: 0.3 }}>
            <div className="relative flex flex-col items-center text-center">
              {/* dims the dots behind the words so they stay readable */}
              <div aria-hidden className="absolute left-1/2 top-1/2 h-[46vmin] w-[62vmin] -translate-x-1/2 -translate-y-1/2" style={{ background: 'radial-gradient(closest-side, rgba(5,7,11,.92) 35%, transparent)' }} />
              <h2 aria-label={title} className="relative font-display font-medium leading-[1.1] tracking-tight">
                {lines.map((line, n) => (
                  <span key={n} aria-hidden className="block whitespace-nowrap" style={{ fontSize: `min(3.75rem, ${(50 / (line.length * 0.6)).toFixed(2)}vmin)` }}>
                    {line.split('').map((c, i) => (
                      <motion.span key={i} className="inline-block whitespace-pre" initial={{ opacity: 0, y: 28 }} animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.7 + (n * 8 + i) * 0.035, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}>{c}</motion.span>
                    ))}
                  </span>
                ))}
              </h2>
              <div className="relative mt-5 h-px w-40 overflow-hidden bg-white/15">
                <motion.div className="h-full origin-left bg-gradient-to-r from-[#00E5FF] to-[#7C5CFC]" initial={{ scaleX: 0 }} animate={{ scaleX: pct / 100 }} transition={{ duration: 0.5, ease: 'easeOut' }} />
              </div>
              <div role="status" aria-live="polite" className="num relative mt-3 text-xs text-white/70">{current} · {pct}%</div>
            </div>
          </motion.div>
          <button onClick={close} className="absolute bottom-[4vh] left-1/2 -translate-x-1/2 rounded px-2 py-1 text-xs text-white/60 underline-offset-4 hover:text-white hover:underline">Skip intro</button>
        </motion.div>
      )}
      {mode === 'simple' && (
        <motion.div key="simple" className="fixed inset-0 z-[100] grid place-items-center bg-bg" exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <div className="flex flex-col items-center">
            <Logo size={46} />
            <div className="mt-6 font-display text-lg tracking-tight">{title}</div>
            <div role="status" aria-live="polite" className="num mt-1 text-sm text-muted">{pct}%</div>
            <ul className="mt-6 w-64 space-y-1.5 text-sm">
              {boot.map((b) => (
                <li key={b.id} className={b.done ? 'flex items-center gap-2 text-fg' : 'flex items-center gap-2 text-muted'}>
                  <span className="grid h-4 w-4 place-items-center rounded-full border border-line/20">{b.done && <Check size={10} className="text-ok" />}</span>{b.label}
                </li>
              ))}
            </ul>
            <button onClick={close} className="mt-8 text-xs text-muted underline-offset-4 hover:text-fg hover:underline">Skip intro</button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
