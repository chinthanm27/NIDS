'use client';
import clsx from 'clsx';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { AssistantDock } from '@/components/assistant/AssistantChat';
import { InvestigationPanel } from '@/components/investigation/InvestigationPanel';
import { BootSequence } from '@/components/shell/BootSequence';
import { CommandPalette, ShortcutsModal } from '@/components/shell/CommandPalette';
import { MonitorPanel } from '@/components/shell/MonitorControl';
import { NAV } from '@/components/shell/nav';
import { NotificationCenter } from '@/components/shell/NotificationCenter';
import { ConnectionBanner, MobileNav, Sidebar, Topbar } from '@/components/shell/Shell';
import { startEngine } from '@/lib/realtime';
import { useData, useSettings, useUi } from '@/lib/store';

function useShortcuts() {
  const router = useRouter();
  useEffect(() => {
    let gPressed = 0;
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ui.set({ paletteOpen: !ui.paletteOpen }); return; }
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (Date.now() - gPressed < 900) {
        const item = NAV.find((n) => n.key === k);
        gPressed = 0;
        if (item) { router.push(item.href); return; }
      }
      if (k === 'g') { gPressed = Date.now(); return; }
      if (k === 'f') ui.set({ focusMode: !ui.focusMode });
      else if (k === 'p') useData.getState().setPaused(!useData.getState().paused);
      else if (k === '[') ui.set({ sidebarCollapsed: !ui.sidebarCollapsed });
      else if (k === '/') { e.preventDefault(); ui.set({ assistantOpen: true }); }
      else if (e.key === '?') ui.set({ shortcutsOpen: true });
      else if (e.key === 'Escape') ui.set({ assistantOpen: false, paletteOpen: false, notificationsOpen: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router]);
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { focusMode, socMode, introActive } = useUi();
  const paused = useData((s) => s.paused);
  useShortcuts();
  useEffect(() => {
    // settings must be hydrated before choosing the data source
    const go = () => startEngine();
    if (useSettings.persist.hasHydrated()) go();
    else return useSettings.persist.onFinishHydration(go);
  }, []);
  const chrome = !focusMode;
  return (
    <div className={clsx('flex min-h-screen', socMode && 'text-[15px]')}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-bg">Skip to content</a>
      {chrome && <Sidebar />}
      <div className="flex min-w-0 flex-1 flex-col">
        {chrome && <Topbar />}
        <ConnectionBanner />
        {paused && (
          <div role="status" className="border-b border-warn/30 bg-warn/10 px-6 py-1.5 text-center text-xs text-warn">
            Live stream paused — data shown is frozen. Press <b>P</b> or use the command palette to resume.
          </div>
        )}
        <main id="main" className={clsx('min-w-0 flex-1 px-4 pb-24 pt-6 md:px-8 md:pb-10', socMode && 'md:px-6')}>{!introActive && children}</main>
        {focusMode && (
          <button onClick={() => useUi.getState().set({ focusMode: false })} className="glass fixed left-1/2 top-3 z-40 -translate-x-1/2 rounded-full px-3 py-1 text-xs text-muted hover:text-fg">
            Focus mode · press F to exit
          </button>
        )}
      </div>
      {chrome && <MobileNav />}
      <CommandPalette />
      <NotificationCenter />
      <ShortcutsModal />
      <InvestigationPanel />
      <MonitorPanel />
      {!introActive && <AssistantDock />}
      <BootSequence />
    </div>
  );
}
