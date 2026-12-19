'use client';
import clsx from 'clsx';
import { Columns2, FlaskConical, ShieldCheck, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { AnomalyDetail } from '@/components/investigation/InvestigationPanel';
import { AnomalyStatusBadge, EmptyState, PageHeader, SeverityBadge, Skeleton } from '@/components/ui/primitives';
import { fmtAgo, fmtBytes, SEVERITY_HEX } from '@/lib/format';
import { useData } from '@/lib/store';
import type { Anomaly } from '@/lib/types';

/** Live event correlation: device ↔ destinations from the anomaly's related flows. */
function CorrelationGraph({ a, other }: { a: Anomaly; other?: Anomaly }) {
  const nodes = useMemo(() => {
    const dst = new Map<string, { label: string; bytes: number; n: number; shared: boolean }>();
    const otherDst = new Set(other?.relatedEvents.map((e) => e.dstIp) ?? []);
    for (const e of a.relatedEvents) {
      const d = dst.get(e.dstIp) ?? { label: e.dstName, bytes: 0, n: 0, shared: otherDst.has(e.dstIp) };
      d.bytes += e.bytes; d.n++; dst.set(e.dstIp, d);
    }
    return [...dst.entries()].slice(0, 12);
  }, [a, other]);
  const W = 520, H = 220, cx = 90, cy = H / 2;
  const color = SEVERITY_HEX[a.severity];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Correlation of ${a.deviceName} with ${nodes.length} destinations`}>
      {nodes.map(([ip, d], i) => {
        const y = 20 + (i * (H - 40)) / Math.max(1, nodes.length - 1 || 1);
        const x = W - 250;
        return (
          <g key={ip}>
            <path d={`M${cx},${cy} C${cx + 160},${cy} ${x - 160},${y} ${x},${y}`} fill="none" stroke={d.shared ? 'rgb(var(--accent2))' : color}
              strokeOpacity={0.55} strokeWidth={1 + Math.min(4, Math.log10(d.bytes + 1) - 2)} strokeDasharray="6 6">
              <animate attributeName="stroke-dashoffset" from="24" to="0" dur="1s" repeatCount="indefinite" />
            </path>
            <circle cx={x} cy={y} r={4} fill={d.shared ? 'rgb(var(--accent2))' : 'rgb(var(--muted))'} />
            <text x={x + 10} y={y + 4} fontSize={10} fill="rgb(var(--fg))" fontFamily="var(--font-mono)">{d.label.slice(0, 20)} · {d.n}× · {fmtBytes(d.bytes)}</text>
          </g>
        );
      })}
      <circle cx={cx} cy={cy} r={14} fill={color} fillOpacity={0.2} stroke={color} />
      <text x={cx} y={cy + 32} textAnchor="middle" fontSize={11} fill="rgb(var(--fg))">{a.deviceName}</text>
    </svg>
  );
}

function Pane({ a, other, onClose }: { a: Anomaly; other?: Anomaly; onClose?: () => void }) {
  return (
    <section className="panel min-w-0 p-5" aria-label={`Incident ${a.id}`}>
      <header className="mb-4 flex items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2"><SeverityBadge severity={a.severity} /><span className="font-mono text-xs text-muted">{a.id}</span>
            {a.simulated && <span className="inline-flex items-center gap-1 text-[10px] text-warn"><FlaskConical size={10} /> Simulated</span>}</div>
          <h2 className="mt-1.5 font-display text-xl">{a.kind}</h2>
        </div>
        {onClose && <button className="rounded-lg p-1.5 text-muted hover:bg-line/10" onClick={onClose} aria-label="Close comparison"><X size={16} /></button>}
      </header>
      <h3 className="eyebrow mb-2">Event correlation{other && ' · purple = destination shared with the compared incident'}</h3>
      <div className="mb-6 rounded-xl border border-line/10 bg-bg2/40 p-2"><CorrelationGraph a={a} other={other} /></div>
      <AnomalyDetail a={a} compact />
    </section>
  );
}

function IncidentsInner() {
  const params = useSearchParams();
  const anomalies = useData((s) => s.anomalies);
  const [filter, setFilter] = useState<'active' | 'all'>('active');
  const [primary, setPrimary] = useState<string | null>(null);
  const [compare, setCompare] = useState<string | null>(null);
  const [pickCompare, setPickCompare] = useState(false);

  useEffect(() => { const id = params.get('id'); if (id) setPrimary(id); }, [params]);
  const list = anomalies.filter((a) => filter === 'all' || a.status === 'open' || a.status === 'investigating');
  useEffect(() => { if (!primary && list[0]) setPrimary(list[0].id); }, [primary, list]);
  const A = anomalies.find((a) => a.id === primary);
  const B = anomalies.find((a) => a.id === compare);

  const choose = (id: string) => {
    if (pickCompare && id !== primary) { setCompare(id); setPickCompare(false); } else setPrimary(id);
  };

  return (
    <div className="mx-auto max-w-[1800px]">
      <PageHeader eyebrow="Investigation" title="Incident investigation" description="Work an incident end-to-end, or compare two side by side to spot shared infrastructure.">
        <button className={pickCompare ? 'btn-primary' : 'btn-ghost'} onClick={() => setPickCompare(!pickCompare)} disabled={!A}>
          <Columns2 size={15} /> {pickCompare ? 'Pick an incident to compare…' : B ? 'Change comparison' : 'Split-screen compare'}
        </button>
      </PageHeader>
      <div className={clsx('grid gap-4', B ? 'xl:grid-cols-[280px_1fr_1fr]' : 'xl:grid-cols-[320px_1fr]')}>
        <aside className="panel flex max-h-[80vh] flex-col" aria-label="Incident queue">
          <div className="flex gap-1 border-b border-line/10 p-2">
            <button className="chip" aria-pressed={filter === 'active'} onClick={() => setFilter('active')}>Active</button>
            <button className="chip" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto p-2">
            {list.length === 0 && <EmptyState icon={ShieldCheck} title="Queue is clear" />}
            {list.map((a) => (
              <li key={a.id}>
                <button onClick={() => choose(a.id)} aria-current={a.id === primary}
                  className={clsx('mb-1 w-full rounded-xl border px-3 py-2.5 text-left transition', a.id === primary ? 'border-accent/40 bg-accent/[0.07]' : a.id === compare ? 'border-accent2/40 bg-accent2/[0.07]' : 'border-transparent hover:bg-line/5')}>
                  <div className="flex items-center justify-between gap-2"><SeverityBadge severity={a.severity} /><span className="font-mono text-[10px] text-muted">{fmtAgo(a.ts)}</span></div>
                  <div className="mt-1.5 truncate text-sm">{a.kind}</div>
                  <div className="mt-0.5 flex items-center justify-between text-xs text-muted"><span className="truncate">{a.deviceName}</span><AnomalyStatusBadge status={a.status} /></div>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        {A ? <Pane a={A} other={B} /> : <div className="panel"><EmptyState title="Select an incident" body="Choose an incident from the queue to start investigating." /></div>}
        {B && A && <Pane a={B} other={A} onClose={() => setCompare(null)} />}
      </div>
    </div>
  );
}

export default function Incidents() {
  return <Suspense fallback={<Skeleton className="h-[70vh]" />}><IncidentsInner /></Suspense>;
}
