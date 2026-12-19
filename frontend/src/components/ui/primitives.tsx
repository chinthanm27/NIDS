'use client';
import { animate, AnimatePresence, motion, useInView } from 'framer-motion';
import clsx from 'clsx';
import {
  AlertOctagon, AlertTriangle, CircleDot, Info, ShieldAlert, X, WifiOff, Inbox, FlaskConical, Radio,
} from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DEVICE_STATUS_LABEL, SEVERITY_LABEL, STATUS_LABEL } from '@/lib/format';
import type { AnomalyStatus, DeviceStatus, Severity } from '@/lib/types';
import { useData } from '@/lib/store';

/* ------------------------------------------------------------ severity */
const SEV_STYLE: Record<Severity, { cls: string; Icon: typeof AlertOctagon }> = {
  critical: { cls: 'text-crit bg-crit/10 border-crit/35', Icon: AlertOctagon },
  high: { cls: 'text-[#FF7A45] bg-[#FF7A45]/10 border-[#FF7A45]/35', Icon: ShieldAlert },
  medium: { cls: 'text-warn bg-warn/10 border-warn/35', Icon: AlertTriangle },
  low: { cls: 'text-accent2 bg-accent2/10 border-accent2/35', Icon: Info },
};

/** Severity is always icon + text, never colour alone. */
export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  const { cls, Icon } = SEV_STYLE[severity];
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium', cls, className)}>
      <Icon size={12} aria-hidden /> {SEVERITY_LABEL[severity]}
    </span>
  );
}

const DEV_STATUS: Record<DeviceStatus, { cls: string; shape: string }> = {
  normal: { cls: 'bg-ok', shape: 'rounded-full' },
  active: { cls: 'bg-accent', shape: 'rounded-full' },
  suspicious: { cls: 'bg-warn', shape: 'rotate-45 rounded-[2px]' },
  critical: { cls: 'bg-crit', shape: 'rounded-[2px]' },
  offline: { cls: 'bg-muted/50', shape: 'rounded-full ring-1 ring-muted' },
};

export function DeviceStatusBadge({ status, compact }: { status: DeviceStatus; compact?: boolean }) {
  const s = DEV_STATUS[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span className={clsx('h-2 w-2', s.cls, s.shape)} aria-hidden />
      {!compact && <span className="text-fg/90">{DEVICE_STATUS_LABEL[status]}</span>}
      {compact && <span className="sr-only">{DEVICE_STATUS_LABEL[status]}</span>}
    </span>
  );
}

export function AnomalyStatusBadge({ status }: { status: AnomalyStatus }) {
  const cls = {
    open: 'border-crit/30 text-crit', investigating: 'border-accent/40 text-accent', acknowledged: 'border-line/25 text-muted',
    false_positive: 'border-line/25 text-muted line-through decoration-1', resolved: 'border-ok/35 text-ok',
  }[status];
  return <span className={clsx('rounded-md border px-1.5 py-0.5 text-[11px]', cls)}>{STATUS_LABEL[status]}</span>;
}

/** Always-visible label distinguishing simulated from live data. */
export function SourceBadge({ className }: { className?: string }) {
  const source = useData((s) => s.source);
  const backendMode = useData((s) => s.backendMode);
  const connection = useData((s) => s.connection);
  const last = useData((s) => s.metrics[s.metrics.length - 1]);
  if (!source) return null;
  const simulated = source === 'local' || backendMode === 'demo';
  const noCollector = !simulated && (!last?.lastIngest || last.ts - last.lastIngest > 10);
  const live = noCollector ? 'Live · not monitoring' : last?.detectorReady ? 'Live' : `Live · learning ${Math.round((last?.learning ?? 0) * 100)}%`;
  return (
    <span
      className={clsx('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider',
        simulated || noCollector ? 'border-warn/40 text-warn' : 'border-ok/40 text-ok', className)}
      title={simulated ? 'All data shown is synthetic demo traffic' : noCollector ? 'No network data is arriving. Press Run to start monitoring'
        : last?.detectorReady ? 'Real traffic from the passive collector' : 'Real traffic. Learning normal behaviour; alerts start when this reaches 100%'}
    >
      {simulated ? <FlaskConical size={11} aria-hidden /> : <Radio size={11} aria-hidden />}
      {simulated ? (source === 'local' ? 'Simulated · browser' : 'Simulated · API') : live}
      {connection === 'reconnecting' && ' · reconnecting'}
    </span>
  );
}

