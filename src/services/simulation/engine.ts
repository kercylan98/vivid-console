import type { ClusterNode } from '@/types/cluster';
import type { ManagedCluster, NewNodeInput } from '@/types/console';
import type { ClusterEventItem, ClusterEventType, EventSeverity } from '@/types/telemetry';
import type { MigrationReason, VirtualActorFlight } from '@/types/virtual-actor';
import {
  emitTickPackets,
  makePacket,
  selectHealthyHostForVirtualActor,
} from './packet-emitter';

let seq = 100;
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${seq++}`;

export function pushEvent(
  events: ClusterEventItem[],
  payload: {
    type: ClusterEventType;
    severity: EventSeverity;
    sourceNode?: string;
    targetNode?: string;
    summary: string;
    detail: string;
  }
): ClusterEventItem[] {
  const entry: ClusterEventItem = {
    id: nextId('evt'),
    timestamp: Date.now(),
    ...payload,
  };
  return [entry, ...events].slice(0, 80);
}

function recomputeQuorum(cluster: ManagedCluster): ManagedCluster {
  const voters = cluster.coordination.members.filter((m) => m.isVoter);
  const onlineVoters = voters.filter((m) => {
    const node = cluster.nodes.find((n) => n.coordinationNodeId === m.nodeId);
    return node && node.status === 'UP' && node.reachability === 'REACHABLE';
  });

  const quorumSize = Math.floor(voters.length / 2) + 1;
  const quorumHealthy = onlineVoters.length >= quorumSize;

  let leaderNodeId = cluster.coordination.leaderNodeId;
  let term = cluster.coordination.term;
  let events = cluster.events;

  const currentLeaderOnline = onlineVoters.some((v) => v.nodeId === leaderNodeId);
  let nodes = cluster.nodes;

  if (!currentLeaderOnline && quorumHealthy && onlineVoters.length > 0) {
    const nextLeader = onlineVoters[0];
    leaderNodeId = nextLeader.nodeId;
    term += 1;
    const promotedNode = nodes.find((n) => n.coordinationNodeId === leaderNodeId);

    nodes = nodes.map((n) => {
      if (n.coordinationNodeId === leaderNodeId) {
        return { ...n, coordinationKind: 'leader' };
      }
      if (n.coordinationKind === 'leader') {
        return { ...n, coordinationKind: 'voter' };
      }
      return n;
    });

    events = pushEvent(events, {
      type: 'CoordinationRoleChangedEvent',
      severity: 'warning',
      sourceNode: promotedNode?.name,
      summary: `Raft 重新选主完成：${promotedNode?.name ?? `Node#${leaderNodeId}`} 当选 Term ${term} Leader`,
      detail: `多数派 ${onlineVoters.length}/${voters.length} 在线，协调存储恢复写入`,
    });
  }

  const members = cluster.coordination.members.map((m) => {
    const node = nodes.find((n) => n.coordinationNodeId === m.nodeId);
    const online = Boolean(node && node.status === 'UP' && node.reachability === 'REACHABLE');
    return {
      ...m,
      online,
      role: !m.isVoter
        ? ('LEARNER' as const)
        : m.nodeId === leaderNodeId && online
          ? ('LEADER' as const)
          : ('FOLLOWER' as const),
      matchIndex: online ? cluster.coordination.commitIndex : m.matchIndex,
    };
  });

  return {
    ...cluster,
    nodes,
    events,
    coordination: {
      ...cluster.coordination,
      term,
      leaderNodeId,
      quorumHealthy,
      members,
    },
  };
}

/**
 * Advances a single ManagedCluster by dtSec seconds.
 * Handles:
 *  - Packet motion & emission
 *  - JOINING -> UP handshake completion
 *  - LEAVING -> EXITING -> REMOVED graceful drain with live Virtual Actor evacuation
 *  - UNREACHABLE FailureTimeout countdown -> Session Fencing -> Raft Snapshot Failover
 *  - VirtualActorFlight progression & landing
 *  - Periodic metrics sampling
 */
export function stepClusterSimulation(
  cluster: ManagedCluster,
  dtSec: number,
  now: number
): ManagedCluster {
  if (cluster.gateway.mode === 'live') {
    return cluster;
  }

  let next: ManagedCluster = {
    ...cluster,
    nodes: cluster.nodes.map((n) => ({ ...n, remoting: { ...n.remoting }, runtime: { ...n.runtime } })),
    virtualActors: cluster.virtualActors.map((va) => ({ ...va })),
    activeFlights: cluster.activeFlights.map((f) => ({ ...f })),
    packets: cluster.packets
      .map((p) => ({ ...p, progress: p.progress + p.speed * dtSec }))
      .filter((p) => p.progress < 1),
    events: cluster.events,
    coordination: { ...cluster.coordination },
  };

  // 1. Advance active Virtual Actor migration / failover flights
  const remainingFlights: VirtualActorFlight[] = [];
  for (const flight of next.activeFlights) {
    flight.progress += dtSec * 0.38;
    if (flight.progress >= 1) {
      const dstNode = next.nodes.find((n) => n.id === flight.toNodeId);
      const srcNode = next.nodes.find((n) => n.id === flight.fromNodeId);
      const va = next.virtualActors.find((a) => a.id === flight.actorId);
      if (va && dstNode && dstNode.status === 'UP' && dstNode.reachability === 'REACHABLE') {
        va.status = 'ACTIVE';
        va.ownerNodeId = dstNode.id;
        va.targetNodeId = null;
        va.generation = flight.nextGeneration;
        va.lastActiveAt = now;
        if (!va.visitedDataCenters.includes(dstNode.dataCenter)) {
          va.visitedDataCenters = [...va.visitedDataCenters, dstNode.dataCenter];
        }
        dstNode.runtime.aliveActors += 1;

        // Commit generation bump into Raft coordination
        next.coordination.commitIndex += 1;
        next.coordination.appliedIndex = next.coordination.commitIndex;

        next.events = pushEvent(next.events, {
          type: flight.reason === 'failover' ? 'VirtualActorFailoverEvent' : 'VirtualActorMigratedEvent',
          severity: flight.reason === 'failover' ? 'warning' : 'success',
          sourceNode: srcNode?.name,
          targetNode: dstNode.name,
          summary:
            flight.reason === 'failover'
              ? `${va.id} 会话封禁后由 ${dstNode.name} 接管复活 (Gen ${flight.previousGeneration} → ${flight.nextGeneration})`
              : `${va.id} 已安全迁徙至 ${dstNode.name} (Gen ${flight.previousGeneration} → ${flight.nextGeneration})`,
          detail: `OnRestoreVirtualState 恢复 ${flight.snapshotBytes} B 快照 · 原因=${flight.reason}`,
        });
      }
    } else {
      remainingFlights.push(flight);
    }
  }
  next.activeFlights = remainingFlights;

  // 2. Progress node lifecycle state machines
  for (const node of next.nodes) {
    // JOINING -> UP after ~2.4 seconds
    if (node.status === 'JOINING' && now - node.createdAt > 2400) {
      node.status = 'UP';
      node.reachability = 'REACHABLE';
      node.revision += 1;
      next.snapshotRevision += 1;
      next.events = pushEvent(next.events, {
        type: 'ClusterMembersChangedEvent',
        severity: 'success',
        sourceNode: node.name,
        summary: `节点 ${node.name} (${node.dataCenter}) 加入完成并进入 UP`,
        detail: `实例 ${node.id} 通过种子核实，已纳入 Gossip 视图与虚拟 Actor 候选池`,
      });
    }

    // LEAVING -> EXITING -> REMOVED graceful drain
    if (node.status === 'LEAVING') {
      const stillOwned = next.virtualActors.filter(
        (va) => va.ownerNodeId === node.id && va.status === 'ACTIVE'
      );
      for (const va of stillOwned) {
        const target = selectHealthyHostForVirtualActor(next.nodes, node.id, va.preferredDataCenter);
        if (target) {
          va.status = 'MIGRATING';
          va.targetNodeId = target.id;
          const nextGen = va.generation + 1;
          next.activeFlights.push({
            id: nextId('flt'),
            actorId: va.id,
            kind: va.kind,
            name: va.name,
            fromNodeId: node.id,
            toNodeId: target.id,
            reason: 'drain',
            previousGeneration: va.generation,
            nextGeneration: nextGen,
            snapshotBytes: va.snapshotBytes,
            progress: 0,
            startedAt: now,
          });
          next.packets.push(
            makePacket('migration', node.id, target.id, `Drain(${va.id})`, {
              speed: 0.38,
              arcOffset: 34,
              actorId: va.id,
              bytes: va.snapshotBytes,
            })
          );
          node.runtime.aliveActors = Math.max(4, node.runtime.aliveActors - 1);
        }
      }

      const inFlightFromNode = next.activeFlights.some((f) => f.fromNodeId === node.id);
      node.drainProgress = Math.min(1, node.drainProgress + dtSec * (inFlightFromNode ? 0.22 : 0.45));
      node.runtime.internalActorProcessedPerSec = Math.max(0, Math.round(node.runtime.internalActorProcessedPerSec * (1 - dtSec * 0.6)));

      if (node.drainProgress >= 0.72 && !inFlightFromNode) {
        node.status = 'EXITING';
        node.revision += 1;
        next.snapshotRevision += 1;
        next.events = pushEvent(next.events, {
          type: 'ClusterMembersChangedEvent',
          severity: 'warning',
          sourceNode: node.name,
          summary: `节点 ${node.name} 虚拟 Actor 排空完毕，推进至 EXITING`,
          detail: '本地成员视图稳定采样中，准备关闭 Remoting 连接',
        });
      }
    } else if (node.status === 'EXITING') {
      node.drainProgress = Math.min(1, node.drainProgress + dtSec * 0.36);
      if (node.drainProgress >= 1) {
        node.status = 'REMOVED';
        node.reachability = 'UNKNOWN';
        node.removedAt = now;
        node.revision += 1;
        node.runtime.aliveActors = 0;
        node.runtime.internalActorProcessedPerSec = 0;
        node.remoting.inboundConnections = 0;
        node.remoting.outboundConnections = 0;
        next.snapshotRevision += 1;
        next.events = pushEvent(next.events, {
          type: 'RemotingConnectionClosedEvent',
          severity: 'info',
          sourceNode: node.name,
          summary: `节点 ${node.name} 完成优雅退出并标记为 REMOVED`,
          detail: '退出记录将按 MemberRetention 策略自动清理',
        });
      }
    }

    // UNREACHABLE crash -> FailureTimeout countdown -> Session Fencing & Snapshot Takeover
    if (node.status === 'UP' && node.reachability === 'UNREACHABLE') {
      const affected = next.virtualActors.filter(
        (va) => va.ownerNodeId === node.id && (va.status === 'ACTIVE' || va.status === 'FENCING')
      );
      if (affected.length > 0 && next.coordination.quorumHealthy) {
        for (const va of affected) {
          va.status = 'FENCING';
        }
        node.fenceProgress = Math.min(1, node.fenceProgress + dtSec * 0.26);
        if (node.fenceProgress >= 1) {
          const leaderNode = next.nodes.find((n) => n.coordinationKind === 'leader');
          for (const va of affected) {
            const target = selectHealthyHostForVirtualActor(next.nodes, node.id, va.preferredDataCenter);
            if (target) {
              va.status = 'MIGRATING';
              va.targetNodeId = target.id;
              const nextGen = va.generation + 1;
              const originId = leaderNode?.id ?? node.id;
              next.activeFlights.push({
                id: nextId('flt'),
                actorId: va.id,
                kind: va.kind,
                name: va.name,
                fromNodeId: originId,
                toNodeId: target.id,
                reason: 'failover',
                previousGeneration: va.generation,
                nextGeneration: nextGen,
                snapshotBytes: va.snapshotBytes,
                progress: 0,
                startedAt: now,
              });
              next.packets.push(
                makePacket('migration', originId, target.id, `Failover(${va.id} Gen ${nextGen})`, {
                  speed: 0.38,
                  arcOffset: -36,
                  actorId: va.id,
                  bytes: va.snapshotBytes,
                })
              );
            }
          }
          next.events = pushEvent(next.events, {
            type: 'VirtualActorFailoverEvent',
            severity: 'error',
            sourceNode: node.name,
            summary: `节点 ${node.name} 会话已由多数派封禁，正在从 Raft 快照异地接管 ${affected.length} 个虚拟 Actor`,
            detail: `FailureTimeout 窗口已过，旧会话永久封禁，禁止原节点脏写`,
          });
        }
      }
    }

    // Subtle realistic telemetry oscillation on UP reachable nodes
    if (node.status === 'UP' && node.reachability === 'REACHABLE') {
      const jitter = (Math.random() - 0.5) * 0.08;
      node.runtime.internalActorProcessedPerSec = Math.max(40, Math.round(node.runtime.internalActorProcessedPerSec * (1 + jitter)));
      node.remoting.envelopsSentPerSec = Math.max(20, Math.round(node.runtime.internalActorProcessedPerSec * 0.58));
      node.remoting.envelopsRecvPerSec = Math.max(20, Math.round(node.runtime.internalActorProcessedPerSec * 0.55));
      node.remoting.bytesSentTotal += Math.round(node.remoting.envelopsSentPerSec * 410 * dtSec);
      node.remoting.bytesRecvTotal += Math.round(node.remoting.envelopsRecvPerSec * 395 * dtSec);
      node.runtime.cpuPercent = Math.min(92, Math.max(4, Math.round((node.runtime.cpuPercent ?? 0) + (Math.random() - 0.5) * 3)));
    }
  }

  // 3. Advance Raft commit index when quorum is healthy
  if (next.coordination.quorumHealthy && Math.random() < dtSec * 1.4) {
    next.coordination.commitIndex += Math.floor(1 + Math.random() * 3);
    next.coordination.appliedIndex = next.coordination.commitIndex;
  }

  // 4. Emit new communication packets (capped at 48 simultaneous packets for silky readability)
  const freshPackets = emitTickPackets(next, dtSec);
  next.packets = [...next.packets, ...freshPackets].slice(-48);

  // 5. Append metrics sample roughly every 2 seconds
  const lastSample = next.metricsHistory[next.metricsHistory.length - 1];
  if (!lastSample || now - lastSample.timestamp >= 2000) {
    const totalMsg = next.nodes.reduce((sum, n) => sum + n.runtime.internalActorProcessedPerSec, 0);
    const totalEnv = next.nodes.reduce((sum, n) => sum + n.remoting.envelopsSentPerSec, 0);
    const totalActors = next.nodes.reduce((sum, n) => sum + n.runtime.aliveActors, 0);
    const pending = next.nodes.reduce((sum, n) => sum + n.remoting.pendingEnvelops, 0);
    const healthyNodes = next.nodes.filter((n) => n.status === 'UP' && n.reachability === 'REACHABLE');
    const avgRtt =
      healthyNodes.length > 0
        ? healthyNodes.reduce((s, n) => s + n.remoting.rttMs, 0) / healthyNodes.length
        : 0;

    next.metricsHistory = [
      ...next.metricsHistory.slice(-29),
      {
        timestamp: now,
        internalActorProcessedPerSec: totalMsg,
        remotingEnvelopsPerSec: totalEnv,
        remotingBytesPerSec: totalEnv * 410,
        aliveActors: totalActors,
        pendingEnvelops: pending,
        deathLettersDelta: next.nodes.some((n) => n.reachability === 'UNREACHABLE') ? 2 : 0,
        coordinationLatencyMs: Number((avgRtt * 0.25 + 2.4).toFixed(1)),
      },
    ];
  }

  return recomputeQuorum(next);
}

/**
 * Imperative operational mutations invoked by user controls or scenario buttons.
 */
export function startGracefulDrain(cluster: ManagedCluster, nodeId: string): ManagedCluster {
  const target = cluster.nodes.find((n) => n.id === nodeId);
  if (!target || target.status !== 'UP') return cluster;

  const nodes = cluster.nodes.map((n) =>
    n.id === nodeId
      ? { ...n, status: 'LEAVING' as const, drainProgress: 0.04, revision: n.revision + 1 }
      : n
  );

  const events = pushEvent(cluster.events, {
    type: 'ClusterMembersChangedEvent',
    severity: 'warning',
    sourceNode: target.name,
    summary: `触发优雅排空：${target.name} 进入 LEAVING，流量重定向并开始迁出虚拟 Actor`,
    detail: `clusteradmin.DrainVirtualActors() 已关闭新激活准入，正在释放归属`,
  });

  return recomputeQuorum({
    ...cluster,
    snapshotRevision: cluster.snapshotRevision + 1,
    nodes,
    events,
  });
}

export function simulateNodeCrash(cluster: ManagedCluster, nodeId: string): ManagedCluster {
  const target = cluster.nodes.find((n) => n.id === nodeId);
  if (!target || target.status === 'REMOVED' || target.reachability === 'UNREACHABLE') {
    return cluster;
  }

  const nodes = cluster.nodes.map((n) =>
    n.id === nodeId
      ? {
          ...n,
          reachability: 'UNREACHABLE' as const,
          fenceProgress: 0.05,
          runtime: { ...n.runtime, internalActorProcessedPerSec: 0, cpuPercent: 0 },
          remoting: { ...n.remoting, envelopsSentPerSec: 0, envelopsRecvPerSec: 0 },
        }
      : n
  );

  const events = pushEvent(cluster.events, {
    type: 'ClusterReachabilityChangedEvent',
    severity: 'error',
    sourceNode: target.name,
    summary: `节点 ${target.name} 失联 (UNREACHABLE)！Gossip 保持 UP，进入 FailureTimeout 观察`,
    detail: '直接往返探测超时 · 协调层多数派将在 FailureTimeout 窗口后封禁会话并按快照接管',
  });

  return recomputeQuorum({
    ...cluster,
    snapshotRevision: cluster.snapshotRevision + 1,
    nodes,
    events,
  });
}

export function recoverNodeConnection(cluster: ManagedCluster, nodeId: string): ManagedCluster {
  const target = cluster.nodes.find((n) => n.id === nodeId);
  if (!target) return cluster;

  const nodes = cluster.nodes.map((n) =>
    n.id === nodeId
      ? {
          ...n,
          status: 'JOINING' as const,
          reachability: 'UNKNOWN' as const,
          drainProgress: 0,
          fenceProgress: 0,
          createdAt: Date.now(),
          removedAt: undefined,
          revision: n.revision + 1,
          runtime: { ...n.runtime, internalActorProcessedPerSec: 260, aliveActors: Math.max(12, n.runtime.aliveActors) },
        }
      : n
  );

  const events = pushEvent(cluster.events, {
    type: 'ClusterMembersChangedEvent',
    severity: 'info',
    sourceNode: target.name,
    summary: `节点 ${target.name} 重新上线并向种子发起 JOINING 核实`,
    detail: '同地址新实例将自动替换旧成员记录，虚拟 Actor 按新会话恢复托管',
  });

  return recomputeQuorum({
    ...cluster,
    snapshotRevision: cluster.snapshotRevision + 1,
    nodes,
    events,
  });
}

export function joinNewWorkerNode(cluster: ManagedCluster, input: NewNodeInput): ManagedCluster {
  const now = Date.now();
  const newNode: ClusterNode = {
    id: `inst-${input.name.slice(0, 8)}-${Math.random().toString(16).slice(2, 6)}`,
    name: input.name,
    address: input.address,
    dataCenter: input.dataCenter,
    version: input.version || 'dev',
    isSeed: input.isSeed,
    status: 'JOINING',
    reachability: 'UNKNOWN',
    revision: 1,
    coordinationKind: 'worker',
    hostsVirtualActors: input.hostsVirtualActors,
    drainProgress: 0,
    fenceProgress: 0,
    createdAt: now,
    remoting: {
      inboundConnections: 1,
      outboundConnections: 2,
      envelopsSentPerSec: 140,
      envelopsRecvPerSec: 132,
      pendingEnvelops: 0,
      bytesSentTotal: 120_000,
      bytesRecvTotal: 114_000,
      rttMs: 8 + Math.round(Math.random() * 28),
      tlsEnabled: cluster.gateway.tlsVerified,
    },
    runtime: {
      aliveActors: 24,
      internalActorProcessedPerSec: 260,
      mailboxPausedCount: 0,
      deathLettersTotal: 0,
      cpuPercent: 12,
      memoryUsedMB: 96,
      memoryLimitMB: 2048,
    },
  };

  const events = pushEvent(cluster.events, {
    type: 'ClusterMembersChangedEvent',
    severity: 'info',
    sourceNode: newNode.name,
    summary: `新节点 ${newNode.name} (${newNode.dataCenter}) 发起集群加入`,
    detail: `广告地址 ${newNode.address} · 正在向种子节点完成 Remoting 握手`,
  });

  return {
    ...cluster,
    snapshotRevision: cluster.snapshotRevision + 1,
    nodes: [...cluster.nodes, newNode],
    events,
  };
}

export function triggerManualMigration(
  cluster: ManagedCluster,
  actorId: string,
  reason: MigrationReason = 'rebalance',
  explicitTargetNodeId?: string
): ManagedCluster {
  const actor = cluster.virtualActors.find((va) => va.id === actorId);
  if (!actor || actor.status === 'MIGRATING') return cluster;

  const fromNode = cluster.nodes.find((n) => n.id === actor.ownerNodeId);
  const target =
    (explicitTargetNodeId
      ? cluster.nodes.find(
          (n) =>
            n.id === explicitTargetNodeId &&
            n.status === 'UP' &&
            n.reachability === 'REACHABLE' &&
            n.hostsVirtualActors
        )
      : null) ??
    selectHealthyHostForVirtualActor(cluster.nodes, actor.ownerNodeId ?? '', undefined);

  if (!target) return cluster;

  const originId =
    fromNode?.id ??
    cluster.nodes.find((n) => n.coordinationKind === 'leader')?.id ??
    target.id;

  const nextGen = actor.generation + 1;
  const flight: VirtualActorFlight = {
    id: nextId('flt'),
    actorId: actor.id,
    kind: actor.kind,
    name: actor.name,
    fromNodeId: originId,
    toNodeId: target.id,
    reason,
    previousGeneration: actor.generation,
    nextGeneration: nextGen,
    snapshotBytes: actor.snapshotBytes,
    progress: 0,
    startedAt: Date.now(),
  };

  const virtualActors = cluster.virtualActors.map((va) =>
    va.id === actor.id
      ? { ...va, status: 'MIGRATING' as const, targetNodeId: target.id }
      : va
  );

  const packet = makePacket('migration', originId, target.id, `${reason === 'rebalance' ? 'Rebalance' : 'Activate'}(${actor.id})`, {
    speed: 0.38,
    arcOffset: 30,
    actorId: actor.id,
    bytes: actor.snapshotBytes,
  });

  const events = pushEvent(cluster.events, {
    type: 'VirtualActorMigratedEvent',
    severity: 'info',
    sourceNode: fromNode?.name ?? 'Passivated',
    targetNode: target.name,
    summary: `启动虚拟 Actor ${actor.id} 迁徙：${fromNode?.name ?? '钝化池'} → ${target.name}`,
    detail: `排空邮箱并转移 ${actor.snapshotBytes} B 业务快照 (目标代次 Gen ${nextGen})`,
  });

  return {
    ...cluster,
    virtualActors,
    activeFlights: [...cluster.activeFlights, flight],
    packets: [...cluster.packets, packet],
    events,
  };
}

export function invokeVirtualActorCall(cluster: ManagedCluster, actorId: string): ManagedCluster {
  const actor = cluster.virtualActors.find((va) => va.id === actorId);
  if (!actor) return cluster;

  // Passivated actor activates on demand!
  if (actor.status === 'PASSIVATED' || !actor.ownerNodeId) {
    return triggerManualMigration(cluster, actor.id, 'rebalance');
  }

  const owner = cluster.nodes.find((n) => n.id === actor.ownerNodeId);
  const callers = cluster.nodes.filter(
    (n) => n.id !== owner?.id && n.status === 'UP' && n.reachability === 'REACHABLE'
  );
  const caller = callers[Math.floor(Math.random() * callers.length)] ?? owner;
  if (!owner || !caller) return cluster;

  const packets = [
    ...cluster.packets,
    makePacket('business', caller.id, owner.id, `Ask(${actor.id})`, {
      speed: 0.92,
      arcOffset: 24,
      actorId: actor.id,
      bytes: 256,
    }),
    makePacket('business', owner.id, caller.id, `Reply(Gen ${actor.generation})`, {
      speed: 0.78,
      arcOffset: -24,
      actorId: actor.id,
      bytes: 192,
    }),
  ];

  const virtualActors = cluster.virtualActors.map((va) =>
    va.id === actor.id
      ? { ...va, messageCount: va.messageCount + 1, lastActiveAt: Date.now() }
      : va
  );

  return { ...cluster, virtualActors, packets };
}

export function purgeRemovedNodes(cluster: ManagedCluster): ManagedCluster {
  const removed = cluster.nodes.filter((n) => n.status === 'REMOVED');
  if (removed.length === 0) return cluster;
  return {
    ...cluster,
    nodes: cluster.nodes.filter((n) => n.status !== 'REMOVED'),
    events: pushEvent(cluster.events, {
      type: 'ClusterMembersChangedEvent',
      severity: 'info',
      summary: `已回收 ${removed.length} 条 REMOVED 过期成员记录`,
      detail: removed.map((n) => n.name).join(', '),
    }),
  };
}

export function promoteLearnerToVoter(cluster: ManagedCluster, nodeId: number): ManagedCluster {
  const entry = cluster.coordination.members.find((m) => m.nodeId === nodeId && !m.isVoter);
  if (!entry) return cluster;

  const members = cluster.coordination.members.map((m) =>
    m.nodeId === nodeId ? { ...m, isVoter: true, role: 'FOLLOWER' as const } : m
  );
  const nodes = cluster.nodes.map((n) =>
    n.coordinationNodeId === nodeId ? { ...n, coordinationKind: 'voter' as const } : n
  );

  return recomputeQuorum({
    ...cluster,
    nodes,
    coordination: {
      ...cluster.coordination,
      configurationVersion: cluster.coordination.configurationVersion + 1,
      commitIndex: cluster.coordination.commitIndex + 1,
      appliedIndex: cluster.coordination.commitIndex + 1,
      members,
    },
    events: pushEvent(cluster.events, {
      type: 'CoordinationRoleChangedEvent',
      severity: 'success',
      sourceNode: entry.address,
      summary: `Coordination NodeID=${nodeId} 已通过 ChangeMembers 晋升为 Voter`,
      detail: `配置版本升级至 v${cluster.coordination.configurationVersion + 1}`,
    }),
  });
}

export function upsertClusterStoreKey(
  cluster: ManagedCluster,
  namespace: string,
  key: string,
  value: string
): ManagedCluster {
  const existing = cluster.storeRecords.find((r) => r.namespace === namespace && r.key === key);
  const sizeBytes = new TextEncoder().encode(value).length;
  const now = Date.now();

  const revision = `simulation:${Number(existing?.revision.split(':')[1] ?? 0) + 1}`;
  const nextRecords = existing
    ? cluster.storeRecords.map((r) =>
        r.namespace === namespace && r.key === key
          ? { ...r, value, revision, sizeBytes, updatedAt: now }
          : r
      )
    : [
        { namespace, key, value, revision, sizeBytes, updatedAt: now },
        ...cluster.storeRecords,
      ];

  const leader = cluster.nodes.find((n) => n.coordinationKind === 'leader');
  const followers = cluster.nodes.filter(
    (n) => (n.coordinationKind === 'voter' || n.coordinationKind === 'learner') && n.id !== leader?.id
  );
  const raftBurst = leader
    ? followers.map((f) =>
        makePacket('raft', leader.id, f.id, `StoreCAS(${namespace}/${key})`, {
          speed: 1.0,
          arcOffset: -16,
        })
      )
    : [];

  return {
    ...cluster,
    storeRecords: nextRecords,
    packets: [...cluster.packets, ...raftBurst],
    coordination: {
      ...cluster.coordination,
      commitIndex: cluster.coordination.commitIndex + 1,
      appliedIndex: cluster.coordination.commitIndex + 1,
    },
    events: pushEvent(cluster.events, {
      type: 'ClusterStoreUpdatedEvent',
      severity: 'success',
      sourceNode: leader?.name,
      summary: `${existing ? 'CAS 更新' : '创建'} 共享存储：${namespace}/${key} (rev=${revision})`,
      detail: `强一致写入已获 Raft 多数派提交 (${sizeBytes} B)`,
    }),
  };
}

export function deleteClusterStoreKey(
  cluster: ManagedCluster,
  namespace: string,
  key: string
): ManagedCluster {
  return {
    ...cluster,
    storeRecords: cluster.storeRecords.filter((r) => !(r.namespace === namespace && r.key === key)),
    coordination: {
      ...cluster.coordination,
      commitIndex: cluster.coordination.commitIndex + 1,
      appliedIndex: cluster.coordination.commitIndex + 1,
    },
    events: pushEvent(cluster.events, {
      type: 'ClusterStoreUpdatedEvent',
      severity: 'warning',
      summary: `条件删除共享存储：${namespace}/${key}`,
      detail: 'Delete(expectedRevision) 经 Raft 多数派提交生效',
    }),
  };
}
