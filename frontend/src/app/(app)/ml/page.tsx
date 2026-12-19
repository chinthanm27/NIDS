'use client';
import type { EChartsOption } from 'echarts';
import { BrainCircuit, FlaskConical, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { baseOption, EChart, type ChartTheme } from '@/components/ui/EChart';
import { Counter, EmptyState, ErrorState, PageHeader, Panel, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { startEngine } from '@/lib/realtime';
import { useData } from '@/lib/store';
import type { MlEvaluation } from '@/lib/types';

export default function MlPage() {
  const source = useData((s) => s.source);
  const [data, setData] = useState<MlEvaluation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api.ml()); setErr(null); } catch (e) { setErr((e as Error).message); } finally { setLoading(false); }
  }, []);
  useEffect(() => {
    if (source !== 'backend') return;
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [source, load]);

  if (source === 'local') {
    return (
      <div className="mx-auto max-w-[1400px]">
        <PageHeader eyebrow="Machine learning" title="Model analytics" />
        <div className="panel">
          <EmptyState icon={BrainCircuit} title="Model evaluation runs on the backend"
            body={<>The browser simulation uses a transparent statistical baseline (z-scores), not a trained model, so there are no ML metrics to show here. Start the FastAPI backend to evaluate its IsolationForest detector — metrics are computed, never fabricated.</>}
            action={<button className="btn-ghost" onClick={() => startEngine('backend')}><RefreshCw size={15} /> Connect to backend</button>} />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Machine learning" title="Model analytics" description={data?.groundTruth ? <span className="inline-flex items-center gap-1.5"><FlaskConical size={14} className="text-warn" /> Evaluated against {data.groundTruth} — reflects performance on synthetic traffic only.</span> : 'Detector performance, computed from evaluated windows.'}>
        <button className="btn-ghost" onClick={load} disabled={loading}><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Refresh</button>
      </PageHeader>
      {err && !data ? <div className="panel"><ErrorState body={`Could not load model metrics: ${err}`} onRetry={load} /></div> :
        !data ? <div className="grid gap-4 md:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div> : (
          <>
            <div className="panel mb-4 grid gap-4 p-5 text-sm md:grid-cols-4">
              <div><div className="eyebrow">Detector</div><div className="mt-1">{data.detector}</div></div>
              <div><div className="eyebrow">Training windows</div><div className="num mt-1">{data.trainedSamples.toLocaleString()}</div></div>
              <div><div className="eyebrow">Evaluated windows</div><div className="num mt-1">{data.evaluatedWindows.toLocaleString()}</div></div>
              <div><div className="eyebrow">Features</div><div className="mt-1 text-xs text-muted">{data.features.join(' · ')}</div></div>
            </div>
            {!data.available ? (
              <div className="panel"><EmptyState icon={BrainCircuit} title={!data.ready ? 'Detector is learning' : data.groundTruth ? 'Collecting evaluation data' : 'No accuracy metrics for live traffic'} body={data.reason} /></div>
            ) : <Metrics d={data} />}
          </>
        )}
    </div>
  );
}

