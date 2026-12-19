import { create } from 'zustand';
import { api, type MonitorStatus } from './api';

/** Network monitoring on this computer: started and stopped by the API, controlled from here. */
interface MonitorState {
  status: MonitorStatus | null;
  busy: boolean;
  /** request that could not be completed, as opposed to a collector that failed */
  error: string | null;
  panelOpen: boolean;
  refresh: () => Promise<void>;
  run: () => Promise<void>;
  stop: () => Promise<void>;
  setPanel: (open: boolean) => void;
}

export const useMonitor = create<MonitorState>()((set, get) => {
  const act = async (call: () => Promise<MonitorStatus>) => {
    if (get().busy) return;
    set({ busy: true, error: null });
    try { set({ status: await call() }); } catch (e) { set({ error: (e as Error).message.replace(/^\d{3} /, '') }); }
    set({ busy: false });
  };
  return {
    status: null, busy: false, error: null, panelOpen: false,
    refresh: async () => {
      if (get().busy) return;
      try {
        const status = await api.monitor();
        if (!get().busy) set({ status });
      } catch { /* the connection banner reports an unreachable API */ }
    },
    run: () => act(api.startMonitor),
    stop: () => act(api.stopMonitor),
    setPanel: (panelOpen) => set({ panelOpen, error: null }),
  };
});
