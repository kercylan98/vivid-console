import { getLocale, t } from '@/i18n/locale';
import { hasNodeRate } from '@/utils/telemetry';
import {
  ArrowRightLeft,
  Lock,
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
  } = useConsole();

  const node = activeCluster.nodes.find((n) => n.id === selectedNodeId);
  if (!node) return null;

  const statusMeta = MEMBER_STATUS_META[node.status];
  const reachMeta = nodeReachabilityMeta(node, activeCluster.localNodeId);
  const coordMeta = COORDINATION_KIND_META[node.coordinationKind];
  const hostedActors = activeCluster.virtualActors.filter((va) => va.ownerNodeId === node.id);

  const canDrain = !isReadOnly && node.status === 'UP' && node.reachability !== 'UNREACHABLE';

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
          aria-label={t('关闭节点检视器')}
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
              <span>{node.status === 'LEAVING' ? t('正在排空虚拟 Actor 并重定向流量') : t('Gossip 视图收尾退出中')}</span>
              <span className="font-mono-tabular">{node.drainProgress == null ? t('进度未观测') : `${Math.round(node.drainProgress * 100)}%`}</span>
            </div>
            {node.drainProgress != null && (
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/20">
                <div
                  className="h-full rounded-full transition-all duration-150"
                  style={{ width: `${Math.round(node.drainProgress * 100)}%`, backgroundColor: 'var(--status-leaving)' }}
                />
              </div>
            )}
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
              <span> {t('会话封禁观测')} </span>
              <span className="font-mono-tabular">{node.fenceProgress == null ? t('未观测') : `${Math.round(node.fenceProgress * 100)}%`}</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed" style={{color: 'var(--text-secondary)'}}>
               {t('当前只确认网关探测失联。会话封禁由调用方对续约版本连续观察并经多数派复核后触发；框架未公开该观察窗口，无法提供统一倒计时。实际请求失败与恢复见事件记录。')} </p>
          </div>
        )}

        {/* Direct operational actions */}
        <div className="flex">
          <Button
            size="sm"
            variant="warning"
            disabled={!canDrain}
            icon={<ArrowRightLeft className="h-3.5 w-3.5" />}
            onClick={() => drainNode(node.id)}
          >
             {t('优雅排空退出')} </Button>
        </div>

        {/* Metadata table */}
        <div
          className="divide-y rounded-lg border"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <InfoRow label={t('声明机房 (DataCenter)')} value={node.dataCenter} mono />
          <InfoRow label={t('Vivid 运行时版本')} value={node.version} mono />
          <InfoRow label={t('启动加入时间')} value={formatRelativeTime(node.createdAt)} mono />
          <InfoRow label={t('成员版本 (Revision)')} value={`v${node.revision}`} mono />
          <InfoRow label={t('遥测请求 RTT / 种子')} value={`${node.remoting.rttMs} ms · ${node.isSeed ? 'Seed' : 'Peer'}`} mono />
        </div>

        {/* Remoting & Runtime metrics */}
        <div>
          <h4 className="mb-2 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
             {t('Remoting 与运行时负载')} </h4>
          <div className="grid grid-cols-2 gap-2">
            <StatBox label={t('内部 Actor 处理')} value={!hasNodeRate(node, activeCluster.gateway.mode === 'live', Date.now(), activeCluster.gateway.pollIntervalMs) ? t('未观测') : `${node.runtime.internalActorProcessedPerSec} msg/s`} />
            <StatBox label={t('存活 Actor')} value={String(node.runtime.aliveActors)} />
            <StatBox
              label={t('入/出站信封速率')}
              value={!hasNodeRate(node, activeCluster.gateway.mode === 'live', Date.now(), activeCluster.gateway.pollIntervalMs) ? t('未观测') : `${node.remoting.envelopsRecvPerSec}/${node.remoting.envelopsSentPerSec}/s`}
            />
            <StatBox
              label={t('Go 堆 / 资源限额')}
              value={`${node.runtime.memoryUsedMB} / ${node.runtime.memoryLimitMB || t('未知')} MiB`}
            />
            <StatBox label={t('累计发送流量')} value={formatBytes(node.remoting.bytesSentTotal)} />
            <StatBox label={t('待发队列 / 死信')} value={`${node.remoting.pendingEnvelops} / ${node.runtime.deathLettersTotal}`} />
          </div>
        </div>

        {activeCluster.gateway.mode === 'live' && (
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
             {t('采样：')} {node.runtime.sampledAt ? new Date(node.runtime.sampledAt).toLocaleTimeString(getLocale()) : t('未观测')}  {t('·\r\n            窗口')} {node.runtime.windowMs || '—'}  {t('ms。内部消息含采集开销；未观测的资源限制不推测为默认值。')} </p>
        )}
        {/* Hosted Virtual Actors */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
               {t('托管的虚拟 Actor (')} {hostedActors.length})
            </h4>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {node.hostsVirtualActors ? t('接受激活') : t('仅协调不托管')}
            </span>
          </div>

          {hostedActors.length === 0 ? (
            <div
              className="rounded-md border border-dashed px-3 py-4 text-center text-[11px]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
               {t('当前节点未托管活跃虚拟 Actor')} </div>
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
