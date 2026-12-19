'use client';
import { motion, useMotionValue, useSpring } from 'framer-motion';
import clsx from 'clsx';
import { useRef, type ReactNode } from 'react';
import { useReducedMotion } from '@/lib/hooks';

export function Logo({ size = 28, animate = false }: { size?: number; animate?: boolean }) {
  const draw = animate ? { pathLength: 1, className: 'draw-path' } : {};
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="rgb(var(--accent))" /><stop offset="1" stopColor="rgb(var(--accent2))" />
        </linearGradient>
      </defs>
      <path d="M16 2.5 28 9v14L16 29.5 4 23V9L16 2.5Z" stroke="url(#lg)" strokeWidth="1.6" {...draw} />
      <path d="M16 9v14M9.5 12.5 16 16l6.5-3.5M9.5 19.5 16 16l6.5 3.5" stroke="url(#lg)" strokeWidth="1.4" strokeLinecap="round" {...draw} style={animate ? { animationDelay: '0.4s' } : undefined} />
      <circle cx="16" cy="16" r="2.2" fill="rgb(var(--accent))" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <Logo />
      <span className="whitespace-nowrap text-left font-display text-[17px] font-semibold leading-tight tracking-wide">NIDS<span className="block text-[10.5px] font-normal leading-tight tracking-normal text-muted">Network Intrusion Detection System</span></span>
    </span>
  );
}

/** Button that is pulled toward the cursor with a spring. */
export function MagneticButton({ children, onClick, variant = 'primary', className }: { children: ReactNode; onClick?: () => void; variant?: 'primary' | 'ghost'; className?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const reduced = useReducedMotion();
  const x = useMotionValue(0), y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 220, damping: 16, mass: 0.4 }), sy = useSpring(y, { stiffness: 220, damping: 16, mass: 0.4 });
  const move = (e: React.PointerEvent) => {
    if (reduced || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    x.set((e.clientX - (r.left + r.width / 2)) * 0.3);
    y.set((e.clientY - (r.top + r.height / 2)) * 0.4);
  };
  return (
    <motion.button
      ref={ref} onClick={onClick} onPointerMove={move} onPointerLeave={() => { x.set(0); y.set(0); }}
      style={{ x: sx, y: sy }} whileTap={{ scale: 0.97 }}
      className={clsx('gradient-border group relative overflow-hidden rounded-full px-6 py-3.5 text-sm font-medium transition-colors duration-200',
        variant === 'primary' ? 'bg-fg text-bg' : 'bg-bg/40 text-fg backdrop-blur-md hover:bg-bg/60', className)}
    >
      <span className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-accent/25 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full" />
      <span className="relative flex items-center gap-2">{children}</span>
    </motion.button>
  );
}
