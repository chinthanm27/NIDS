'use client';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpDown, CheckCircle2, Download, Search, ShieldCheck, ThumbsDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AnomalyFrequencyChart } from '@/components/charts';
import { AnomalyStatusBadge, EmptyState, PageHeader, Panel, SeverityBadge, SourceBadge } from '@/components/ui/primitives';
import { download, fmtAgo, fmtDateTime, SEVERITY_ORDER, STATUS_LABEL, toCsv } from '@/lib/format';
import { setAnomalyStatus } from '@/lib/realtime';
import { useData, useUi } from '@/lib/store';
import type { AnomalyStatus, Severity } from '@/lib/types';

type Sort = 'time' | 'risk';

export default function Anomalies() {
  const anomalies = useData((s) => s.anomalies);
  const metrics = useData((s) => s.metrics);
  const openAnomaly = useUi((s) => s.openAnomaly);
  const [sev, setSev] = useState<Set<Severity>>(new Set(SEVERITY_ORDER));
  const [status, setStatus] = useState<AnomalyStatus | 'all'>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('time');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const detectorReady = metrics[metrics.length - 1]?.detectorReady;

  const list = useMemo(() => {
    const lq = q.trim().toLowerCase();
    return anomalies.filter((a) => sev.has(a.severity) && (status === 'all' || a.status === status) &&
      (!lq || `${a.id} ${a.kind} ${a.deviceName}`.toLowerCase().includes(lq)))
      .sort((a, b) => (sort === 'risk' ? b.riskScore - a.riskScore : b.ts - a.ts));
  }, [anomalies, sev, status, q, sort]);

  const bulk = (s: AnomalyStatus) => { picked.forEach((id) => setAnomalyStatus(id, s)); setPicked(new Set()); };
  const toggleSev = (s: Severity) => { const n = new Set(sev); if (n.has(s)) n.delete(s); else n.add(s); setSev(n); };
  const counts = Object.fromEntries(SEVERITY_ORDER.map((s) => [s, anomalies.filter((a) => a.severity === s).length]));

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Detection" title="Anomaly detection" description={<span className="inline-flex flex-wrap items-center gap-2">Behavioural deviations scored against each device&apos;s own baseline. <SourceBadge /></span>}>
        <button className="btn-ghost" onClick={() => download('anomalies.csv', toCsv(list.map((a) => ({ id: a.id, time: new Date(a.ts * 1000).toISOString(), severity: a.severity, risk: a.riskScore, kind: a.kind, device: a.deviceName, status: a.status, simulated: a.simulated }))), 'text/csv')}>
          <Download size={15} /> Export
        </button>
      </PageHeader>

      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Panel title="Anomaly frequency"><AnomalyFrequencyChart anomalies={anomalies} height={200} /></Panel>
        <div className="grid grid-cols-2 gap-4">
          {SEVERITY_ORDER.map((s) => (
            <button key={s} onClick={() => setSev(new Set([s]))} className="panel p-4 text-left transition hover:border-line/25">
              <SeverityBadge severity={s} /><div className="num mt-3 text-3xl">{counts[s]}</div><div className="text-xs text-muted">this session</div>
            </button>
          ))}
        </div>
      </div>

      <section className="panel mt-4">
        <div className="flex flex-wrap items-center gap-2 border-b border-line/10 p-3">
          <div className="relative min-w-52 flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <label htmlFor="an-q" className="sr-only">Search anomalies</label>
            <input id="an-q" className="input py-1.5 pl-8" placeholder="ID, pattern, device…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div role="group" aria-label="Severity" className="flex flex-wrap gap-1">
            {SEVERITY_ORDER.map((s) => <button key={s} className="chip" aria-pressed={sev.has(s)} onClick={() => toggleSev(s)}>{s}</button>)}
          </div>
          <label htmlFor="an-status" className="sr-only">Status</label>
          <select id="an-status" className="input w-auto py-1.5" value={status} onChange={(e) => setStatus(e.target.value as AnomalyStatus | 'all')}>
            <option value="all">All statuses</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button className="chip" onClick={() => setSort(sort === 'time' ? 'risk' : 'time')}><ArrowUpDown size={12} /> {sort === 'time' ? 'Newest' : 'Highest risk'}</button>
        </div>
        <AnimatePresence>
          {picked.size > 0 && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-b border-line/10 bg-accent/5">
              <div className="flex items-center gap-2 px-4 py-2 text-sm">
                <span>{picked.size} selected</span>
                <button className="btn-ghost ml-auto py-1" onClick={() => bulk('acknowledged')}><CheckCircle2 size={14} /> Acknowledge</button>
                <button className="btn-ghost py-1" onClick={() => bulk('false_positive')}><ThumbsDown size={14} /> False positive</button>
                <button className="btn-ghost py-1" onClick={() => setPicked(new Set())}>Clear</button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="max-h-[60vh] overflow-auto">
          {list.length === 0 ? (
            <EmptyState icon={ShieldCheck} title={anomalies.length ? 'No anomalies match these filters' : detectorReady === false ? 'Detector is learning the baseline' : 'No anomalies detected yet'}
              body={anomalies.length ? undefined : 'Anomalies appear here as soon as a device deviates from its learned behaviour.'} />
          ) : (
            <table className="table-base">
              <thead><tr>
                <th className="w-8"><input type="checkbox" aria-label="Select all" checked={picked.size === list.length} onChange={(e) => setPicked(e.target.checked ? new Set(list.map((a) => a.id)) : new Set())} /></th>
                <th>Severity</th><th>Pattern</th><th>Device</th><th className="text-right">Risk</th><th>Status</th><th>Detected</th>
              </tr></thead>
              <tbody>
                {list.map((a) => (
                  <tr key={a.id} className="cursor-pointer" onClick={() => openAnomaly(a.id)}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select ${a.id}`} checked={picked.has(a.id)} onChange={() => { const n = new Set(picked); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); setPicked(n); }} />
                    </td>
                    <td><SeverityBadge severity={a.severity} /></td>
                    <td><div>{a.kind}</div><div className="font-mono text-[11px] text-muted">{a.id}</div></td>
                    <td>{a.deviceName}</td>
                    <td className="text-right"><span className="num">{Math.round(a.riskScore)}</span></td>
                    <td><AnomalyStatusBadge status={a.status} /></td>
                    <td className="whitespace-nowrap text-xs text-muted" title={fmtDateTime(a.ts)}>{fmtAgo(a.ts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
