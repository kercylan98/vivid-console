import type { ClusterNode } from '@/types/cluster';
import type { ManagedCluster } from '@/types/console';
import type { MessageFlowPacket, PacketKind } from '@/types/telemetry';

let packetSeq = 1;

export function makePacket(
  kind: PacketKind,
  fromNodeId: string,
  toNodeId: string,
  label: string,
  opts?: { speed?: number; arcOffset?: number; actorId?: string; bytes?: number }
): MessageFlowPacket {
  const defaultSpeed: Record<PacketKind, number> = {
    gossip: 0.72,
    raft: 0.92,
    business: 0.85,
    migration: 0.34,
    fence: 0.65,
  };
  return {
    id: `pkt-${packetSeq++}`,
    kind,
    fromNodeId,
    toNodeId,
    progress: 0,
    speed: opts?.speed ?? defaultSpeed[kind],
    arcOffset: opts?.arcOffset ?? (packetSeq % 2 === 0 ? 22 : -22),
    label,
    actorId: opts?.actorId,
    bytes: opts?.bytes,
  };
}

function pickRandom<T>(items: T[]): T | undefined {
  if (items.length === 0) return undefined;
  return items[Math.floor(Math.random() * items.length)];
}

/**
 * Generates physically authentic Vivid communication packets for one simulation tick:
 * - Gossip Ping/Pong rotating across reachable peers and JOINING handshakes
 * - Raft leader heartbeat / AppendEntries to voters and learners
 * - Location-transparent business Tell/Ask routed strictly to healthy owners
 *   (redirecting traffic away from LEAVING/EXITING/UNREACHABLE nodes)
 * - Fence probes aimed at UNREACHABLE nodes
 */
export function emitTickPackets(cluster: ManagedCluster, dtSec: number): MessageFlowPacket[] {
  const emitted: MessageFlowPacket[] = [];
  const activeHealthy = cluster.nodes.filter(
    (n) => n.status === 'UP' && n.reachability === 'REACHABLE'
  );
  const seeds = activeHealthy.filter((n) => n.isSeed);

  // 1. JOINING handshake packets to seed nodes
  for (const joining of cluster.nodes.filter((n) => n.status === 'JOINING')) {
    if (Math.random() < dtSec * 3.2 && seeds.length > 0) {
      const seed = pickRandom(seeds);
      if (seed) {
        emitted.push(makePacket('gossip', joining.id, seed.id, 'JoinRequest', { speed: 0.95, arcOffset: 16 }));
        emitted.push(makePacket('gossip', seed.id, joining.id, 'JoinAck', { speed: 0.85, arcOffset: -18 }));
      }
    }
  }

  // 2. LEAVING / EXITING state gossip broadcasts so peers converge quickly
  for (const leaving of cluster.nodes.filter((n) => n.status === 'LEAVING' || n.status === 'EXITING')) {
    if (Math.random() < dtSec * 2.8 && activeHealthy.length > 0) {
      const peer = pickRandom(activeHealthy);
      if (peer) {
        emitted.push(
          makePacket('gossip', leaving.id, peer.id, `Gossip(${leaving.status})`, {
            speed: 0.82,
            arcOffset: 24,
          })
        );
      }
    }
  }

  // 3. Steady-state Gossip Ping/Pong across different DataCenters
  if (activeHealthy.length >= 2 && Math.random() < dtSec * 2.4) {
    const src = pickRandom(activeHealthy);
    const others = activeHealthy.filter((n) => n.id !== src?.id);
    const diffDc = others.filter((n) => n.dataCenter !== src?.dataCenter);
    const dst = pickRandom(diffDc.length > 0 ? diffDc : others);
    if (src && dst) {
      emitted.push(makePacket('gossip', src.id, dst.id, 'GossipPing', { arcOffset: 18 }));
    }
  }

  // 4. Raft Leader AppendEntries / Heartbeats to voters & learners
  const leader = activeHealthy.find((n) => n.coordinationKind === 'leader');
  if (leader && Math.random() < dtSec * 1.9) {
    const followers = cluster.nodes.filter(
      (n) =>
        n.id !== leader.id &&
        (n.coordinationKind === 'voter' || n.coordinationKind === 'learner') &&
        n.status !== 'REMOVED'
    );
    for (const follower of followers) {
      if (follower.reachability === 'REACHABLE' && follower.status === 'UP') {
        emitted.push(
          makePacket('raft', leader.id, follower.id, `AppendEntries #${cluster.coordination.commitIndex}`, {
            speed: 0.95,
            arcOffset: -14,
          })
        );
      } else {
        emitted.push(
          makePacket('fence', leader.id, follower.id, 'RaftHeartbeatTimeout', {
            speed: 0.65,
            arcOffset: 10,
          })
        );
      }
    }
  }

  // 5. Business Actor Tell / Ask routed to active Virtual Actor owners
  const routableActors = cluster.virtualActors.filter(
    (va) => va.status === 'ACTIVE' && va.ownerNodeId
  );
  if (activeHealthy.length >= 2 && routableActors.length > 0 && Math.random() < dtSec * 3.8) {
    const targetActor = pickRandom(routableActors);
    const owner = activeHealthy.find((n) => n.id === targetActor?.ownerNodeId);
    const callers = activeHealthy.filter((n) => n.id !== owner?.id);
    const caller = pickRandom(callers);
    if (caller && owner && targetActor) {
      const isAsk = Math.random() < 0.55;
      emitted.push(
        makePacket(
          'business',
          caller.id,
          owner.id,
          `${isAsk ? 'Ask' : 'Tell'}(${targetActor.id})`,
          {
            speed: 0.88,
            arcOffset: isAsk ? 28 : -28,
            actorId: targetActor.id,
            bytes: 180 + Math.round(Math.random() * 640),
          }
        )
      );
    }
  }

  // 6. Reachability timeout / fencing probes against UNREACHABLE nodes
  const unreachableNodes = cluster.nodes.filter(
    (n) => n.status === 'UP' && n.reachability === 'UNREACHABLE'
  );
  for (const dead of unreachableNodes) {
    if (Math.random() < dtSec * 2.5 && activeHealthy.length > 0) {
      const prober = leader ?? pickRandom(activeHealthy);
      if (prober) {
        emitted.push(
          makePacket('fence', prober.id, dead.id, 'ProbeTimeout / FenceCheck', {
            speed: 0.7,
            arcOffset: 0,
          })
        );
      }
    }
  }

  return emitted;
}

export function selectHealthyHostForVirtualActor(
  nodes: ClusterNode[],
  excludeNodeId: string,
  preferredDataCenter?: string
): ClusterNode | null {
  const candidates = nodes.filter(
    (n) =>
      n.id !== excludeNodeId &&
      n.status === 'UP' &&
      n.reachability === 'REACHABLE' &&
      n.hostsVirtualActors
  );
  if (candidates.length === 0) return null;

  if (preferredDataCenter) {
    const preferred = candidates.filter((n) => n.dataCenter === preferredDataCenter);
    if (preferred.length > 0) {
      return preferred[Math.floor(Math.random() * preferred.length)];
    }
  }

  // Prefer worker nodes with lighter load so Raft voters stay lean
  const workers = candidates.filter((n) => n.coordinationKind === 'worker');
  const pool = workers.length > 0 ? workers : candidates;
  return [...pool].sort((a, b) => a.runtime.aliveActors - b.runtime.aliveActors)[0];
}
