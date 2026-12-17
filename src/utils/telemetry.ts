import type { ManagedCluster } from '@/types/console';
import type { ClusterNode } from '@/types/cluster';

export function hasNodeRate(node: ClusterNode, live: boolean, now = Date.now(), refreshMs = 1600): boolean {
  if (!Number.isFinite(node.runtime.internalActorProcessedPerSec)) return false;
  if (!live) return true;
  return node.runtime.ratesKnown === true && typeof node.runtime.sampledAt === 'number'
    && node.runtime.sampledAt - now <= 5000
    && now - node.runtime.sampledAt <= Math.max(5000, (node.runtime.windowMs ?? 0) * 3, refreshMs * 2);
}

export function internalProcessing(cluster: ManagedCluster) {
  const candidates = cluster.nodes.filter(node => node.status !== 'REMOVED');
  const observed = candidates.filter((node) => hasNodeRate(node, cluster.gateway.mode === 'live', Date.now(), Math.max(10_000, cluster.gateway.pollIntervalMs ?? 5000)));
  return { value: observed.reduce((sum, node) => sum + node.runtime.internalActorProcessedPerSec, 0), observed: observed.length, expected: candidates.length };
}

export function quorumHealth(cluster: ManagedCluster, now = Date.now()): boolean | null {
  if (cluster.gateway.mode !== 'live') return cluster.coordination.quorumHealthy;
  const check = cluster.coordination.quorumCheck;
  if (!check || !Number.isFinite(check.validForMs) || check.validForMs <= 0 || !Number.isFinite(check.checkedAt) || now - check.checkedAt > check.validForMs || check.checkedAt - now > 5000) return null;
  if (check.term !== cluster.coordination.term) return null;
  if (check.state === 'available') return true;
  return check.state === 'unavailable' ? false : null;
}
