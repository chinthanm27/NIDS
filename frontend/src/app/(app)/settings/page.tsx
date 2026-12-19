'use client';
import clsx from 'clsx';
import { CheckCircle2, Loader2, Volume2, XCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { PageHeader, Panel, Segmented } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { hasWebGL } from '@/lib/hooks';
import { startEngine } from '@/lib/realtime';
import { playAlert } from '@/lib/sound';
import { DEFAULT_CARD_ORDER, useData, useSettings, useUi, type SettingsState } from '@/lib/store';

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-t border-line/10 py-4 first:border-0 first:pt-0 sm:flex-row sm:items-center sm:justify-between">
      <div><div className="text-sm">{label}</div>{hint && <div className="text-xs text-muted">{hint}</div>}</div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className={clsx('relative h-6 w-11 rounded-full transition-colors duration-200', on ? 'bg-accent' : 'bg-line/25')}>
      <span className={clsx('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200', on ? 'translate-x-[22px]' : 'translate-x-0.5')} />
    </button>
  );
}

export default function Settings() {
  const s = useSettings();
  const source = useData((d) => d.source);
  const set = (p: Partial<SettingsState>) => s.set(p);
  const [apiDraft, setApiDraft] = useState(s.apiUrl);
  const [test, setTest] = useState<'idle' | 'busy' | 'ok' | 'fail'>('idle');
  const [testMsg, setTestMsg] = useState('');
  const [geo, setGeo] = useState({ lat: String(s.homeGeo.lat), lon: String(s.homeGeo.lon), label: s.homeGeo.label });

  const testApi = async () => {
    setTest('busy');
    set({ apiUrl: apiDraft.replace(/\/$/, '') });
    try { const h = await api.health(); setTest('ok'); setTestMsg(`Connected · mode ${h.mode} · database ${h.db}`); }
    catch (e) { setTest('fail'); setTestMsg((e as Error).message || 'Unreachable'); }
  };
  const saveGeo = () => {
    const lat = Number(geo.lat), lon = Number(geo.lon);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) set({ homeGeo: { lat, lon, label: geo.label || 'Monitored network' } });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader eyebrow="Preferences" title="Settings" description="Saved in this browser." />

      <Panel title="Appearance">
        <Row label="Theme"><Segmented label="Theme" value={s.theme} onChange={(theme) => set({ theme })} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'System' }]} /></Row>
        <Row label="Accent colour">
          <div className="flex gap-2" role="radiogroup" aria-label="Accent colour">
            {([['cyan', '#00E5FF'], ['violet', '#967DFF'], ['emerald', '#00E6A0'], ['amber', '#FFB020']] as const).map(([k, c]) => (
              <button key={k} role="radio" aria-checked={s.accent === k} aria-label={k} onClick={() => set({ accent: k })}
                className={clsx('h-7 w-7 rounded-full ring-offset-2 ring-offset-bg transition', s.accent === k && 'ring-2 ring-fg')} style={{ background: c }} />
            ))}
          </div>
        </Row>
        <Row label="Reduce motion" hint="Disables camera flights, particle motion and non-essential animation.">
          <Segmented label="Reduce motion" value={s.reducedMotion} onChange={(reducedMotion) => set({ reducedMotion })} options={[{ value: 'system', label: 'System' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
        </Row>
      </Panel>

      <Panel title="Performance">
        <Row label="Graphics quality" hint={hasWebGL() ? 'Auto picks based on your device. High enables bloom and denser particles.' : 'WebGL is unavailable — 2D fallbacks are used.'}>
          <Segmented label="Graphics quality" value={s.quality} onChange={(quality) => set({ quality })} options={[{ value: 'auto', label: 'Auto' }, { value: 'high', label: 'High' }, { value: 'low', label: 'Low' }]} />
        </Row>
        <Row label="Low-performance mode" hint="Lower resolution and no post-processing for older hardware."><Toggle label="Low-performance mode" on={s.lowPerformance} onChange={(lowPerformance) => set({ lowPerformance })} /></Row>
      </Panel>

      <Panel title="Notifications">
        <Row label="Sound for critical alerts" hint="Muted by default.">
          <div className="flex items-center gap-2">
            <button className="btn-ghost px-2 py-1 text-xs" onClick={playAlert}><Volume2 size={13} /> Test</button>
            <Toggle label="Sound notifications" on={s.sound} onChange={(sound) => set({ sound })} />
          </div>
        </Row>
      </Panel>

      <Panel title="Data source">
        <Row label="Source" hint={`Currently: ${source === 'backend' ? 'FastAPI backend' : source === 'local' ? 'in-browser simulation' : 'connecting'}`}>
          <Segmented label="Data source preference" value={s.sourcePref} onChange={(sourcePref) => { set({ sourcePref }); startEngine(sourcePref === 'local' ? 'local' : 'backend'); }}
            options={[{ value: 'auto', label: 'Auto' }, { value: 'backend', label: 'Backend' }, { value: 'local', label: 'Browser sim' }]} />
        </Row>
        <Row label="API URL" hint={test !== 'idle' && test !== 'busy' ? <span className={test === 'ok' ? 'text-ok' : 'text-crit'}>{testMsg}</span> : 'FastAPI base URL (REST + /ws/stream).'}>
          <div className="flex gap-2">
            <label htmlFor="api-url" className="sr-only">API URL</label>
            <input id="api-url" className="input w-64 font-mono text-xs" value={apiDraft} onChange={(e) => setApiDraft(e.target.value)} />
            <button className="btn-ghost" onClick={testApi} disabled={test === 'busy'}>
              {test === 'busy' ? <Loader2 size={15} className="animate-spin" /> : test === 'ok' ? <CheckCircle2 size={15} className="text-ok" /> : test === 'fail' ? <XCircle size={15} className="text-crit" /> : null} Test
            </button>
          </div>
        </Row>
        <Row label="Environment"><Segmented label="Environment" value={s.environment} onChange={(environment) => set({ environment })} options={[{ value: 'production', label: 'Production' }, { value: 'staging', label: 'Staging' }, { value: 'lab', label: 'Lab' }]} /></Row>
        <Row label="Network location" hint="Origin point for arcs on the threat globe.">
          <div className="flex flex-wrap gap-2">
            <input aria-label="Latitude" className="input w-20" value={geo.lat} onChange={(e) => setGeo({ ...geo, lat: e.target.value })} />
            <input aria-label="Longitude" className="input w-20" value={geo.lon} onChange={(e) => setGeo({ ...geo, lon: e.target.value })} />
            <input aria-label="Label" className="input w-40" value={geo.label} onChange={(e) => setGeo({ ...geo, label: e.target.value })} />
            <button className="btn-ghost" onClick={saveGeo}>Save</button>
          </div>
        </Row>
      </Panel>

      <Panel title="Layout">
        <Row label="Dashboard card order"><button className="btn-ghost" onClick={() => set({ dashboardOrder: DEFAULT_CARD_ORDER })}>Reset layout</button></Row>
        <Row label="Keyboard shortcuts"><button className="btn-ghost" onClick={() => useUi.getState().set({ shortcutsOpen: true })}>View shortcuts</button></Row>
      </Panel>
    </div>
  );
}
