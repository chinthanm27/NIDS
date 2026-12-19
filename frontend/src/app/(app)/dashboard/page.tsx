'use client';
import { motion } from 'framer-motion';
import { ArrowRight, Check, LayoutGrid, RotateCcw, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ActivityHeatmap, AnomalyFrequencyChart, BandwidthChart, ProtocolDonut, RiskRadial } from '@/components/charts';
import { MetricCard, metricSeries, type MetricDef } from '@/components/MetricCard';
import { Topology2D } from '@/components/Topology2D';
import { AnomalyStatusBadge, EmptyState, PageHeader, Panel, SeverityBadge, Skeleton, SourceBadge } from '@/components/ui/primitives';
import { fmtAgo, fmtBytes, fmtCompact, fmtRate } from '@/lib/format';
import { DEFAULT_CARD_ORDER, useData, useSettings, useUi } from '@/lib/store';

export default function Dashboard() {
  const metrics = useData((s) => s.metrics);
  const anomalies = useData((s) => s.anomalies);
  const devices = useData((s) => s.devices);
  const links = useData((s) => s.links);
  const totalBytes = useData((s) => s.totalBytes);
  const totalAnomalies = useData((s) => s.totalAnomalies);
  const ready = useData((s) => s.ready);
  const { dashboardOrder, set } = useSettings();
  const openAnomaly = useUi((s) => s.openAnomaly);
  const [editing, setEditing] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const last = metrics[metrics.length - 1];
  const recent = metrics.slice(-300);

  const defs = useMemo<Record<string, MetricDef>>(() => {
    return {
      traffic: { id: 'traffic', label: 'Total Network Traffic', value: totalBytes, format: (v) => fmtBytes(v), series: recent.map((m) => m.bytesInPs + m.bytesOutPs), seriesTs: recent.map((m) => m.ts), seriesFormat: fmtRate, info: 'Bytes observed (in + out) since this console session started. Sparkline shows throughput.' },
      devices: { id: 'devices', label: 'Connected Devices', value: last?.devicesOnline ?? 0, suffix: `/ ${last?.devicesTotal ?? 0}`, format: (v) => Math.round(v).toString(), ...metricSeries(recent, (m) => m.devicesOnline), info: 'Devices currently online out of all known devices.' },
      sessions: { id: 'sessions', label: 'Active Sessions', value: last?.activeSessions ?? 0, format: (v) => fmtCompact(v), ...metricSeries(recent, (m) => m.activeSessions), info: 'Flows observed in the last 5 seconds across all devices.' },
      anomalies: { id: 'anomalies', label: 'Detected Anomalies', value: totalAnomalies, format: (v) => Math.round(v).toString(), ...metricSeries(recent, (m) => m.openAnomalies), upIsBad: true, info: 'Anomalies detected this session. Sparkline shows open anomalies over time.' },
      critical: { id: 'critical', label: 'Critical Alerts', value: last?.criticalOpen ?? 0, format: (v) => Math.round(v).toString(), ...metricSeries(recent, (m) => m.criticalOpen), upIsBad: true, info: 'Open anomalies with high or critical severity.' },
      health: { id: 'health', label: 'Network Health', value: last?.health ?? 0, format: (v) => `${Math.round(v)}%`, ...metricSeries(recent, (m) => m.health), info: 'Starts at 100%; reduced by open alerts (weighted by severity) and offline devices.' },
      latency: { id: 'latency', label: 'Detection Latency', value: last?.latencyMs ?? 0, format: (v) => `${v.toFixed(1)} ms`, ...metricSeries(recent, (m) => m.latencyMs), upIsBad: true, info: 'Measured time to score every device window on the latest tick.' },
      eps: { id: 'eps', label: 'Events Per Second', value: last?.eps ?? 0, format: (v) => fmtCompact(v), ...metricSeries(recent, (m) => m.eps), info: 'Flow records processed per second.' },
    };
  }, [recent, last, totalBytes, totalAnomalies]);

  const order = dashboardOrder.filter((id) => defs[id]);
  const drop = (target: string) => {
    if (!dragId || dragId === target) return;
    const next = order.filter((id) => id !== dragId);
    next.splice(next.indexOf(target), 0, dragId);
    set({ dashboardOrder: next });
    setDragId(null);
  };

  const deviceList = Object.values(devices);
  const openList = anomalies.filter((a) => a.status === 'open' || a.status === 'investigating').slice(0, 7);

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Security operations · overview" title="Network overview" description={<span className="inline-flex flex-wrap items-center gap-2">Live posture of every monitored device and flow. <SourceBadge /></span>}>
        {editing && <button className="btn-ghost" onClick={() => set({ dashboardOrder: DEFAULT_CARD_ORDER })}><RotateCcw size={15} /> Reset</button>}
        <button className={editing ? 'btn-primary' : 'btn-ghost'} onClick={() => setEditing(!editing)} aria-pressed={editing}>
          {editing ? <><Check size={15} /> Done</> : <><LayoutGrid size={15} /> Customize</>}
        </button>
      </PageHeader>
      {editing && <p className="-mt-3 mb-4 text-sm text-muted">Drag cards to reorder. The layout is saved in this browser.</p>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {!ready && metrics.length === 0
          ? Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-[136px] rounded-2xl" />)
          : order.map((id, i) => (
            <MetricCard key={id} index={i} def={defs[id]} draggable={editing} dragging={dragId === id}
              onDragStart={() => setDragId(id)} onDragOver={(e) => e.preventDefault()} onDrop={() => drop(id)} />
          ))}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel title="Live bandwidth" className="xl:col-span-2" actions={<span className="eyebrow">Last 5 min</span>}>
          {recent.length < 2 ? <Skeleton className="h-[260px]" /> : <BandwidthChart metrics={recent} />}
        </Panel>
        <Panel title="Protocol distribution" actions={<span className="eyebrow">Last 60 s</span>}>
          <ProtocolDonut metrics={metrics.slice(-60)} />
        </Panel>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel title="Open anomalies" actions={<Link href="/anomalies" className="flex items-center gap-1 text-xs text-accent hover:underline">All <ArrowRight size={12} /></Link>} bodyClass="p-2">
          {openList.length === 0 ? <EmptyState icon={ShieldCheck} title="No open anomalies" body="Every device is within its learned baseline." /> : (
            <ul>
              {openList.map((a, i) => (
                <motion.li key={a.id} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }}>
                  <button onClick={() => openAnomaly(a.id)} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left hover:bg-line/5">
                    <SeverityBadge severity={a.severity} />
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm">{a.kind}</span><span className="block truncate text-xs text-muted">{a.deviceName}</span></span>
                    <span className="text-right"><AnomalyStatusBadge status={a.status} /><span className="mt-1 block font-mono text-[10px] text-muted">{fmtAgo(a.ts)}</span></span>
                  </button>
                </motion.li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Topology" actions={<Link href="/explorer" className="flex items-center gap-1 text-xs text-accent hover:underline">Open 3D explorer <ArrowRight size={12} /></Link>}>
          <Link href="/explorer" className="block h-[300px] rounded-xl bg-bg2/40" aria-label="Open the 3D network explorer">
            {deviceList.length ? <Topology2D devices={deviceList} links={links} /> : <Skeleton className="h-full" />}
          </Link>
        </Panel>
        <Panel title="Risk distribution"><RiskRadial height={300} /></Panel>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel title="Network activity heatmap" className="xl:col-span-2"><ActivityHeatmap /></Panel>
        <Panel title="Anomaly frequency" actions={<span className="eyebrow">Per minute</span>}><AnomalyFrequencyChart anomalies={anomalies} height={240} /></Panel>
      </div>
    </div>
  );
}
