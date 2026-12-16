import {
  ArrowRightLeft,
  Flame,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PACKET_KIND_META } from '@/config/status-meta';
import { CHOREOGRAPHY_SCENARIOS } from '@/services/simulation/scenarios';
import { useConsole } from '@/store/console-store';
import type { PacketKind } from '@/types/telemetry';

const PACKET_KINDS: PacketKind[] = ['gossip', 'raft', 'business', 'migration', 'fence'];

export function TopologyToolbar() {
  const {
    activeCluster,
    isReadOnly,
    isPaused,
    togglePaused,
    simSpeed,
    setSimSpeed,
    layers,
    toggleLayer,
    runScenario,
    setJoinNodeOpen,
    purgeRemoved,
  } = useConsole();

  const isLive = activeCluster.gateway.mode === 'live';
  const removedCount = activeCluster.nodes.filter((n) => n.status === 'REMOVED').length;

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
          机房
        </button>
      </div>

      {/* Right: Live choreography controls & playback */}
      <div className="flex flex-wrap items-center gap-1">
        {!isLive &&
          CHOREOGRAPHY_SCENARIOS.map((sc) => {
            const icon =
              sc.id === 'graceful-drain' ? (
                <ArrowRightLeft className="h-3.5 w-3.5" />
              ) : sc.id === 'crash-failover' ? (
                <Flame className="h-3.5 w-3.5" />
              ) : sc.id === 'join-node' ? (
                <Plus className="h-3.5 w-3.5" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              );
            const variant =
              sc.id === 'graceful-drain'
                ? 'warning'
                : sc.id === 'crash-failover'
                  ? 'danger'
                  : 'secondary';
            return (
              <Button
                key={sc.id}
                size="xs"
                variant={variant}
                disabled={isReadOnly}
                icon={icon}
                title={isReadOnly ? '只读模式下不可执行变更演练' : sc.description}
                onClick={() => runScenario(sc.id)}
              >
                {sc.shortLabel}
              </Button>
            );
          })}

        {!isLive && (
          <Button
            size="xs"
            variant="primary"
            disabled={isReadOnly}
            icon={<Zap className="h-3.5 w-3.5" />}
            onClick={() => setJoinNodeOpen(true)}
          >
            加入节点
          </Button>
        )}

        {!isLive && removedCount > 0 && (
          <Button
            size="xs"
            variant="ghost"
            disabled={isReadOnly}
            icon={<Trash2 className="h-3.5 w-3.5" />}
            onClick={purgeRemoved}
          >
            清理已移除 ({removedCount})
          </Button>
        )}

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
                  activeCluster.gateway.status === 'connected'
                    ? 'var(--status-up)'
                    : 'var(--status-leaving)',
              }}
            />
            {activeCluster.gateway.status === 'connected' ? '实时流已同步' : '正在同步网关'}
          </span>
        )}

        <div className="mx-0.5 h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

        <Button
          size="xs"
          variant="secondary"
          icon={isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          onClick={togglePaused}
          aria-label={isPaused ? '继续动态演绎' : '暂停动态演绎'}
        >
          {isPaused ? '继续' : '暂停'}
        </Button>

        {!isLive && (
          <select
            aria-label="动画播放倍速"
            value={simSpeed}
            onChange={(e) => setSimSpeed(Number(e.target.value))}
            className="font-mono-tabular h-7 rounded-md border px-2 text-[11px] outline-none"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <option value={0.5}>0.5x</option>
            <option value={1}>1.0x</option>
            <option value={1.75}>1.75x</option>
          </select>
        )}
      </div>
    </div>
  );
}
