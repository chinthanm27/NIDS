'use client';
import { FileJson, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { EmptyState, PageHeader, Panel, Segmented, SeverityBadge, SourceBadge } from '@/components/ui/primitives';
import { buildReport } from '@/components/investigation/InvestigationPanel';
import { download, fmtBytes, fmtDateTime, SEVERITY_ORDER, toCsv } from '@/lib/format';
import { useData } from '@/lib/store';

const RANGES = { '15m': 900, '1h': 3600, '24h': 86400 } as const;
type Range = keyof typeof RANGES;
interface Generated { id: string; ts: number; range: Range; format: string; anomalies: number }

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export default function Reports() {
  const anomalies = useData((s) => s.anomalies);
  const devices = useData((s) => s.devices);
  const metrics = useData((s) => s.metrics);
  const source = useData((s) => s.source);
  const backendMode = useData((s) => s.backendMode);
  const [range, setRange] = useState<Range>('1h');
  const [sections, setSections] = useState({ summary: true, anomalies: true, devices: true, details: false });
  const [log, setLog] = useState<Generated[]>([]);
  const simulated = source === 'local' || backendMode === 'demo';

  const now = Date.now() / 1000;
  const inRange = useMemo(() => anomalies.filter((a) => a.ts >= now - RANGES[range]), [anomalies, range, now]);
  const m = metrics.filter((x) => x.ts >= now - RANGES[range]);
  const totalBytes = m.reduce((s, x) => s + x.bytesInPs + x.bytesOutPs, 0);
  const risky = Object.values(devices).filter((d) => d.risk > 0).sort((a, b) => b.risk - a.risk).slice(0, 10);
  const covered = m.length ? Math.round((m[m.length - 1].ts - m[0].ts) / 60) : 0;

  const summary = {
    generated: new Date().toISOString(), range, coveredMinutes: covered, dataSource: simulated ? 'SIMULATED demo data' : 'live ingest',
    totalTraffic: totalBytes, anomalies: inRange.length,
    bySeverity: Object.fromEntries(SEVERITY_ORDER.map((s) => [s, inRange.filter((a) => a.severity === s).length])),
    open: inRange.filter((a) => a.status === 'open' || a.status === 'investigating').length,
  };

  const record = (format: string) => setLog((l) => [{ id: Math.random().toString(36).slice(2, 8), ts: Date.now() / 1000, range, format, anomalies: inRange.length }, ...l]);
  const exportJson = () => {
    download(`nids-report-${range}.json`, JSON.stringify({ summary, ...(sections.anomalies && { anomalies: inRange.map(({ relatedEvents, ...a }) => a) }), ...(sections.devices && { riskiestDevices: risky }) }, null, 2), 'application/json');
    record('JSON');
  };
  const exportCsv = () => {
    download(`nids-anomalies-${range}.csv`, toCsv(inRange.map((a) => ({ id: a.id, time: new Date(a.ts * 1000).toISOString(), severity: a.severity, risk: a.riskScore, kind: a.kind, device: a.deviceName, status: a.status, simulated: a.simulated }))), 'text/csv');
    record('CSV');
  };
  const exportHtml = (print = false) => {
    const rows = inRange.map((a) => `<tr><td>${fmtDateTime(a.ts)}</td><td>${a.severity}</td><td>${escapeHtml(a.kind)}</td><td>${escapeHtml(a.deviceName)}</td><td>${Math.round(a.riskScore)}</td><td>${a.status}</td></tr>`).join('');
    const details = sections.details ? inRange.slice(0, 20).map((a) => `<pre>${escapeHtml(buildReport(a, devices[a.deviceId]))}</pre>`).join('') : '';
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>NIDS report</title><style>body{font:14px/1.5 system-ui;margin:40px;color:#0b1220}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left}h1{font-weight:500}.sim{color:#a15c00;font-weight:600}pre{white-space:pre-wrap;background:#f5f7fa;padding:12px;border-radius:8px}</style></head><body>
<h1>NIDS security report</h1><p>Network Intrusion Detection System</p><p>Generated ${new Date().toLocaleString()} · range ${range} · data covers ${covered} minutes</p>
${simulated ? '<p class="sim">All data in this report is SIMULATED demo traffic.</p>' : ''}
${sections.summary ? `<h2>Summary</h2><ul><li>Total traffic: ${fmtBytes(totalBytes)}</li><li>Anomalies: ${inRange.length} (${SEVERITY_ORDER.map((s) => `${summary.bySeverity[s]} ${s}`).join(', ')})</li><li>Still open: ${summary.open}</li></ul>` : ''}
${sections.anomalies ? `<h2>Anomalies</h2><table><tr><th>Time</th><th>Severity</th><th>Pattern</th><th>Device</th><th>Risk</th><th>Status</th></tr>${rows}</table>` : ''}
${sections.devices ? `<h2>Highest-risk devices</h2><ul>${risky.map((d) => `<li>${escapeHtml(d.name)} (${d.ip}) — risk ${Math.round(d.risk)}</li>`).join('')}</ul>` : ''}
${details}</body></html>`;
    if (print) {
      const w = window.open('', '_blank');
      if (w) { w.document.write(html); w.document.close(); w.focus(); w.print(); }
      record('Print');
    } else { download(`nids-report-${range}.html`, html, 'text/html'); record('HTML'); }
  };

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Reporting" title="Reports" description={<span className="inline-flex flex-wrap items-center gap-2">Generate shareable summaries of activity and findings. <SourceBadge /></span>}>
        <Segmented label="Report range" value={range} onChange={setRange} options={Object.keys(RANGES).map((r) => ({ value: r as Range, label: r }))} />
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <Panel title="Preview">
          {covered < RANGES[range] / 60 - 1 && <p className="mb-4 rounded-lg border border-line/15 bg-bg2/50 px-3 py-2 text-xs text-muted">This console holds {covered} minutes of data, so the report covers that period rather than the full {range}.</p>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-xl border border-line/10 p-3"><div className="eyebrow">Traffic</div><div className="num mt-1 text-lg">{fmtBytes(totalBytes)}</div></div>
            <div className="rounded-xl border border-line/10 p-3"><div className="eyebrow">Anomalies</div><div className="num mt-1 text-lg">{inRange.length}</div></div>
            <div className="rounded-xl border border-line/10 p-3"><div className="eyebrow">Open</div><div className="num mt-1 text-lg">{summary.open}</div></div>
            <div className="rounded-xl border border-line/10 p-3"><div className="eyebrow">Devices at risk</div><div className="num mt-1 text-lg">{risky.length}</div></div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">{SEVERITY_ORDER.map((s) => <span key={s} className="flex items-center gap-1.5"><SeverityBadge severity={s} /><span className="num text-sm">{summary.bySeverity[s]}</span></span>)}</div>
          <h3 className="eyebrow mb-2 mt-6">Highest-risk devices</h3>
          {risky.length === 0 ? <p className="text-sm text-muted">No device currently carries risk.</p> : (
            <ul className="divide-y divide-line/10 text-sm">{risky.map((d) => <li key={d.id} className="flex justify-between py-1.5"><span>{d.name}</span><span className="num">{Math.round(d.risk)}</span></li>)}</ul>
          )}
        </Panel>
        <div className="space-y-4">
          <Panel title="Sections">
            {(Object.keys(sections) as (keyof typeof sections)[]).map((k) => (
              <label key={k} className="flex items-center gap-2 py-1 text-sm capitalize">
                <input type="checkbox" checked={sections[k]} onChange={(e) => setSections({ ...sections, [k]: e.target.checked })} />
                {k === 'details' ? 'Full incident details' : k}
              </label>
            ))}
          </Panel>
          <Panel title="Export">
            <div className="grid gap-2">
              <button className="btn-ghost justify-start" onClick={() => exportHtml(false)}><FileText size={15} /> HTML report</button>
              <button className="btn-ghost justify-start" onClick={() => exportHtml(true)}><Printer size={15} /> Print / save as PDF</button>
              <button className="btn-ghost justify-start" onClick={exportJson}><FileJson size={15} /> JSON</button>
              <button className="btn-ghost justify-start" onClick={exportCsv}><FileSpreadsheet size={15} /> Anomalies CSV</button>
            </div>
          </Panel>
          <Panel title="Generated this session">
            {log.length === 0 ? <EmptyState title="No reports yet" /> : (
              <ul className="space-y-1 text-sm">{log.map((g) => <li key={g.id} className="flex justify-between"><span>{g.format} · {g.range}</span><span className="text-xs text-muted">{g.anomalies} anomalies</span></li>)}</ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
