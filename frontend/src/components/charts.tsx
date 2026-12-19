'use client';
import type { EChartsOption } from 'echarts';
import { useMemo } from 'react';
import { fmtBytes, fmtTime, SEVERITY_HEX, SEVERITY_ORDER, SEVERITY_LABEL } from '@/lib/format';
import { useData } from '@/lib/store';
import type { Anomaly, MetricPoint } from '@/lib/types';
import { baseOption, EChart, type ChartTheme } from './ui/EChart';

const zoomTools = (t: ChartTheme): EChartsOption => ({
  toolbox: {
    right: 96, top: -4, itemSize: 13, iconStyle: { borderColor: t.muted },
    feature: { dataZoom: { yAxisIndex: 'none', title: { zoom: 'Drag to zoom', back: 'Undo zoom' } }, restore: { title: 'Reset' } },
  },
  dataZoom: [{ type: 'inside', throttle: 50 }],
});

const timeAxis = (t: ChartTheme) => ({
  type: 'time' as const, axisLine: { lineStyle: { color: t.line } }, splitLine: { show: false },
  axisLabel: { color: t.muted, fontSize: 10, hideOverlap: true, formatter: (v: number) => fmtTime(v / 1000, false) },
});
const valueAxis = (t: ChartTheme, fmt?: (v: number) => string) => ({
  type: 'value' as const, splitLine: { lineStyle: { color: t.line } }, axisLabel: { color: t.muted, fontSize: 10, formatter: fmt },
});

export function BandwidthChart({ metrics, height = 260 }: { metrics: MetricPoint[]; height?: number }) {
  const option = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t), ...zoomTools(t),
    tooltip: { ...(baseOption(t).tooltip as object), valueFormatter: (v) => fmtBytes(Number(v)) + '/s' },
    xAxis: timeAxis(t), yAxis: valueAxis(t, (v) => fmtBytes(v)),
    series: [
      { name: 'Outgoing', type: 'line', smooth: 0.35, showSymbol: false, data: metrics.map((m) => [m.ts * 1000, m.bytesOutPs]),
        lineStyle: { width: 1.5, color: t.accent }, itemStyle: { color: t.accent },
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: t.rgba('accent', 0.35) }, { offset: 1, color: t.rgba('accent', 0) }] } } },
      { name: 'Incoming', type: 'line', smooth: 0.35, showSymbol: false, data: metrics.map((m) => [m.ts * 1000, m.bytesInPs]),
        lineStyle: { width: 1.5, color: t.accent2 }, itemStyle: { color: t.accent2 },
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: t.rgba('accent2', 0.3) }, { offset: 1, color: t.rgba('accent2', 0) }] } } },
    ],
  });
  return <EChart title="Live bandwidth" ariaLabel="Incoming and outgoing bandwidth over time" option={option} deps={[metrics]} height={height}
    csv={() => metrics.map((m) => ({ time: new Date(m.ts * 1000).toISOString(), bytesOutPerSec: m.bytesOutPs, bytesInPerSec: m.bytesInPs }))} />;
}

export function ProtocolDonut({ metrics, height = 240, onSelect }: { metrics: MetricPoint[]; height?: number; onSelect?: (p: string) => void }) {
  const totals = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const m of metrics) for (const [p, n] of Object.entries(m.protocols)) acc[p] = (acc[p] ?? 0) + n;
    return Object.entries(acc).sort((a, b) => b[1] - a[1]);
  }, [metrics]);
  const option = (t: ChartTheme): EChartsOption => {
    const palette = [t.accent, t.accent2, t.ok, t.warn, '#5B8DEF', '#E05DB4', '#7FD4C1', '#A3A3A3', t.crit];
    return {
      ...baseOption(t),
      tooltip: { trigger: 'item', backgroundColor: t.rgba('card', 0.92), borderColor: t.line, textStyle: { color: t.fg }, formatter: '{b}: {c} flows ({d}%)' },
      legend: { type: 'scroll', orient: 'vertical', right: 0, top: 36, bottom: 8, pageTextStyle: { color: t.muted }, pageIconColor: t.muted, textStyle: { color: t.muted, fontSize: 11 }, icon: 'circle', itemWidth: 8 },
      series: [{ type: 'pie', radius: ['58%', '80%'], center: ['35%', '50%'], padAngle: 2, itemStyle: { borderRadius: 4 },
        label: { show: false }, emphasis: { scale: true, scaleSize: 4 }, data: totals.map(([name, value], i) => ({ name, value, itemStyle: { color: palette[i % palette.length] } })) }],
    };
  };
  return <EChart title="Protocol distribution" ariaLabel="Protocol distribution donut chart" option={option} deps={[totals]} height={height}
    onEvents={onSelect ? { click: (p) => onSelect((p as { name: string }).name) } : undefined}
    csv={() => totals.map(([protocol, flows]) => ({ protocol, flows }))} />;
}

