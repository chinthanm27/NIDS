import type { AnomalyStatus, DeviceStatus, DeviceType, Severity } from './types';

export function fmtBytes(b: number, digits = 1): string {
  if (!Number.isFinite(b)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0, v = Math.abs(b);
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return `${(Math.sign(b) * v).toFixed(i === 0 ? 0 : digits)} ${units[i]}`;
}

export const fmtRate = (bps: number) => `${fmtBytes(bps)}/s`;

export function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

export function fmtTime(ts: number, withSeconds = true): string {
  return new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(withSeconds ? { second: '2-digit' } : {}), hour12: false });
}

export function fmtDateTime(ts: number): string {
  return new Date(ts * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium', hour12: false });
}

export function fmtAgo(ts: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(now - ts));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];
export const SEVERITY_LABEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
export const STATUS_LABEL: Record<AnomalyStatus, string> = {
  open: 'Open', investigating: 'Investigating', acknowledged: 'Acknowledged', false_positive: 'False positive', resolved: 'Resolved',
};
export const DEVICE_STATUS_LABEL: Record<DeviceStatus, string> = {
  normal: 'Normal', active: 'Active', suspicious: 'Suspicious', critical: 'Critical', offline: 'Offline',
};
export const DEVICE_TYPE_LABEL: Record<DeviceType, string> = {
  gateway: 'Gateway', router: 'Router', server: 'Server', computer: 'Computer', iot: 'IoT device', cloud: 'Cloud service',
};

/** Hex colours used by WebGL/ECharts where CSS variables are not available. */
export const STATUS_HEX: Record<DeviceStatus, string> = {
  normal: '#00E6A0', active: '#00E5FF', suspicious: '#FFB020', critical: '#FF4057', offline: '#5B6576',
};
export const SEVERITY_HEX: Record<Severity, string> = { critical: '#FF4057', high: '#FF7A45', medium: '#FFB020', low: '#7C5CFC' };

export function trend(values: number[], window = 30): number {
  if (values.length < 4) return 0;
  const w = Math.min(window, Math.floor(values.length / 2));
  const recent = values.slice(-w), prev = values.slice(-2 * w, -w);
  const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(a.length, 1);
  const p = avg(prev);
  return p === 0 ? 0 : (avg(recent) - p) / Math.abs(p);
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
}

export function download(filename: string, content: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
