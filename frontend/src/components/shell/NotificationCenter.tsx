'use client';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { BellOff, CheckCheck, X } from 'lucide-react';
import Link from 'next/link';
import { EmptyState, SeverityBadge } from '@/components/ui/primitives';
import { fmtAgo } from '@/lib/format';
import { useData, useUi } from '@/lib/store';
import type { AppNotification } from '@/lib/types';

export function NotificationItem({ n, onOpen }: { n: AppNotification; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className={clsx('flex w-full gap-3 rounded-xl px-3 py-3 text-left transition hover:bg-line/5', !n.read && 'bg-accent/[0.04]')}>
      <span className={clsx('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-accent')} aria-label={n.read ? undefined : 'Unread'} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          {n.severity !== 'info' && <SeverityBadge severity={n.severity} />}
          <span className="truncate text-sm">{n.title}</span>
        </span>
        <span className="mt-0.5 block truncate text-xs text-muted">{n.body}</span>
      </span>
      <span className="shrink-0 font-mono text-[10px] text-muted">{fmtAgo(n.ts)}</span>
    </button>
  );
}

export function NotificationCenter() {
  const { notificationsOpen, set, openAnomaly } = useUi();
  const notifications = useData((s) => s.notifications);
  const markRead = useData((s) => s.markRead);
  const close = () => set({ notificationsOpen: false });
  return (
    <AnimatePresence>
      {notificationsOpen && (
        <>
          <motion.div className="fixed inset-0 z-[60] bg-bg/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
          <motion.aside role="dialog" aria-label="Notifications" initial={{ x: 24, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 24, opacity: 0 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="glass fixed right-3 top-3 z-[61] flex max-h-[calc(100vh-24px)] w-[min(400px,calc(100vw-24px))] flex-col rounded-2xl">
            <header className="flex items-center justify-between border-b border-line/10 px-4 py-3">
              <h2 className="font-display">Notifications</h2>
              <div className="flex gap-1">
                <button className="btn-ghost px-2 py-1 text-xs" onClick={() => markRead()}><CheckCheck size={14} /> Mark all read</button>
                <button className="rounded-lg p-1.5 text-muted hover:bg-line/10" onClick={close} aria-label="Close notifications"><X size={16} /></button>
              </div>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {notifications.length === 0 ? <EmptyState icon={BellOff} title="You're all caught up" body="High and critical anomalies will appear here." /> :
                notifications.slice(0, 40).map((n) => (
                  <NotificationItem key={n.id} n={n} onOpen={() => { markRead(n.id); if (n.anomalyId) { openAnomaly(n.anomalyId); close(); } }} />
                ))}
            </div>
            <Link href="/notifications" onClick={close} className="border-t border-line/10 px-4 py-3 text-center text-sm text-accent hover:underline">View all notifications</Link>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