export function bucketAnomalies(anomalies: Anomaly[], bucketSec = 60, buckets = 30, now = Date.now() / 1000) {
  const start = Math.floor(now / bucketSec) * bucketSec - (buckets - 1) * bucketSec;
  const rows = Array.from({ length: buckets }, (_, i) => ({ ts: start + i * bucketSec, critical: 0, high: 0, medium: 0, low: 0 }));
  for (const a of anomalies) {
    const i = Math.floor((a.ts - start) / bucketSec);
    if (i >= 0 && i < buckets) rows[i][a.severity] += 1;
  }
  return rows;
}

export function AnomalyFrequencyChart({ anomalies, height = 220 }: { anomalies: Anomaly[]; height?: number }) {
  const rows = bucketAnomalies(anomalies);
  const option = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t), ...zoomTools(t),
    tooltip: { ...(baseOption(t).tooltip as object), axisPointer: { type: 'shadow' } },
    xAxis: { type: 'category', data: rows.map((r) => fmtTime(r.ts, false)), axisLabel: { color: t.muted, fontSize: 10 }, axisLine: { lineStyle: { color: t.line } } },
    yAxis: valueAxis(t), legend: { ...(baseOption(t).legend as object), left: 0, right: 'auto' },
    series: [...SEVERITY_ORDER].reverse().map((s) => ({ name: SEVERITY_LABEL[s], type: 'bar', stack: 'sev', barWidth: '60%', data: rows.map((r) => r[s]),
      itemStyle: { color: SEVERITY_HEX[s], borderRadius: s === 'critical' ? [3, 3, 0, 0] : 0 } })),
  });
  return <EChart title="Anomaly frequency" ariaLabel="Anomalies per minute by severity" option={option} deps={[anomalies.length, anomalies[0]?.id]} height={height}
    csv={() => rows.map((r) => ({ minute: new Date(r.ts * 1000).toISOString(), ...r, ts: undefined }))} />;
}

/** Device group x minute heatmap of flow counts (computed from recent events). */
export function ActivityHeatmap({ height = 240 }: { height?: number }) {
  const events = useData((s) => s.events);
  const devices = useData((s) => s.devices);
  const { groups, cols, data, max } = useMemo(() => {
    const now = Date.now() / 1000;
    const bucket = 15, n = 24;
    const start = Math.floor(now / bucket) * bucket - (n - 1) * bucket;
    const groups = [...new Set(Object.values(devices).map((d) => d.group))].sort();
    const grid = new Map<string, number>();
    for (const e of events) {
      const g = devices[e.deviceId]?.group; const i = Math.floor((e.ts - start) / bucket);
      if (!g || i < 0 || i >= n) continue;
      const k = `${i}|${groups.indexOf(g)}`; grid.set(k, (grid.get(k) ?? 0) + 1);
    }
    const data: [number, number, number][] = [];
    let max = 1;
    for (let i = 0; i < n; i++) for (let g = 0; g < groups.length; g++) { const v = grid.get(`${i}|${g}`) ?? 0; max = Math.max(max, v); data.push([i, g, v]); }
    return { groups, cols: Array.from({ length: n }, (_, i) => fmtTime(start + i * bucket)), data, max };
  }, [events, devices]);
  const option = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t), grid: { left: 8, right: 8, top: 8, bottom: 40, containLabel: true },
    tooltip: { position: 'top', backgroundColor: t.rgba('card', 0.92), borderColor: t.line, textStyle: { color: t.fg },
      formatter: (p) => { const d = (p as { data: number[] }).data; return `${groups[d[1]]} · ${cols[d[0]]}<br/><b>${d[2]}</b> flows`; } },
    xAxis: { type: 'category', data: cols, axisLabel: { color: t.muted, fontSize: 9, interval: 5 }, splitArea: { show: false }, axisLine: { show: false } },
    yAxis: { type: 'category', data: groups, axisLabel: { color: t.muted, fontSize: 10 }, axisLine: { show: false } },
    visualMap: { min: 0, max, calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemHeight: 120, itemWidth: 8,
      textStyle: { color: t.muted, fontSize: 10 }, inRange: { color: [t.rgba('accent', 0.04), t.rgba('accent', 0.45), t.accent] } },
    series: [{ type: 'heatmap', data, itemStyle: { borderColor: t.card, borderWidth: 2, borderRadius: 3 }, emphasis: { itemStyle: { borderColor: t.fg } } }],
  });
  return <EChart title="Network activity heatmap" ariaLabel="Flow activity by device group over the last six minutes" option={option} deps={[data]} height={height}
    csv={() => data.map(([i, g, v]) => ({ time: cols[i], group: groups[g], flows: v }))} />;
}