function Metrics({ d }: { d: MlEvaluation }) {
  const cards = [['Precision', d.precision!], ['Recall', d.recall!], ['F1 score', d.f1!], ['ROC AUC', d.auc!]] as const;
  const roc = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t), tooltip: { trigger: 'axis' },
    xAxis: { type: 'value', min: 0, max: 1, name: 'False positive rate', nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: t.muted }, splitLine: { lineStyle: { color: t.line } }, axisLabel: { color: t.muted } },
    yAxis: { type: 'value', min: 0, max: 1, name: 'True positive rate', nameTextStyle: { color: t.muted }, splitLine: { lineStyle: { color: t.line } }, axisLabel: { color: t.muted } },
    grid: { left: 8, right: 16, top: 30, bottom: 30, containLabel: true },
    series: [
      { name: 'ROC', type: 'line', showSymbol: false, data: d.roc!.map((p) => [p.fpr, p.tpr]), lineStyle: { color: t.accent, width: 2 },
        areaStyle: { color: t.rgba('accent', 0.12) } },
      { name: 'Chance', type: 'line', showSymbol: false, data: [[0, 0], [1, 1]], lineStyle: { color: t.muted, type: 'dashed', width: 1 } },
    ],
  });
  const hist = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t), tooltip: { ...(baseOption(t).tooltip as object), axisPointer: { type: 'shadow' } },
    xAxis: { type: 'category', data: d.histogram!.bins.map((b) => b.toFixed(2)), name: 'Risk score', nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: t.muted }, axisLabel: { color: t.muted, fontSize: 10 } },
    yAxis: { type: 'log', logBase: 10, min: 1, splitLine: { lineStyle: { color: t.line } }, axisLabel: { color: t.muted } },
    grid: { left: 8, right: 16, top: 30, bottom: 30, containLabel: true },
    series: [
      { name: 'Normal windows', type: 'bar', data: d.histogram!.normal.map((v) => v || null), itemStyle: { color: t.rgba('accent', 0.6) } },
      { name: 'Labelled anomalous', type: 'bar', data: d.histogram!.anomalous.map((v) => v || null), itemStyle: { color: t.crit } },
    ],
    markLine: undefined,
  });
  const c = d.confusion!;
  const confusion = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t), tooltip: { trigger: 'item', backgroundColor: t.rgba('card', 0.92), borderColor: t.line, textStyle: { color: t.fg } },
    grid: { left: 8, right: 8, top: 10, bottom: 8, containLabel: true },
    xAxis: { type: 'category', data: ['Predicted normal', 'Predicted anomaly'], axisLabel: { color: t.muted } },
    yAxis: { type: 'category', data: ['Actual anomaly', 'Actual normal'], axisLabel: { color: t.muted } },
    visualMap: { show: false, min: 0, max: Math.max(c.tn, c.tp, c.fp, c.fn), inRange: { color: [t.rgba('accent', 0.05), t.rgba('accent', 0.6)] } },
    series: [{ type: 'heatmap', data: [[0, 1, c.tn], [1, 1, c.fp], [0, 0, c.fn], [1, 0, c.tp]], label: { show: true, color: t.fg, fontSize: 14, fontFamily: 'var(--font-mono)' }, itemStyle: { borderColor: t.card, borderWidth: 3, borderRadius: 6 } }],
  });
  const per = (t: ChartTheme): EChartsOption => ({
    ...baseOption(t), tooltip: { ...(baseOption(t).tooltip as object), axisPointer: { type: 'shadow' }, valueFormatter: (v) => `${(Number(v) * 100).toFixed(1)}%` },
    xAxis: { type: 'value', max: 1, axisLabel: { color: t.muted, formatter: (v: number) => `${v * 100}%` }, splitLine: { lineStyle: { color: t.line } } },
    yAxis: { type: 'category', data: d.perScenario!.map((s) => s.scenario.replace('_', ' ')), axisLabel: { color: t.muted } },
    series: [{ type: 'bar', data: d.perScenario!.map((s) => s.recall), itemStyle: { color: t.accent2, borderRadius: [0, 4, 4, 0] }, barWidth: 14 }],
  });
  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {cards.map(([k, v]) => (
          <div key={k} className="panel p-5"><div className="eyebrow">{k}</div><Counter value={v * 100} format={(x) => `${x.toFixed(1)}%`} className="mt-2 block font-display text-3xl" /></div>
        ))}
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Panel title="ROC curve"><EChart title="ROC curve" ariaLabel="Receiver operating characteristic curve" option={roc} deps={[d]} height={300} csv={() => d.roc!} /></Panel>
        <Panel title="Score distribution" actions={<span className="eyebrow">risk score by label</span>}><EChart title="Score distribution" ariaLabel="Histogram of anomaly scores by label" option={hist} deps={[d]} height={300} /></Panel>
        <Panel title="Confusion matrix" actions={<span className="eyebrow">accuracy {(d.accuracy! * 100).toFixed(1)}%</span>}><EChart title="Confusion matrix" ariaLabel="Confusion matrix" option={confusion} deps={[d]} height={260} toolbar={false} /></Panel>
        <Panel title="Recall by simulated scenario"><EChart title="Recall by scenario" ariaLabel="Detection recall per simulated scenario type" option={per} deps={[d]} height={260} csv={() => d.perScenario!} /></Panel>
      </div>
    </>
  );
}
