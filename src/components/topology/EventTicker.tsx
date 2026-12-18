import { observationText } from '@/i18n/observation';
import { t } from '@/i18n/locale';
import { useState } from 'react';
import { ChevronDown, ChevronUp, Radio } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { EVENT_TYPE_LABEL, SEVERITY_TONE } from '@/config/status-meta';
import { useConsole } from '@/store/console-store';
import { formatTimeClock } from '@/utils/format';

export function EventTicker() {
  const { activeCluster } = useConsole();
  const [expanded, setExpanded] = useState(true);

  const latest = activeCluster.events.slice(0, expanded ? 6 : 1);

  return (
    <div
      className="shrink-0 border-t"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-1.5 text-left text-xs transition-colors hover:opacity-90"
        style={{ backgroundColor: 'var(--bg-elevated)' }}
      >
        <div className="flex items-center gap-2">
          <Radio className="h-3.5 w-3.5" style={{ color: 'var(--brand-gold)' }} />
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
             {t('EventStream 实时集群事件流')} </span>
          <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--text-muted)' }}>
            rev #{activeCluster.snapshotRevision} · {activeCluster.events.length}  {t('条记录')} </span>
        </div>
        <span style={{ color: 'var(--text-muted)' }}>
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </span>
      </button>

      <div className={`overflow-y-auto px-3.5 py-1.5 ${expanded ? 'max-h-36' : 'max-h-9'}`}>
        <ul className="space-y-1">
          {latest.map((evt) => (
            <li
              key={evt.id}
              className="flex items-center gap-2.5 text-[11.5px] leading-5"
            >
              <span className="font-mono-tabular shrink-0 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                {formatTimeClock(evt.timestamp)}
              </span>
              <span title={evt.type}><Badge tone={SEVERITY_TONE[evt.severity]} mono className="shrink-0">
                {EVENT_TYPE_LABEL[evt.type] ?? evt.type}
              </Badge></span>
              <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                {observationText(evt.summary)}
              </span>
              <span className="hidden truncate text-[11px] xl:inline" style={{ color: 'var(--text-muted)' }}>
                {observationText(evt.detail)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