export function RiskRadial({ height = 240 }: { height?: number }) {
  const devices = useData((s) => s.devices);
  const bands = useMemo(() => {
    const list = Object.values(devices).filter((d) => d.status !== 'offline');
    return [
      { name: 'Minimal (0–19)', value: list.filter((d) => d.risk < 20).length },
      { name: 'Guarded (20–49)', value: list.filter((d) => d.risk >= 20 && d.risk < 50).length },
      { name: 'Elevated (50–74)', value: list.filter((d) => d.risk >= 50 && d.risk < 75).length },
      { name: 'Severe (75+)', value: list.filter((d) => d.risk >= 75).length },
    ];
  }, [devices]);
  const option = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t),
    tooltip: { trigger: 'item', backgroundColor: t.rgba('card', 0.92), borderColor: t.line, textStyle: { color: t.fg } },
    polar: { radius: ['22%', '88%'], center: ['50%', '52%'] },
    angleAxis: { max: Math.max(1, ...bands.map((b) => b.value)), startAngle: 90, show: false },
    radiusAxis: { type: 'category', data: bands.map((b) => b.name), axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } },
    series: [{ type: 'bar', coordinateSystem: 'polar', roundCap: true, barWidth: 10, showBackground: true, backgroundStyle: { color: t.rgba('line', 0.08) },
      data: bands.map((b, i) => ({ value: b.value, name: b.name, itemStyle: { color: [t.ok, t.accent, t.warn, t.crit][i] } })),
      label: { show: true, position: 'start', formatter: '{b}: {c}', color: t.muted, fontSize: 10 } }],
  });
  return <EChart title="Risk distribution" ariaLabel="Device count by risk band" option={option} deps={[bands]} height={height} csv={() => bands} />;
}

export function DeviceTimeline({ deviceIds, height = 260 }: { deviceIds: string[]; height?: number }) {
  const events = useData((s) => s.events);
  const devices = useData((s) => s.devices);
  const option = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t), ...zoomTools(t),
    tooltip: { trigger: 'item', backgroundColor: t.rgba('card', 0.92), borderColor: t.line, textStyle: { color: t.fg },
      formatter: (p) => { const d = (p as unknown as { data: [number, number, number, string] }).data; return `${devices[deviceIds[d[1]]]?.name}<br/>${d[3]} · ${fmtBytes(d[2])}<br/>${fmtTime(d[0] / 1000)}`; } },
    xAxis: timeAxis(t),
    yAxis: { type: 'category', data: deviceIds.map((id) => devices[id]?.name ?? id), axisLabel: { color: t.muted, fontSize: 10 }, axisLine: { show: false } },
    series: [{ type: 'scatter', symbolSize: (d: number[]) => Math.max(4, Math.min(18, Math.log10(d[2] + 1) * 2.4)),
      data: events.filter((e) => deviceIds.includes(e.deviceId)).map((e) => [e.ts * 1000, deviceIds.indexOf(e.deviceId), e.bytes, e.protocol]),
      itemStyle: { color: t.rgba('accent', 0.6), borderColor: t.accent, borderWidth: 0.5 } }],
  });
  return <EChart title="Device activity timeline" ariaLabel="Flows per device over time" option={option} deps={[events, deviceIds.join()]} height={height} />;
}

/** Compares the latest window against the previous window of equal length. */
export function TrafficComparison({ metrics, windowSec, height = 240 }: { metrics: MetricPoint[]; windowSec: number; height?: number }) {
  const n = Math.min(Math.floor(metrics.length / 2), windowSec);
  const cur = metrics.slice(-n), prev = metrics.slice(-2 * n, -n);
  const option = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t), ...zoomTools(t),
    tooltip: { ...(baseOption(t).tooltip as object), valueFormatter: (v) => fmtBytes(Number(v)) + '/s' },
    xAxis: { type: 'category', data: cur.map((_, i) => `-${n - i}s`), axisLabel: { color: t.muted, fontSize: 10, interval: Math.max(0, Math.floor(n / 6)) }, axisLine: { lineStyle: { color: t.line } } },
    yAxis: valueAxis(t, (v) => fmtBytes(v)),
    series: [
      { name: 'Current window', type: 'line', smooth: true, showSymbol: false, data: cur.map((m) => m.bytesOutPs + m.bytesInPs), lineStyle: { color: t.accent, width: 1.5 }, itemStyle: { color: t.accent } },
      { name: 'Previous window', type: 'line', smooth: true, showSymbol: false, data: prev.map((m) => m.bytesOutPs + m.bytesInPs), lineStyle: { color: t.muted, width: 1, type: 'dashed' }, itemStyle: { color: t.muted } },
    ],
  });
  if (n < 5) return <div className="grid h-[200px] place-items-center text-sm text-muted">Collecting history for comparison…</div>;
  return <EChart title="Traffic comparison" ariaLabel="Current versus previous traffic window" option={option} deps={[metrics.length, windowSec]} height={height}
    csv={() => cur.map((m, i) => ({ offset: i - n, current: m.bytesOutPs + m.bytesInPs, previous: prev[i] ? prev[i].bytesOutPs + prev[i].bytesInPs : '' }))} />;
}