/* ------------------------------------------------------------ counter */
export function Counter({ value, format = (v) => Math.round(v).toLocaleString(), className, duration = 0.6 }:
  { value: number; format?: (v: number) => string; className?: string; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(0);
  const inView = useInView(ref, { once: true });
  useEffect(() => {
    if (!inView || !ref.current) return;
    const ctrl = animate(prev.current, value, {
      duration, ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => { if (ref.current) ref.current.textContent = format(v); },
    });
    prev.current = value;
    return () => ctrl.stop();
  }, [value, inView, duration, format]);
  return <span ref={ref} className={clsx('num', className)}>{format(prev.current)}</span>;
}

/* ------------------------------------------------------------ sparkline */
export function Sparkline({ values, color = 'rgb(var(--accent))', height = 36, className, fill = true }:
  { values: number[]; color?: string; height?: number; className?: string; fill?: boolean }) {
  const id = useId();
  const w = 120;
  if (values.length < 2) return <div style={{ height }} className={className} />;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, height - 3 - ((v - min) / span) * (height - 6)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className={clsx('w-full', className)} style={{ height }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.28" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <path d={`${d} L${w},${height} L0,${height} Z`} fill={`url(#${id})`} />}
      <path d={d} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" pathLength={1} className="draw-path" />
    </svg>
  );
}

/* ------------------------------------------------------------ states */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div className={clsx('relative overflow-hidden rounded-lg bg-line/10', className)} aria-hidden>
      <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-line/10 to-transparent" />
    </div>
  );
}

export function EmptyState({ title, body, icon: Icon = Inbox, action }: { title: string; body?: ReactNode; icon?: typeof Inbox; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <div className="grid h-11 w-11 place-items-center rounded-2xl border border-line/15 bg-bg2 text-muted"><Icon size={20} aria-hidden /></div>
      <div className="font-display text-base">{title}</div>
      {body && <div className="max-w-md text-sm text-muted">{body}</div>}
      {action}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', body, onRetry }: { title?: string; body?: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <div className="grid h-11 w-11 place-items-center rounded-2xl border border-crit/30 bg-crit/10 text-crit"><WifiOff size={20} aria-hidden /></div>
      <div className="font-display">{title}</div>
      {body && <div className="max-w-md text-sm text-muted">{body}</div>}
      {onRetry && <button className="btn-ghost" onClick={onRetry}>Retry</button>}
    </div>
  );
}

/* ------------------------------------------------------------ overlays */
export function Modal({ open, onClose, title, children, wide, full }:
  { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean; full?: boolean }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-bg/70 backdrop-blur-sm" onClick={onClose} />
          <motion.div
            role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}
            className={clsx('glass relative flex max-h-full w-full flex-col rounded-2xl', full ? 'h-full max-w-[1600px]' : wide ? 'max-w-4xl' : 'max-w-lg')}
            initial={{ y: 16, scale: 0.98, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: 8, opacity: 0 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="flex items-center justify-between border-b border-line/10 px-5 py-3">
              <div className="font-display text-base">{title}</div>
              <button className="rounded-lg p-1.5 text-muted hover:bg-line/10 hover:text-fg" onClick={onClose} aria-label="Close"><X size={16} /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-5">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function Tooltip({ label, children, side = 'top' }: { label: ReactNode; children: ReactNode; side?: 'top' | 'bottom' }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
      {children}
      <AnimatePresence>
        {open && (
          <motion.span role="tooltip" initial={{ opacity: 0, y: side === 'top' ? 4 : -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
            className={clsx('glass pointer-events-none absolute left-1/2 z-50 w-max max-w-64 -translate-x-1/2 rounded-lg px-2.5 py-1.5 text-xs text-fg', side === 'top' ? 'bottom-full mb-2' : 'top-full mt-2')}>
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-md border border-line/20 bg-bg2 px-1.5 py-0.5 font-mono text-[10px] text-muted">{children}</kbd>;
}

export function Segmented<T extends string>({ value, options, onChange, label }:
  { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  const id = useId();
  return (
    <div role="radiogroup" aria-label={label} className="relative inline-flex rounded-xl border border-line/15 bg-bg2/60 p-0.5">
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={clsx('relative z-[1] rounded-[10px] px-2.5 py-1 text-xs transition', value === o.value ? 'text-fg' : 'text-muted hover:text-fg')}>
          {value === o.value && <motion.span layoutId={`seg-${id}`} className="absolute inset-0 -z-[1] rounded-[10px] bg-line/15" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function PageHeader({ eyebrow, title, children, description }: { eyebrow: string; title: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div>
        <div className="eyebrow mb-2 flex items-center gap-2"><CircleDot size={10} className="text-accent" aria-hidden />{eyebrow}</div>
        <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="font-display text-3xl font-medium tracking-tight md:text-4xl">{title}</motion.h1>
        {description && <p className="mt-2 max-w-2xl text-sm text-muted">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Panel({ title, actions, children, className, bodyClass }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={clsx('panel flex min-w-0 flex-col', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 px-4 pb-1 pt-3.5">
          <h2 className="font-display text-sm font-medium tracking-tight">{title}</h2>
          <div className="flex items-center gap-1">{actions}</div>
        </header>
      )}
      <div className={clsx('min-h-0 flex-1', bodyClass ?? 'p-4 pt-2')}>{children}</div>
    </section>
  );
}

export function IconButton({ label, onClick, children, active, className }: { label: string; onClick?: () => void; children: ReactNode; active?: boolean; className?: string }) {
  return (
    <Tooltip label={label}>
      <button aria-label={label} aria-pressed={active} onClick={onClick}
        className={clsx('grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-line/10 hover:text-fg', active && 'bg-accent/10 text-accent', className)}>
        {children}
      </button>
    </Tooltip>
  );
}
