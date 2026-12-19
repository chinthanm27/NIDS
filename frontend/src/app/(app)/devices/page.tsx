'use client';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpDown, ChevronLeft, ChevronRight, Download, Network, Search, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { DeviceTimeline } from '@/components/charts';
import { AnomalyStatusBadge, DeviceStatusBadge, EmptyState, PageHeader, SeverityBadge, Sparkline, SourceBadge } from '@/components/ui/primitives';
import { DEVICE_STATUS_LABEL, DEVICE_TYPE_LABEL, download, fmtAgo, fmtBytes, toCsv } from '@/lib/format';
import { useData, useUi } from '@/lib/store';
import type { Device, DeviceStatus, DeviceType } from '@/lib/types';

type SortKey = 'name' | 'risk' | 'bytesOut' | 'lastSeen';
const PAGE = 15;

export default function Devices() {
  const devices = useData((s) => s.devices);
  const [q, setQ] = useState('');
  const [type, setType] = useState<DeviceType | 'all'>('all');
  const [status, setStatus] = useState<DeviceStatus | 'all'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'risk', dir: -1 });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  const list = useMemo(() => {
    const lq = q.trim().toLowerCase();
    return Object.values(devices).filter((d) => (type === 'all' || d.type === type) && (status === 'all' || d.status === status) &&
      (!lq || `${d.name} ${d.ip} ${d.os} ${d.group}`.toLowerCase().includes(lq)))
      .sort((a, b) => {
        const va = a[sort.key] ?? 0, vb = b[sort.key] ?? 0;
        return (typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number)) * sort.dir;
      });
  }, [devices, q, type, status, sort]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const shown = list.slice(page * PAGE, page * PAGE + PAGE);
  const th = (key: SortKey, label: string, right?: boolean) => (
    <th className={right ? 'text-right' : undefined} aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button className="inline-flex items-center gap-1 uppercase hover:text-fg" onClick={() => setSort({ key, dir: sort.key === key ? (sort.dir === 1 ? -1 : 1) : -1 })}>{label}<ArrowUpDown size={10} /></button>
    </th>
  );

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Inventory" title="Device management" description={<span className="inline-flex flex-wrap items-center gap-2">{Object.keys(devices).length} known devices discovered from flow data. <SourceBadge /></span>}>
        <button className="btn-ghost" onClick={() => download('devices.csv', toCsv(list.map(({ simulated, online, ...d }) => ({ ...d, simulated }))), 'text/csv')}><Download size={15} /> Export</button>
      </PageHeader>
      <div className="panel">
        <div className="flex flex-wrap items-center gap-2 border-b border-line/10 p-3">
          <div className="relative min-w-52 flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <label htmlFor="dev-q" className="sr-only">Search devices</label>
            <input id="dev-q" className="input py-1.5 pl-8" placeholder="Name, IP, OS, group…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
          </div>
          <label htmlFor="dev-type" className="sr-only">Type</label>
          <select id="dev-type" className="input w-auto py-1.5" value={type} onChange={(e) => { setType(e.target.value as DeviceType | 'all'); setPage(0); }}>
            <option value="all">All types</option>{Object.entries(DEVICE_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <label htmlFor="dev-status" className="sr-only">Status</label>
          <select id="dev-status" className="input w-auto py-1.5" value={status} onChange={(e) => { setStatus(e.target.value as DeviceStatus | 'all'); setPage(0); }}>
            <option value="all">All statuses</option>{Object.entries(DEVICE_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div className="overflow-x-auto">
          {shown.length === 0 ? <EmptyState title="No devices match" /> : (
            <table className="table-base">
              <thead><tr>{th('name', 'Device')}<th>Type</th><th>IP</th><th>Status</th>{th('risk', 'Risk', true)}{th('bytesOut', 'Sent', true)}{th('lastSeen', 'Last seen')}</tr></thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.id} className="cursor-pointer" onClick={() => setSelected(d.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSelected(d.id)}>
                    <td><div>{d.name}</div><div className="text-xs text-muted">{d.group} · {d.os}</div></td>
                    <td>{DEVICE_TYPE_LABEL[d.type]}</td><td className="font-mono text-xs">{d.ip}</td><td><DeviceStatusBadge status={d.status} /></td>
                    <td className="text-right"><RiskBar v={d.risk} /></td><td className="num text-right">{fmtBytes(d.bytesOut)}</td>
                    <td className="text-xs text-muted">{d.lastSeen ? fmtAgo(d.lastSeen) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-line/10 px-4 py-2 text-xs text-muted">
          <span>{list.length} devices</span>
          <div className="flex items-center gap-2">
            <button className="btn-ghost p-1" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft size={14} /></button>
            <span className="num">{page + 1} / {pages}</span>
            <button className="btn-ghost p-1" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight size={14} /></button>
          </div>
        </div>
      </div>
      <AnimatePresence>{selected && devices[selected] && <DeviceDrawer d={devices[selected]} onClose={() => setSelected(null)} />}</AnimatePresence>
    </div>
  );
}

function RiskBar({ v }: { v: number }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="h-1 w-14 overflow-hidden rounded-full bg-line/10"><span className="block h-full rounded-full" style={{ width: `${v}%`, background: v >= 75 ? 'rgb(var(--crit))' : v >= 50 ? 'rgb(var(--warn))' : 'rgb(var(--accent))' }} /></span>
      <span className="num w-6 text-right">{Math.round(v)}</span>
    </span>
  );
}

function DeviceDrawer({ d, onClose }: { d: Device; onClose: () => void }) {
  const router = useRouter();
  const openAnomaly = useUi((s) => s.openAnomaly);
  const allAnomalies = useData((s) => s.anomalies);
  const anomalies = useMemo(() => allAnomalies.filter((a) => a.deviceId === d.id), [allAnomalies, d.id]);
  const history = useData((s) => s.history);
  const riskSeries = history.slice(-120).map((h) => h.devices.find((x) => x.id === d.id)?.risk ?? 0);
  return (
    <>
      <motion.div className="fixed inset-0 z-[60] bg-bg/50" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.aside role="dialog" aria-label={d.name} initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 260, damping: 32 }}
        className="fixed bottom-0 right-0 top-0 z-[61] w-full max-w-[520px] overflow-y-auto border-l border-line/10 bg-bg2/95 p-6 backdrop-blur-2xl">
        <div className="flex items-start justify-between">
          <div><div className="eyebrow">{DEVICE_TYPE_LABEL[d.type]} · {d.group}</div><h2 className="mt-1 font-display text-2xl">{d.name}</h2></div>
          <button className="rounded-lg p-2 text-muted hover:bg-line/10" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
          {[['IP address', d.ip], ['Operating system', d.os], ['Bytes sent', fmtBytes(d.bytesOut)], ['Bytes received', fmtBytes(d.bytesIn)], ['Flows', d.connections.toLocaleString()], ['Last seen', d.lastSeen ? fmtAgo(d.lastSeen) : 'never']].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-line/10 bg-bg/40 p-3"><dt className="eyebrow">{k}</dt><dd className="mt-1 font-mono text-[13px]">{v}</dd></div>
          ))}
        </dl>
        <div className="mt-4 flex items-center justify-between"><DeviceStatusBadge status={d.status} /><span className="text-sm">Risk <span className="num">{Math.round(d.risk)}</span></span></div>
        <div className="mt-2"><div className="eyebrow mb-1">Risk over last 2 min</div><Sparkline values={riskSeries} color="rgb(var(--warn))" height={48} /></div>
        <button className="btn-ghost mt-4 w-full" onClick={() => router.push(`/explorer?focus=${d.id}`)}><Network size={15} /> Show in 3D explorer</button>
        <h3 className="eyebrow mb-2 mt-6">Activity timeline</h3>
        <DeviceTimeline deviceIds={[d.id]} height={140} />
        <h3 className="eyebrow mb-2 mt-6">Anomalies ({anomalies.length})</h3>
        {anomalies.length === 0 ? <p className="text-sm text-muted">No anomalies recorded this session.</p> : (
          <ul className="space-y-1">{anomalies.map((a) => (
            <li key={a.id}><button className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm hover:bg-line/10" onClick={() => openAnomaly(a.id)}>
              <SeverityBadge severity={a.severity} /><span className="flex-1 truncate">{a.kind}</span><AnomalyStatusBadge status={a.status} />
            </button></li>))}
          </ul>
        )}
      </motion.aside>
    </>
  );
}
