'use client';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { ArrowDownRight, ArrowUpRight, GripVertical, Minus } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { useState } from 'react';
import { Counter, Modal, Sparkline, Tooltip } from './ui/primitives';
import { baseOption, EChart, type ChartTheme } from './ui/EChart';
import { fmtTime, trend } from '@/lib/format';
import type { MetricPoint } from '@/lib/types';

export interface MetricDef {
  id: string;
  label: string;
  value: number;
  format: (v: number) => string;
  series: number[];
  seriesTs: number[];
  seriesFormat?: (v: number) => string;
  info: string;
  upIsBad?: boolean;
  suffix?: string;
}

export function MetricCard({ def, draggable, onDragStart, onDragOver, onDrop, dragging, index }: {
  def: MetricDef; draggable?: boolean; dragging?: boolean; index: number;
  onDragStart?: () => void; onDragOver?: (e: React.DragEvent) => void; onDrop?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const tr = trend(def.series);
  const flat = Math.abs(tr) < 0.02;
  const bad = def.upIsBad ? tr > 0 : tr < 0;
  const TrendIcon = flat ? Minus : tr > 0 ? ArrowUpRight : ArrowDownRight;
  const series = def.series.slice(-60);
  return (
    <>
      <motion.div
        layout initial={{ opacity: 0, y: 16 }} animate={{ opacity: dragging ? 0.4 : 1, y: 0 }}
        transition={{ duration: 0.4, delay: index * 0.04, ease: [0.16, 1, 0.3, 1], layout: { duration: 0.3 } }}
        whileHover={{ y: -3 }}
        draggable={draggable} onDragStart={onDragStart} onDragOver={onDragOver} onDrop={onDrop}
        className={clsx('panel group relative cursor-pointer overflow-hidden p-4 transition-[border-color,box-shadow] duration-300 hover:border-accent/30 hover:shadow-[0_20px_50px_-30px_rgb(var(--accent)/.5)]', draggable && 'cursor-grab ring-1 ring-dashed ring-accent/30')}
        onClick={() => !draggable && setOpen(true)} role="button" tabIndex={0} aria-label={`${def.label}: ${def.format(def.value)}. Open details`}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !draggable && (e.preventDefault(), setOpen(true))}
      >
        <div className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-accent/10 opacity-0 blur-2xl transition duration-500 group-hover:opacity-100" />
        <div className="flex items-start justify-between gap-2">
          <Tooltip label={def.info}><span className="eyebrow cursor-help">{def.label}</span></Tooltip>
          {draggable ? <GripVertical size={14} className="text-muted" aria-hidden /> : (
            <span className={clsx('flex items-center gap-0.5 font-mono text-[11px]', flat ? 'text-muted' : bad ? 'text-crit' : 'text-ok')}
              aria-label={`Trend ${flat ? 'flat' : `${tr > 0 ? 'up' : 'down'} ${Math.abs(tr * 100).toFixed(0)} percent`}`}>
              <TrendIcon size={13} aria-hidden />{flat ? '0%' : `${Math.abs(tr * 100).toFixed(0)}%`}
            </span>
          )}
        </div>
        <div className="mt-3 flex items-baseline gap-1.5">
          <Counter value={def.value} format={def.format} className="font-display text-[28px] font-medium tracking-tight" />
          {def.suffix && <span className="text-sm text-muted">{def.suffix}</span>}
        </div>
        <Sparkline values={series} className="mt-2" color={def.upIsBad && tr > 0.02 ? 'rgb(var(--crit))' : 'rgb(var(--accent))'} />
      </motion.div>
      <Modal open={open} onClose={() => setOpen(false)} title={def.label} wide>
        <MetricDetail def={def} />
      </Modal>
    </>
  );
}

function MetricDetail({ def }: { def: MetricDef }) {
  const s = def.series;
  const f = def.seriesFormat ?? def.format;
  const stats = s.length ? [['Current', s[s.length - 1]], ['Average', s.reduce((a, b) => a + b, 0) / s.length], ['Min', Math.min(...s)], ['Max', Math.max(...s)]] as const : [];
  const option = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t),
    toolbox: { right: 96, top: -4, iconStyle: { borderColor: t.muted }, feature: { dataZoom: { yAxisIndex: 'none' }, restore: {} } },
    dataZoom: [{ type: 'inside' }],
    tooltip: { ...(baseOption(t).tooltip as object), valueFormatter: (v) => f(Number(v)) },
    xAxis: { type: 'time', axisLabel: { color: t.muted, fontSize: 10, formatter: (v: number) => fmtTime(v / 1000, false) }, axisLine: { lineStyle: { color: t.line } } },
    yAxis: { type: 'value', splitLine: { lineStyle: { color: t.line } }, axisLabel: { color: t.muted, fontSize: 10, formatter: (v: number) => f(v) } },
    series: [{ name: def.label, type: 'line', smooth: true, showSymbol: false, data: s.map((v, i) => [def.seriesTs[i] * 1000, v]), lineStyle: { color: t.accent },
      areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: t.rgba('accent', 0.3) }, { offset: 1, color: t.rgba('accent', 0) }] } } }],
  });
  return (
    <div>
      <p className="mb-4 text-sm text-muted">{def.info}</p>
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map(([k, v]) => <div key={k} className="rounded-xl border border-line/10 bg-bg2/50 p-3"><div className="eyebrow">{k}</div><div className="num mt-1 text-lg">{f(v)}</div></div>)}
      </div>
      <EChart title={def.label} ariaLabel={`${def.label} history`} option={option} deps={[s.length]} height={320}
        csv={() => s.map((v, i) => ({ time: new Date(def.seriesTs[i] * 1000).toISOString(), value: v }))} />
    </div>
  );
}

export function metricSeries(metrics: MetricPoint[], pick: (m: MetricPoint) => number) {
  return { series: metrics.map(pick), seriesTs: metrics.map((m) => m.ts) };
}
