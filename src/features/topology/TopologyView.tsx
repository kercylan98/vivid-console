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
          label="在线成员 / 机房"
          value={`${upNodes}/${totalNodes}`}
          subvalue={`${dataCenterCount} DC`}
          accent={upNodes === totalNodes ? 'var(--status-up)' : 'var(--status-leaving)'}
          icon={<Server className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label="Raft 多数派状态"
          value={quorumHealth(activeCluster) === null ? '未验证' : quorumHealth(activeCluster) ? '健康' : '失衡'}
          subvalue={`Term ${activeCluster.coordination.term}`}
          accent={quorumHealth(activeCluster) === null ? 'var(--text-muted)' : quorumHealth(activeCluster) ? 'var(--brand-gold)' : 'var(--status-error)'}
          icon={<Database className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label="虚拟 Actor"
          value={`${activeVAs}/${activeCluster.virtualActors.length}`}
          subvalue={migratingVAs > 0 ? `${migratingVAs} 迁徙中` : '归属稳定'}
          accent={migratingVAs > 0 ? 'var(--status-leaving)' : 'var(--text-primary)'}
          icon={<Box className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label="内部 Actor 处理"
          value={rateKnown ? formatCompactNumber(totalMsgPerSec) : '未观测'}
          subvalue={`内部 msg/s · ${internalProcessing(activeCluster).observed}/${activeCluster.nodes.length} 节点`}
          accent="var(--flow-business)"
          icon={<Activity className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label="存活 Actor 总数"
          value={formatCompactNumber(totalAliveActors)}
          subvalue={`Rev #${activeCluster.snapshotRevision}`}
          icon={<Cpu className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label="通讯动画"
          value={activeCluster.gateway.mode === 'live' ? activeCluster.telemetry?.trafficObservation === 'observed' ? '已观测' : '未观测' : activeCluster.packets.length}
          subvalue={activeCluster.gateway.mode === 'live' ? activeCluster.telemetry?.trafficObservation === 'observed' ? '请求 / 应答 / 连接事件' : '等待真实链路采样' : '等待真实数据'}
          accent="var(--flow-gossip)"
          icon={<Radio className="h-3.5 w-3.5" />}
        />
      </div>

      {activeCluster.gateway.mode === 'live' && (
        <p className="px-4 py-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          流光展示真实采集请求、应答与 Remoting 连接事件；红色中断表示失败，橙色表示断开。迁徙连线表示已验证的 Actor 归属变化。成员与选主变化显示在节点和事件中；Gossip / Raft 投票报文未逐边采集。
        </p>
      )}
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
            实时网关未连接 ({activeCluster.gateway.endpointUrl})：{activeCluster.gateway.lastError ?? '等待响应'}
          </span>
          <span className="font-mono-tabular text-[11px]">自动重试中…</span>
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
