'use client';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { Check, CheckCircle2, ClipboardList, Download, FlaskConical, Network, Search, ThumbsDown, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AnomalyStatusBadge, Counter, SeverityBadge } from '@/components/ui/primitives';
import { download, fmtBytes, fmtDateTime, fmtTime, SEVERITY_HEX } from '@/lib/format';
import { addAnomalyNote, setAnomalyStatus } from '@/lib/realtime';
import { useData, useUi } from '@/lib/store';
import type { Anomaly, Device } from '@/lib/types';

export function RiskGauge({ value, size = 132, color }: { value: number; size?: number; color: string }) {
  const r = 52, C = Math.PI * 2 * r, arc = 0.75;
  return (
    <div className="relative" style={{ width: size, height: size }} role="img" aria-label={`Risk score ${Math.round(value)} out of 100`}>
      <svg viewBox="0 0 120 120" className="h-full w-full rotate-[135deg]">
        <circle cx="60" cy="60" r={r} fill="none" stroke="rgb(var(--line) / .12)" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${C * arc} ${C}`} />
        <motion.circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="8" strokeLinecap="round"
          strokeDasharray={`${C * arc} ${C}`} initial={{ strokeDashoffset: C * arc }} animate={{ strokeDashoffset: C * arc * (1 - value / 100) }}
          transition={{ duration: 1.1, ease: [0.16, 1, 0.3, 1] }} style={{ filter: `drop-shadow(0 0 8px ${color}66)` }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <Counter value={value} className="font-display text-3xl" duration={1.1} />
        <span className="eyebrow mt-0.5 text-[9px]">Risk score</span>
      </div>
    </div>
  );
}

export function buildReport(a: Anomaly, device?: Device) {
  return [
    `# Incident report — ${a.id}`, '',
    `- Severity: ${a.severity}`, `- Risk score: ${Math.round(a.riskScore)}/100`, `- Status: ${a.status}`,
    `- Detected: ${fmtDateTime(a.ts)}`, `- Device: ${a.deviceName} (${device?.ip ?? a.deviceId}, ${device?.os ?? 'unknown OS'})`,
    `- Pattern: ${a.kind}`, `- Detector: ${a.detector}`, `- Data source: ${a.simulated ? 'SIMULATED demo traffic' : 'live ingest'}`, '',
    '## Behaviour', `Expected: ${a.expected}`, `Observed: ${a.observed}`, '', '## Explanation', a.explanation, '',
    '## Contributing features', ...a.features.filter((f) => f.contribution > 0).map((f) => `- ${f.label}: ${f.value} (baseline ${f.baseline}, z=${f.z})`), '',
    '## Related events', ...a.relatedEvents.map((e) => `- ${fmtTime(e.ts)} ${e.protocol} ${e.srcIp} → ${e.dstIp}:${e.port} ${fmtBytes(e.bytes)}`), '',
    '## Recommended investigation steps', ...a.steps.map((s, i) => `${i + 1}. ${s}`), '',
    '## Analyst notes', ...(a.notes.length ? a.notes.map((n) => `- [${fmtDateTime(n.ts)}] ${n.author}: ${n.text}`) : ['- none']),
  ].join('\n');
}

