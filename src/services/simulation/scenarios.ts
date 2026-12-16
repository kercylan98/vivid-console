import { STANDARD_NODE_PROFILES } from '@/config/node-presets';
import type { ManagedCluster } from '@/types/console';
import {
  joinNewWorkerNode,
  simulateNodeCrash,
  startGracefulDrain,
  triggerManualMigration,
} from './engine';

export type ScenarioId = 'graceful-drain' | 'crash-failover' | 'join-node' | 'rebalance-wave';

export interface ScenarioDescriptor {
  id: ScenarioId;
  label: string;
  shortLabel: string;
  description: string;
}

export const CHOREOGRAPHY_SCENARIOS: ScenarioDescriptor[] = [
  {
    id: 'graceful-drain',
    label: '优雅排空退出',
    shortLabel: '排空退出',
    description: '选定一个活跃 Worker 进入 LEAVING，观察虚拟 Actor 迁出与业务消息流重定向',
  },
  {
    id: 'crash-failover',
    label: '节点失联接管',
    shortLabel: '失联接管',
    description: '模拟节点连接中断 (UNREACHABLE)，观察探测超时、会话封禁与快照跨节点恢复',
  },
  {
    id: 'join-node',
    label: '新节点加入',
    shortLabel: '节点加入',
    description: '向当前集群接入一台新节点并演示向 Seed 握手核实进入 UP',
  },
  {
    id: 'rebalance-wave',
    label: '虚拟体再平衡',
    shortLabel: '再平衡',
    description: '触发活跃虚拟 Actor 跨节点平滑迁徙并更新激活代次',
  },
];

let profileCursor = 0;

export function executeScenario(cluster: ManagedCluster, scenarioId: ScenarioId): ManagedCluster {
  const upWorkersWithActors = cluster.nodes.filter(
    (n) =>
      n.status === 'UP' &&
      n.reachability === 'REACHABLE' &&
      n.coordinationKind === 'worker' &&
      cluster.virtualActors.some((va) => va.ownerNodeId === n.id && va.status === 'ACTIVE')
  );
  const upWorkers = cluster.nodes.filter(
    (n) => n.status === 'UP' && n.reachability === 'REACHABLE' && n.coordinationKind === 'worker'
  );

  if (scenarioId === 'graceful-drain') {
    const victim = upWorkersWithActors[0] ?? upWorkers[0];
    if (!victim) return cluster;
    return startGracefulDrain(cluster, victim.id);
  }

  if (scenarioId === 'crash-failover') {
    const victim = upWorkersWithActors[upWorkersWithActors.length - 1] ?? upWorkers[0];
    if (!victim) return cluster;
    return simulateNodeCrash(cluster, victim.id);
  }

  if (scenarioId === 'join-node') {
    const profile = STANDARD_NODE_PROFILES[profileCursor % STANDARD_NODE_PROFILES.length];
    profileCursor += 1;
    const suffix = Math.floor(10 + Math.random() * 89);
    return joinNewWorkerNode(cluster, {
      ...profile.defaults,
      name: `${profile.defaults.name.replace(/-\d+$/, '')}-${suffix}`,
      address: `10.16.${1 + (profileCursor % 4)}.${suffix}:9100`,
    });
  }

  if (scenarioId === 'rebalance-wave') {
    const active = cluster.virtualActors.find((va) => va.status === 'ACTIVE');
    if (!active) return cluster;
    return triggerManualMigration(cluster, active.id, 'rebalance');
  }

  return cluster;
}
