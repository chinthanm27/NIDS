'use client';
import { BellOff, CheckCheck, Trash2, Volume2, VolumeX } from 'lucide-react';
import { useMemo, useState } from 'react';
import { NotificationItem } from '@/components/shell/NotificationCenter';
import { EmptyState, PageHeader, Segmented } from '@/components/ui/primitives';
import { playAlert } from '@/lib/sound';
import { useData, useSettings, useUi } from '@/lib/store';

export default function Notifications() {
  const notifications = useData((s) => s.notifications);
  const markRead = useData((s) => s.markRead);
  const clear = useData((s) => s.clearNotifications);
  const openAnomaly = useUi((s) => s.openAnomaly);
  const { sound, set } = useSettings();
  const [filter, setFilter] = useState<'all' | 'unread' | 'critical'>('all');
  const list = useMemo(() => notifications.filter((n) => filter === 'all' || (filter === 'unread' ? !n.read : n.severity === 'critical')), [notifications, filter]);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader eyebrow="Inbox" title="Notifications" description="High and critical anomalies, plus system messages.">
        <button className="btn-ghost" onClick={() => { const next = !sound; set({ sound: next }); if (next) playAlert(); }} aria-pressed={sound}>
          {sound ? <Volume2 size={15} /> : <VolumeX size={15} />} Sound {sound ? 'on' : 'off'}
        </button>
      </PageHeader>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented label="Filter" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread' }, { value: 'critical', label: 'Critical' }]} />
        <button className="btn-ghost ml-auto py-1.5" onClick={() => markRead()}><CheckCheck size={14} /> Mark all read</button>
        <button className="btn-ghost py-1.5" onClick={clear} disabled={!notifications.length}><Trash2 size={14} /> Clear</button>
      </div>
      <div className="panel p-2">
        {list.length === 0 ? <EmptyState icon={BellOff} title="Nothing here" body="New high-severity findings will appear as they are detected." /> :
          list.map((n) => <NotificationItem key={n.id} n={n} onOpen={() => { markRead(n.id); if (n.anomalyId) openAnomaly(n.anomalyId); }} />)}
      </div>
    </div>
  );
}