export function AnomalyDetail({ a, compact }: { a: Anomaly; compact?: boolean }) {
  const device = useData((s) => s.devices[a.deviceId]);
  const router = useRouter();
  const { user, openAnomaly } = useUi();
  const [note, setNote] = useState('');
  const [done, setDone] = useState<Record<number, boolean>>({});
  const color = SEVERITY_HEX[a.severity];
  const act = (s: Anomaly['status']) => setAnomalyStatus(a.id, s);
  const stagger = { hidden: {}, show: { transition: { staggerChildren: 0.05, delayChildren: 0.1 } } };
  const item = { hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] } } };

  return (
    <motion.div variants={stagger} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={item} className="flex items-center gap-5">
        <RiskGauge value={a.riskScore} color={color} />
        <dl className="grid flex-1 grid-cols-1 gap-2 text-sm">
          <div><dt className="eyebrow">Affected device</dt><dd className="mt-0.5">{a.deviceName} <span className="font-mono text-xs text-muted">{device?.ip}</span></dd></div>
          <div><dt className="eyebrow">Timestamp</dt><dd className="num mt-0.5 text-[13px]">{fmtDateTime(a.ts)}</dd></div>
          <div><dt className="eyebrow">Status</dt><dd className="mt-1"><AnomalyStatusBadge status={a.status} /></dd></div>
        </dl>
      </motion.div>

      <motion.div variants={item} className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line/10 bg-bg2/50 p-3"><div className="eyebrow mb-1">Expected behaviour</div><div className="text-sm">{a.expected}</div></div>
        <div className="rounded-xl border p-3" style={{ borderColor: `${color}55`, background: `${color}0d` }}><div className="eyebrow mb-1">Observed behaviour</div><div className="text-sm">{a.observed}</div></div>
      </motion.div>

      <motion.section variants={item}>
        <h3 className="eyebrow mb-2">Explanation</h3>
        <p className="text-sm leading-relaxed text-fg/90">{a.explanation}</p>
        <p className="mt-2 text-xs text-muted">Generated from measured features by: {a.detector}</p>
      </motion.section>

      <motion.section variants={item}>
        <h3 className="eyebrow mb-3">Contributing features</h3>
        <ul className="space-y-2.5">
          {a.features.filter((f) => f.contribution > 0).slice(0, 6).map((f, i) => (
            <li key={f.name} className="text-sm">
              <div className="mb-1 flex justify-between gap-2"><span>{f.label}</span><span className="num text-xs text-muted">{f.value.toLocaleString()} vs {f.baseline.toLocaleString()} · {f.z > 0 ? '+' : ''}{f.z.toFixed(1)}σ</span></div>
              <div className="h-1.5 overflow-hidden rounded-full bg-line/10">
                <motion.div className="h-full rounded-full" style={{ background: i === 0 ? color : 'rgb(var(--accent))' }}
                  initial={{ width: 0 }} animate={{ width: `${Math.max(4, f.contribution * 100)}%` }} transition={{ duration: 0.8, delay: 0.2 + i * 0.06, ease: [0.16, 1, 0.3, 1] }} />
              </div>
            </li>
          ))}
        </ul>
      </motion.section>

      <motion.section variants={item}>
        <h3 className="eyebrow mb-2">Related network events ({a.relatedEvents.length})</h3>
        <div className="max-h-56 overflow-auto rounded-xl border border-line/10">
          <table className="table-base text-xs">
            <thead><tr><th>Time</th><th>Proto</th><th>Destination</th><th className="text-right">Bytes</th></tr></thead>
            <tbody>
              {a.relatedEvents.map((e) => (
                <tr key={e.id}><td className="num">{fmtTime(e.ts)}</td><td>{e.protocol}{e.port ? `:${e.port}` : ''}</td>
                  <td className="truncate">{e.dstName}{e.geo && <span className="ml-1 text-muted">· {e.geo.country} (sim)</span>}</td><td className="num text-right">{fmtBytes(e.bytes)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </motion.section>

      <motion.section variants={item}>
        <h3 className="eyebrow mb-2">Recommended investigation steps</h3>
        <ol className="space-y-1.5">
          {a.steps.map((s, i) => (
            <li key={i}>
              <button onClick={() => setDone({ ...done, [i]: !done[i] })} aria-pressed={!!done[i]} className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-line/5">
                <span className={clsx('mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border', done[i] ? 'border-ok bg-ok/20 text-ok' : 'border-line/25')}>{done[i] && <Check size={11} />}</span>
                <span className={clsx(done[i] && 'text-muted line-through')}>{s}</span>
              </button>
            </li>
          ))}
        </ol>
      </motion.section>

      <motion.section variants={item}>
        <h3 className="eyebrow mb-2">Analyst notes</h3>
        <ul className="mb-2 space-y-2">
          {a.notes.map((n) => <li key={n.id} className="rounded-lg border border-line/10 bg-bg2/50 p-2.5 text-sm"><div className="mb-0.5 text-xs text-muted">{n.author} · {fmtDateTime(n.ts)}</div>{n.text}</li>)}
        </ul>
        <form onSubmit={(e) => { e.preventDefault(); if (note.trim()) { addAnomalyNote(a.id, note.trim(), user?.name ?? 'Demo Analyst'); setNote(''); } }} className="flex gap-2">
          <label htmlFor={`note-${a.id}`} className="sr-only">Add note</label>
          <input id={`note-${a.id}`} className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note…" />
          <button className="btn-ghost" disabled={!note.trim()}>Add</button>
        </form>
      </motion.section>

      {!compact && (
        <motion.div variants={item} className="flex flex-wrap gap-2 border-t border-line/10 pt-4">
          <button className="btn-primary" onClick={() => { act('investigating'); openAnomaly(null); router.push(`/incidents?id=${a.id}`); }}><Search size={15} /> Investigate</button>
          <button className="btn-ghost" onClick={() => act('acknowledged')} disabled={a.status === 'acknowledged'}><CheckCircle2 size={15} /> Acknowledge</button>
          <button className="btn-ghost" onClick={() => act('false_positive')} disabled={a.status === 'false_positive'}><ThumbsDown size={15} /> False positive</button>
          <button className="btn-ghost" onClick={() => { openAnomaly(null); router.push(`/explorer?focus=${a.deviceId}`); }}><Network size={15} /> Show in topology</button>
          <button className="btn-ghost" onClick={() => download(`${a.id}-report.md`, buildReport(a, device), 'text/markdown')}><Download size={15} /> Export report</button>
        </motion.div>
      )}
      {compact && (
        <div className="flex flex-wrap gap-2 border-t border-line/10 pt-4">
          <button className="btn-ghost" onClick={() => act('acknowledged')}><CheckCircle2 size={15} /> Acknowledge</button>
          <button className="btn-ghost" onClick={() => act('false_positive')}><ThumbsDown size={15} /> False positive</button>
          <button className="btn-ghost" onClick={() => act('resolved')}><ClipboardList size={15} /> Resolve</button>
          <button className="btn-ghost" onClick={() => download(`${a.id}-report.md`, buildReport(a, device), 'text/markdown')}><Download size={15} /> Export</button>
        </div>
      )}
    </motion.div>
  );
}

export function InvestigationPanel() {
  const { selectedAnomalyId, openAnomaly } = useUi();
  const a = useData((s) => s.anomalies.find((x) => x.id === selectedAnomalyId));
  useEffect(() => {
    if (!selectedAnomalyId) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && openAnomaly(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedAnomalyId, openAnomaly]);
  return (
    <AnimatePresence>
      {a && (
        <>
          <motion.div key="scrim" className="fixed inset-0 z-[70] bg-bg/50 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => openAnomaly(null)} />
          <motion.aside key="panel" role="dialog" aria-modal="true" aria-label={`Anomaly ${a.id}`}
            initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 260, damping: 32 }}
            className="fixed bottom-0 right-0 top-0 z-[71] flex w-full max-w-[560px] flex-col border-l border-line/10 bg-bg2/95 backdrop-blur-2xl">
            <div className="h-0.5 w-full" style={{ background: `linear-gradient(90deg, ${SEVERITY_HEX[a.severity]}, transparent)` }} />
            <header className="flex items-start justify-between gap-3 px-6 pb-4 pt-5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <SeverityBadge severity={a.severity} />
                  <span className="font-mono text-xs text-muted">{a.id}</span>
                  {a.simulated && <span className="inline-flex items-center gap-1 rounded-md border border-warn/40 px-1.5 py-0.5 text-[10px] text-warn"><FlaskConical size={10} /> Simulated</span>}
                </div>
                <h2 className="mt-2 font-display text-xl tracking-tight">{a.kind}</h2>
              </div>
              <button className="rounded-lg p-2 text-muted hover:bg-line/10 hover:text-fg" onClick={() => openAnomaly(null)} aria-label="Close investigation panel"><X size={18} /></button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8"><AnomalyDetail a={a} /></div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
