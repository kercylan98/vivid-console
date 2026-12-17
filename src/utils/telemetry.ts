import type { ManagedCluster } from '@/types/console';
import type { ClusterNode } from '@/types/cluster';

export function hasNodeRate(node: ClusterNode, live: boolean, now = Date.now()): boolean {
  if (!Number.isFinite(node.runtime.internalActorProcessedPerSec)) return false;
  if (!live) return true;
  return node.runtime.ratesKnown === true && typeof node.runtime.sampledAt === 'number'
    && now - node.runtime.sampledAt <= Math.max(5000, (node.runtime.windowMs ?? 0) * 3);
}

export function internalProcessing(cluster: ManagedCluster) {
  const observed = cluster.nodes.filter((node) => hasNodeRate(node, cluster.gateway.mode === 'live'));
  return { value: observed.reduce((sum, node) => sum + node.runtime.internalActorProcessedPerSec, 0), observed: observed.length, expected: cluster.nodes.length };
}
