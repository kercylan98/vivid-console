import { t } from '@/i18n/locale';
import { Pause, Play } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PACKET_KIND_META } from '@/config/status-meta';
import { useConsole } from '@/store/console-store';
import { streamObservation } from '@/utils/stream';
import type { PacketKind } from '@/types/telemetry';

const PACKET_KINDS: PacketKind[] = ['gossip', 'business', 'connection', 'telemetry', 'migration', 'raft', 'fence'];

export function TopologyToolbar() {
  const {
    activeCluster,
    isPaused,
    togglePaused,
    layers,
    toggleLayer,
  } = useConsole();

  const isLive = activeCluster.gateway.mode === 'live';

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-1.5 border-b px-3 py-1.5"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Left: Protocol flow layer toggles */}
      <div className="flex flex-wrap items-center gap-1">
        {PACKET_KINDS.map((kind) => {
          const meta = PACKET_KIND_META[kind];
          const active = layers[kind];
          return (
            <button
              key={kind}
              type="button"
              onClick={() => toggleLayer(kind)}
              title={meta.description}
              aria-pressed={active}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-opacity"
              style={{
                backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                borderColor: active ? 'var(--border-strong)' : 'var(--border-subtle)',
                color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                opacity: active ? 1 : 0.6,
              }}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: `var(${meta.colorVar})` }}
              />
              {meta.shortLabel}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => toggleLayer('showDataCenters')}
          className="h-7 rounded-md border px-2 text-[11px] transition-colors"
          style={{
            backgroundColor: layers.showDataCenters ? 'var(--bg-elevated)' : 'transparent',
            borderColor: 'var(--border-subtle)',
            color: layers.showDataCenters ? 'var(--text-primary)' : 'var(--text-muted)',
          }}
        >
           {t('机房分组')} </button>
      </div>

      {/* Right: Live choreography controls & playback */}
      <div className="flex flex-wrap items-center gap-1">
        {isLive && (
          <span
            className="font-mono-tabular hidden items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] md:inline-flex"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            title={activeCluster.gateway.endpointUrl}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor:
                  streamObservation(activeCluster.gateway).healthy
                    ? 'var(--status-up)'
                    : 'var(--status-leaving)',
              }}
            />
            {streamObservation(activeCluster.gateway).label}
          </span>
        )}

        <div className="mx-0.5 h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

        <Button
          size="xs"
          variant="secondary"
          icon={isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          onClick={togglePaused}
          aria-label={isPaused ? t('继续流光动画') : t('暂停流光动画')}
        >
          {isPaused ? t('继续') : t('暂停')}
        </Button>


      </div>
    </div>
  );
}
