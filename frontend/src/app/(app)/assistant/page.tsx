'use client';
import { AssistantChat } from '@/components/assistant/AssistantChat';
import { PageHeader, SourceBadge } from '@/components/ui/primitives';

export default function AssistantPage() {
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader eyebrow="AI security assistant" title="Ask your network" description={<span className="inline-flex flex-wrap items-center gap-2">Answers are computed from the events, devices and anomalies in this console and always cite them. <SourceBadge /></span>} />
      <div className="panel h-[calc(100vh-260px)] min-h-[480px] overflow-hidden">
        <AssistantChat variant="page" />
      </div>
      <p className="mt-3 text-xs text-muted">
        The assistant runs locally on the data in this session — it does not send your network data to an external service, and it only knows what this console has observed.
      </p>
    </div>
  );
}
