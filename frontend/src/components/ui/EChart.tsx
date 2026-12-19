'use client';
import type { EChartsOption, ECharts } from 'echarts';
import { Download, Maximize2, ImageDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { download, toCsv } from '@/lib/format';
import { useReducedMotion } from '@/lib/hooks';
import { useSettings } from '@/lib/store';
import { IconButton, Modal } from './primitives';

type Rows = Record<string, unknown>[];

/** Reads design tokens so charts follow theme/accent. */
export function chartTheme() {
  const css = getComputedStyle(document.documentElement);
  const rgb = (n: string) => `rgb(${css.getPropertyValue(`--${n}`).trim().split(' ').join(',')})`;
  const rgba = (n: string, a: number) => `rgba(${css.getPropertyValue(`--${n}`).trim().split(' ').join(',')},${a})`;
  return { fg: rgb('fg'), muted: rgb('muted'), line: rgba('line', 0.12), accent: rgb('accent'), accent2: rgb('accent2'),
    ok: rgb('ok'), warn: rgb('warn'), crit: rgb('crit'), card: rgb('card'), rgba };
}
export type ChartTheme = ReturnType<typeof chartTheme>;

export function baseOption(t: ChartTheme): EChartsOption {
  return {
    backgroundColor: 'transparent',
    textStyle: { fontFamily: 'var(--font-sans), Inter, sans-serif', color: t.muted },
    grid: { left: 8, right: 12, top: 28, bottom: 8, containLabel: true },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'cross', lineStyle: { color: t.rgba('accent', 0.5) }, crossStyle: { color: t.rgba('accent', 0.5) }, label: { backgroundColor: t.card, color: t.fg } },
      backgroundColor: t.rgba('card', 0.92), borderColor: t.line, textStyle: { color: t.fg, fontSize: 12 }, extraCssText: 'backdrop-filter: blur(12px); border-radius: 10px;',
    },
    legend: { textStyle: { color: t.muted, fontSize: 11 }, icon: 'roundRect', itemWidth: 10, itemHeight: 4, top: 0, right: 185 },
  };
}

interface Props {
  option: (t: ChartTheme) => EChartsOption;
  height?: number | string;
  title?: string;
  csv?: () => Rows;
  deps?: unknown[];
  onEvents?: Record<string, (p: unknown) => void>;
  toolbar?: boolean;
  ariaLabel: string;
}

function ChartCanvas({ option, height, onEvents, ariaLabel, deps }: Omit<Props, 'title' | 'csv' | 'toolbar'> & { chartRef?: React.MutableRefObject<ECharts | null> }) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts | null>(null);
  const reduced = useReducedMotion();
  const theme = useSettings((s) => `${s.theme}-${s.accent}`);

  useEffect(() => {
    let disposed = false;
    let ro: ResizeObserver | null = null;
    import('echarts').then((echarts) => {
      if (disposed || !el.current) return;
      chart.current = echarts.init(el.current, undefined, { renderer: 'canvas' });
      ro = new ResizeObserver(() => chart.current?.resize());
      ro.observe(el.current);
      for (const [name, fn] of Object.entries(onEvents ?? {})) chart.current.on(name, fn);
      chart.current.setOption({ animation: !reduced, ...option(chartTheme()) });
    });
    return () => { disposed = true; ro?.disconnect(); chart.current?.dispose(); chart.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  useEffect(() => {
    // stream updates merge into the existing chart for smooth transitions
    chart.current?.setOption({ animation: !reduced, ...option(chartTheme()) }, { lazyUpdate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps ?? [option]);

  return <div ref={el} role="img" aria-label={ariaLabel} style={{ height: height ?? 240, width: '100%' }} />;
}

export function EChart(props: Props) {
  const [full, setFull] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const exportPng = () => {
    const canvas = wrap.current?.querySelector('canvas');
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${(props.title ?? 'chart').replace(/\s+/g, '-').toLowerCase()}.png`;
    a.click();
  };
  return (
    <div ref={wrap} className="relative">
      {props.toolbar !== false && (
        <div className="absolute -top-1 right-0 z-[2] flex gap-0.5 opacity-60 transition hover:opacity-100">
          {props.csv && <IconButton label="Export CSV" onClick={() => download(`${(props.title ?? 'data').replace(/\s+/g, '-').toLowerCase()}.csv`, toCsv(props.csv!()), 'text/csv')}><Download size={14} /></IconButton>}
          <IconButton label="Export PNG" onClick={exportPng}><ImageDown size={14} /></IconButton>
          <IconButton label="Expand" onClick={() => setFull(true)}><Maximize2 size={14} /></IconButton>
        </div>
      )}
      <ChartCanvas {...props} />
      <Modal open={full} onClose={() => setFull(false)} title={props.title ?? 'Chart'} full>
        {full && <ChartCanvas {...props} height="calc(100vh - 160px)" />}
      </Modal>
    </div>
  );
}
