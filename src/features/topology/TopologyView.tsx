import { observationText } from '@/i18n/observation';
import { t } from '@/i18n/locale';
import { internalProcessing, quorumHealth } from '@/utils/telemetry';
import { Activity, Box, Cpu, Database, Radio, Server } from 'lucide-react';
import { EventTicker } from '@/components/topology/EventTicker';
import { NodeInspector } from '@/components/topology/NodeInspector';
import { TopologyCanvas } from '@/components/topology/TopologyCanvas';
import { TopologyLegend } from '@/components/topology/TopologyLegend';
import { TopologyToolbar } from '@/components/topology/TopologyToolbar';
import { MetricChip } from '@/components/ui/MetricChip';
import { useConsole } from '@/store/console-store';
import { formatCompactNumber } from '@/utils/format';

export function TopologyView() {
  const { activeCluster } = useConsole();

  const upNodes = activeCluster.nodes.filter((n) => n.status === 'UP' && n.reachability !== 'UNREACHABLE').length;
  const totalNodes = activeCluster.nodes.length;
  const dataCenterCount = new Set(activeCluster.nodes.map((n) => n.dataCenter)).size;
  const activeVAs = activeCluster.virtualActors.filter((va) => va.status === 'ACTIVE').length;
  const migratingVAs = activeCluster.activeFlights.length;
  const totalMsgPerSec = internalProcessing(activeCluster).value;
  const rateKnown = internalProcessing(activeCluster).observed > 0;
  const totalAliveActors = activeCluster.nodes.reduce((sum, n) => sum + n.runtime.aliveActors, 0);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Precision single-row instrument telemetry strip */}
      <div
        className="grid shrink-0 grid-cols-2 border-b sm:grid-cols-3 xl:grid-cols-6"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <MetricChip
          label={t('在线成员 / 机房')}
          value={`${upNodes}/${totalNodes}`}
          subvalue={`${dataCenterCount} DC`}
          accent={upNodes === totalNodes ? 'var(--status-up)' : 'var(--status-leaving)'}
          icon={<Server className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label={t('Raft 多数派状态')}
          value={quorumHealth(activeCluster) === null ? t('未验证') : quorumHealth(activeCluster) ? t('健康') : t('失衡')}
          subvalue={`Term ${activeCluster.coordination.term}`}
          accent={quorumHealth(activeCluster) === null ? 'var(--text-muted)' : quorumHealth(activeCluster) ? 'var(--brand-gold)' : 'var(--status-error)'}
          icon={<Database className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label={t('虚拟 Actor')}
          value={`${activeVAs}/${activeCluster.virtualActors.length}`}
          subvalue={migratingVAs > 0 ? t('{0} 迁徙中', migratingVAs) : t('归属稳定')}
          accent={migratingVAs > 0 ? 'var(--status-leaving)' : 'var(--text-primary)'}
          icon={<Box className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label={t('内部 Actor 处理')}
          value={rateKnown ? formatCompactNumber(totalMsgPerSec) : t('未观测')}
          subvalue={t('内部 msg/s · {0}/{1} 节点', internalProcessing(activeCluster).observed, activeCluster.nodes.length)}
          accent="var(--flow-business)"
          icon={<Activity className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label={t('存活 Actor 总数')}
          value={formatCompactNumber(totalAliveActors)}
          subvalue={`Rev #${activeCluster.snapshotRevision}`}
          icon={<Cpu className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label={t('通讯动画')}
          value={activeCluster.gateway.mode === 'live' ? activeCluster.telemetry?.trafficObservation === 'observed' ? t('已观测') : t('未观测') : activeCluster.packets.length}
          subvalue={activeCluster.gateway.mode === 'live' ? activeCluster.telemetry?.trafficObservation === 'observed' ? t('Gossip / 业务 / 连接事件') : t('等待真实链路采样') : t('等待真实数据')}
          accent="var(--flow-gossip)"
          icon={<Radio className="h-3.5 w-3.5" />}
        />
      </div>

      {activeCluster.gateway.mode === 'live' && (
        <p className="px-4 py-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
           {t('连线表示最近 10 秒观测到的通信路径，不代表完整 TCP 连接表。机房圆只表示分组；流光方向表示消息方向，连接事件表示建连方向。采集请求默认隐藏，可在图层中开启。Raft 投票报文尚未逐边采集。')} </p>
      )}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
        <span style={{ color: 'var(--flow-gossip)' }}> {t('Gossip 近 10 秒上报')} {activeCluster.telemetry?.gossip?.reportingNodes ?? 0}/{activeCluster.nodes.length}  {t('节点')} </span>
        {(activeCluster.telemetry?.gossip?.dropped ?? 0) > 0 && <span style={{ color: 'var(--status-leaving)' }}> {t('观测额度丢弃')} {activeCluster.telemetry?.gossip?.dropped}  {t('次')} </span>}
        <span> {t('采集观察节点：')} {activeCluster.nodes.find(node => node.id === activeCluster.localNodeId)?.name ?? t('等待确认')}</span>
        <span> {t('发送表示交给发送通道，不等于对端收到；缺少连线表示本窗口未观测')} </span>
      </div>
      {/* Layer toggles + choreography controls */}
      <TopologyToolbar />

      {activeCluster.gateway.mode === 'live' && activeCluster.gateway.status === 'disconnected' && (
        <div
          className="flex shrink-0 items-center justify-between border-b px-4 py-1.5 text-xs"
          style={{
            backgroundColor: 'var(--status-error-bg)',
            borderColor: 'color-mix(in srgb, var(--status-error) 32%, transparent)',
            color: 'var(--status-error)',
          }}
        >
          <span>
             {t('实时网关未连接 (')} {activeCluster.gateway.endpointUrl})：{observationText(activeCluster.gateway.lastError ?? t('等待响应'))}
          </span>
          <span className="font-mono-tabular text-[11px]"> {t('自动重试中…')} </span>
        </div>
      )}

      {/* Center hero canvas + contextual right inspector */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative min-w-0 flex-1">
          <TopologyCanvas />
          <TopologyLegend />
        </div>
        <NodeInspector />
      </div>

      {/* Collapsible bottom EventStream drawer */}
      <EventTicker />
    </div>
  );
}
