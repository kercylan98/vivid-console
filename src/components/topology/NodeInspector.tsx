import { hasNodeRate } from '@/utils/telemetry';
import {
  ArrowRightLeft,
  Flame,
  Lock,
  RotateCcw,
  Send,
  Server,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  COORDINATION_KIND_META,
  MEMBER_STATUS_META,
  nodeReachabilityMeta,
  VIRTUAL_ACTOR_STATUS_META,
} from '@/config/status-meta';
import { useConsole } from '@/store/console-store';
import { formatBytes, formatRelativeTime, shortInstanceId } from '@/utils/format';

export function NodeInspector() {
  const {
    activeCluster,
    selectedNodeId,
    isReadOnly,
    setSelectedNodeId,
    drainNode,
    crashNode,
    recoverNode,
    invokeActor,
    migrateActor,
  } = useConsole();

  const node = activeCluster.nodes.find((n) => n.id === selectedNodeId);
  if (!node) return null;

  const statusMeta = MEMBER_STATUS_META[node.status];
  const reachMeta = nodeReachabilityMeta(node, activeCluster.localNodeId);
  const coordMeta = COORDINATION_KIND_META[node.coordinationKind];
  const hostedActors = activeCluster.virtualActors.filter((va) => va.ownerNodeId === node.id);

  const isLive = activeCluster.gateway.mode === 'live';
  const canDrain = !isReadOnly && node.status === 'UP' && node.reachability !== 'UNREACHABLE';
  const canCrash = !isReadOnly && !isLive && node.status === 'UP' && node.reachability !== 'UNREACHABLE';
  const canRecover = !isReadOnly && !isLive && (node.status === 'REMOVED' || node.reachability === 'UNREACHABLE');

  return (
    <aside
      className="flex h-full w-80 shrink-0 flex-col border-l lg:w-[340px]"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Header */}
      <header
        className="flex items-start justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 shrink-0" style={{ color: 'var(--brand-gold)' }} />
            <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {node.name}
            </h3>
          </div>
          <div className="font-mono-tabular mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {node.address} · {shortInstanceId(node.id)}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSelectedNodeId(null)}
          aria-label="关闭节点检视器"
          className="rounded p-1 hover:opacity-80"
          style={{ color: 'var(--text-muted)' }}
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5 text-xs">
        {/* Status & Role Badges */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={statusMeta.tone} dot pulse={node.status === 'LEAVING' || node.status === 'JOINING'} mono>
            {statusMeta.shortLabel}
          </Badge>
          <span title={reachMeta.description}>
            <Badge tone={reachMeta.tone} dot mono>
              {reachMeta.shortLabel}
            </Badge>
          </span>
          <Badge tone={coordMeta.tone}>{coordMeta.label}</Badge>
          {node.remoting.tlsEnabled && (
            <Badge tone="gold">
              <Lock className="h-2.5 w-2.5" />
              mTLS
            </Badge>
          )}
        </div>

        {/* Live transition progress bar when draining or fencing */}
        {(node.status === 'LEAVING' || node.status === 'EXITING') && (
          <div
            className="rounded-md border p-2.5"
            style={{
              backgroundColor: 'var(--status-leaving-bg)',
              borderColor: 'color-mix(in srgb, var(--status-leaving) 32%, transparent)',
            }}
          >
            <div className="flex items-center justify-between font-medium" style={{ color: 'var(--status-leaving)' }}>
              <span>{node.status === 'LEAVING' ? '正在排空虚拟 Actor 并重定向流量' : 'Gossip 视图收尾退出中'}</span>
              <span className="font-mono-tabular">{Math.round(node.drainProgress * 100)}%</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/20">
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{ width: `${Math.round(node.drainProgress * 100)}%`, backgroundColor: 'var(--status-leaving)' }}
              />
            </div>
          </div>
        )}

        {node.reachability === 'UNREACHABLE' && node.status === 'UP' && (
          <div
            className="rounded-md border p-2.5"
            style={{
              backgroundColor: 'var(--status-error-bg)',
              borderColor: 'color-mix(in srgb, var(--status-error) 35%, transparent)',
            }}
          >
            <div className="flex items-center justify-between font-medium" style={{ color: 'var(--status-error)' }}>
              <span>FailureTimeout 会话封禁倒计时</span>
              <span className="font-mono-tabular">{Math.round(node.fenceProgress * 100)}%</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/20">
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{ width: `${Math.round(node.fenceProgress * 100)}%`, backgroundColor: 'var(--status-error)' }}
              />
            </div>
          </div>
        )}

        {/* Direct operational actions */}
        <div className="grid grid-cols-2 gap-2">
          <Button
            size="sm"
            variant="warning"
            disabled={!canDrain}
            icon={<ArrowRightLeft className="h-3.5 w-3.5" />}
            onClick={() => drainNode(node.id)}
          >
            优雅排空退出
          </Button>
          <Button
            size="sm"
            variant="danger"
            disabled={!canCrash}
            icon={<Flame className="h-3.5 w-3.5" />}
            onClick={() => crashNode(node.id)}
          >
            模拟节点失联
          </Button>
          {canRecover && (
            <Button
              size="sm"
              variant="primary"
              className="col-span-2"
              icon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={() => recoverNode(node.id)}
            >
              重新上线加入集群
            </Button>
          )}
        </div>

        {/* Metadata table */}
        <div
          className="divide-y rounded-lg border"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <InfoRow label="声明机房 (DataCenter)" value={node.dataCenter} mono />
          <InfoRow label="Vivid 运行时版本" value={node.version} mono />
          <InfoRow label="启动加入时间" value={formatRelativeTime(node.createdAt)} mono />
          <InfoRow label="成员版本 (Revision)" value={`v${node.revision}`} mono />
          <InfoRow label="遥测请求 RTT / 种子" value={`${node.remoting.rttMs} ms · ${node.isSeed ? 'Seed' : 'Peer'}`} mono />
        </div>

        {/* Remoting & Runtime metrics */}
        <div>
          <h4 className="mb-2 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Remoting 与运行时负载
          </h4>
          <div className="grid grid-cols-2 gap-2">
            <StatBox label="内部 Actor 处理" value={!hasNodeRate(node, activeCluster.gateway.mode === 'live') ? '未观测' : `${node.runtime.internalActorProcessedPerSec} msg/s`} />
            <StatBox label="存活 Actor" value={String(node.runtime.aliveActors)} />
            <StatBox
              label="入/出站信封速率"
              value={!hasNodeRate(node, activeCluster.gateway.mode === 'live') ? '未观测' : `${node.remoting.envelopsRecvPerSec}/${node.remoting.envelopsSentPerSec}/s`}
            />
            <StatBox
              label="Go 堆 / 资源限额"
              value={`${node.runtime.memoryUsedMB} / ${node.runtime.memoryLimitMB || '未知'} MiB`}
            />
            <StatBox label="累计发送流量" value={formatBytes(node.remoting.bytesSentTotal)} />
            <StatBox label="待发队列 / 死信" value={`${node.remoting.pendingEnvelops} / ${node.runtime.deathLettersTotal}`} />
          </div>
        </div>

        {activeCluster.gateway.mode === 'live' && (
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            采样：{node.runtime.sampledAt ? new Date(node.runtime.sampledAt).toLocaleTimeString() : '未观测'} ·
            窗口 {node.runtime.windowMs || '—'} ms。内部消息含采集开销；未观测的资源限制不推测为默认值。
          </p>
        )}
        {/* Hosted Virtual Actors */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              托管的虚拟 Actor ({hostedActors.length})
            </h4>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {node.hostsVirtualActors ? '接受激活' : '仅协调不托管'}
            </span>
          </div>

          {hostedActors.length === 0 ? (
            <div
              className="rounded-md border border-dashed px-3 py-4 text-center text-[11px]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              当前节点未托管活跃虚拟 Actor
            </div>
          ) : (
            <div className="space-y-2">
              {hostedActors.map((va) => {
                const vaMeta = VIRTUAL_ACTOR_STATUS_META[va.status];
                return (
                  <div
                    key={va.id}
                    className="rounded-md border p-2.5"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                        {va.id}
                      </span>
                      <Badge tone={vaMeta.tone} mono>
                        Gen {va.generation}
                      </Badge>
                    </div>
                    <p className="mt-1 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {va.stateSummary}
                    </p>
                    <div className="mt-2 flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={isReadOnly || va.status !== 'ACTIVE'}
                        icon={<Send className="h-3 w-3" />}
                        onClick={() => invokeActor(va.id)}
                      >
                        触发 Ask
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={isReadOnly || va.status !== 'ACTIVE'}
                        icon={<ArrowRightLeft className="h-3 w-3" />}
                        onClick={() => migrateActor(va.id)}
                      >
                        迁徙至他节点
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2">
      <span style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span
        className={`truncate font-medium ${mono ? 'font-mono-tabular' : ''}`}
        style={{ color: 'var(--text-primary)' }}
      >
        {value}
      </span>
    </div>
  );
}

function StatBox({ label, value }: { label: string; value: string }) {
  return (
    <div
      className="rounded-md border px-2.5 py-2"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
        {label}
      </div>
      <div className="font-mono-tabular mt-0.5 truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
        {value}
      </div>
    </div>
  );
}
