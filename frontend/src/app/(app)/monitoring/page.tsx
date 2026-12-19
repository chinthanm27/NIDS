'use client';
import { Download, Pause, Play, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { BandwidthChart, ProtocolDonut, TrafficComparison } from '@/components/charts';
import { EmptyState, PageHeader, Panel, Segmented, Skeleton, SourceBadge } from '@/components/ui/primitives';
import { download, fmtBytes, fmtRate, fmtTime, toCsv } from '@/lib/format';
import { useData } from '@/lib/store';

const RANGES = { '1m': 60, '5m': 300, '15m': 900, '60m': 3600 } as const;
type Range = keyof typeof RANGES;

export default function Monitoring() {
  const metrics = useData((s) => s.metrics);
  const events = useData((s) => s.events);
  const devices = useData((s) => s.devices);
  const paused = useData((s) => s.paused);
  const setPaused = useData((s) => s.setPaused);
  const [range, setRange] = useState<Range>('5m');
  const [protocol, setProtocol] = useState<string | null>(null);
  const [direction, setDirection] = useState<'all' | 'internal' | 'outbound'>('all');
  const [q, setQ] = useState('');

  const cutoff = (metrics[metrics.length - 1]?.ts ?? 0) - RANGES[range];
  const windowed = useMemo(() => metrics.filter((m) => m.ts >= cutoff), [metrics, cutoff]);
  const last = metrics[metrics.length - 1];

  const filtered = useMemo(() => {
    const lq = q.trim().toLowerCase();
    return events.filter((e) => (!protocol || e.protocol === protocol) && (direction === 'all' || e.direction === direction) &&
      (!lq || `${devices[e.deviceId]?.name} ${e.srcIp} ${e.dstIp} ${e.dstName} ${e.port}`.toLowerCase().includes(lq))).slice(0, 200);
  }, [events, protocol, direction, q, devices]);

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Real-time" title="Live network monitoring" description={<span className="inline-flex flex-wrap items-center gap-2">Throughput, protocol mix and the raw flow stream. <SourceBadge /></span>}>
        <Segmented label="Time range" value={range} onChange={setRange} options={Object.keys(RANGES).map((r) => ({ value: r as Range, label: r }))} />
        <button className="btn-ghost" onClick={() => setPaused(!paused)}>{paused ? <><Play size={15} /> Resume</> : <><Pause size={15} /> Pause</>}</button>
      </PageHeader>

      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          ['Outgoing', last ? fmtRate(last.bytesOutPs) : '—'], ['Incoming', last ? fmtRate(last.bytesInPs) : '—'],
          ['Flows / sec', last ? last.eps.toFixed(0) : '—'], ['Active sessions', last ? last.activeSessions.toLocaleString() : '—'],
        ].map(([k, v]) => <div key={k} className="panel p-4"><div className="eyebrow">{k}</div><div className="num mt-2 text-2xl">{v}</div></div>)}
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Incoming and outgoing traffic" className="xl:col-span-2" actions={<span className="eyebrow">{range} · drag on chart to zoom</span>}>
          {windowed.length < 2 ? <Skeleton className="h-[300px]" /> : <BandwidthChart metrics={windowed} height={300} />}
        </Panel>
        <Panel title="Protocols" actions={protocol && <button className="chip py-0.5" onClick={() => setProtocol(null)}>{protocol} <X size={11} /></button>}>
          <ProtocolDonut metrics={windowed} height={300} onSelect={setProtocol} />
          <p className="text-center text-xs text-muted">Click a slice to filter the flow table.</p>
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Panel title="Historical comparison" actions={<span className="eyebrow">{range} vs previous {range}</span>}>
          <TrafficComparison metrics={metrics} windowSec={RANGES[range]} height={300} />
        </Panel>
        <Panel title="Flow stream" className="xl:col-span-2" bodyClass="p-0"
          actions={<button className="btn-ghost px-2 py-1 text-xs" onClick={() => download('flows.csv', toCsv(filtered.map(({ geo, ...e }) => ({ ...e, country: geo?.country ?? '' }))), 'text/csv')}><Download size={13} /> CSV</button>}>
          <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
            <div className="relative min-w-48 flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <label htmlFor="flow-q" className="sr-only">Filter flows</label>
              <input id="flow-q" className="input py-1.5 pl-8" placeholder="Device, IP, port…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <Segmented label="Direction" value={direction} onChange={setDirection} options={[{ value: 'all', label: 'All' }, { value: 'internal', label: 'Internal' }, { value: 'outbound', label: 'Outbound' }]} />
          </div>
          <div className="h-[300px] overflow-auto">
            {filtered.length === 0 ? <EmptyState title="No flows match" body="Adjust the filters or wait for new traffic." /> : (
              <table className="table-base text-xs">
                <thead><tr><th>Time</th><th>Source</th><th>Destination</th><th>Proto</th><th className="text-right">Bytes</th><th className="text-right">Pkts</th></tr></thead>
                <tbody>
                  {filtered.map((e) => (
                    <tr key={e.id}>
                      <td className="num text-muted">{fmtTime(e.ts)}</td>
                      <td className="max-w-40 truncate">{devices[e.deviceId]?.name ?? e.srcIp}</td>
                      <td className="max-w-48 truncate">{e.dstName}{e.external && <span className="ml-1 text-[10px] text-warn">EXT</span>}</td>
                      <td className="font-mono">{e.protocol}{e.port ? `:${e.port}` : ''}</td>
                      <td className="num text-right">{fmtBytes(e.bytes)}</td><td className="num text-right">{e.packets}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
