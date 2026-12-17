/**
 * Mirrors github.com/kercylan98/vivid ClusterMemberStatus.
 */
export type ClusterMemberStatus =
  | 'NONE'
  | 'JOINING'
  | 'UP'
  | 'LEAVING'
  | 'EXITING'
  | 'REMOVED';

/**
 * Mirrors github.com/kercylan98/vivid ClusterReachability.
 */
export type ClusterReachability = 'UNKNOWN' | 'REACHABLE' | 'UNREACHABLE';

export type NodeCoordinationKind = 'leader' | 'voter' | 'learner' | 'worker';

export interface NodeRemotingStats {
  inboundConnections: number;
  outboundConnections: number;
  envelopsSentPerSec: number;
  envelopsRecvPerSec: number;
  pendingEnvelops: number;
  bytesSentTotal: number;
  bytesRecvTotal: number;
  rttMs: number;
  tlsEnabled: boolean;
}

export interface NodeRuntimeStats {
  sampledAt?: number;
  windowMs?: number;
  ratesKnown?: boolean;
  businessRequestsPerSec?: number | null;
  businessScope?: string;
  admissionRejectedPerSec?: number | null;
  aliveActors: number;
  internalActorProcessedPerSec: number;
  mailboxPausedCount: number;
  deathLettersTotal: number;
  cpuPercent: number | null;
  memoryUsedMB: number;
  memoryLimitMB: number;
}

/**
 * General-purpose Vivid cluster member model extending ClusterMember
 * with coordination role, remoting metrics, and lifecycle transition telemetry.
 */
export interface ClusterNode {
  /** Unique per-boot instance ID (Vivid ClusterMember.ID) */
  id: string;
  /** Human-readable node label */
  name: string;
  /** Remoting advertise address (host:port) */
  address: string;
  /** Declared Vivid DataCenter label (WithActorSystemClusterDataCenter) */
  dataCenter: string;
  /** Vivid runtime version reported by node */
  version: string;
  /** Whether this node is a configured seed entry */
  isSeed: boolean;
  /** Gossip lifecycle status */
  status: ClusterMemberStatus;
  /** Local direct round-trip observation */
  reachability: ClusterReachability;
  /** Gossip state revision */
  revision: number;
  /** Coordination role in cluster (worker = non-coordination business host) */
  coordinationKind: NodeCoordinationKind;
  /** Stable coordination NodeID if part of Raft group */
  coordinationNodeId?: number;
  /** Whether VirtualActorProvider is registered on this node */
  hostsVirtualActors: boolean;
  /** Observed drain progress 0..1; null when runtime does not expose it */
  drainProgress: number | null;
  /** Observed session fencing progress; null when no caller-specific observation exists */
  fenceProgress: number | null;
  /** Created timestamp (epoch ms) */
  createdAt: number;
  /** Timestamp when node entered REMOVED for MemberRetention reaping */
  removedAt?: number;
  remoting: NodeRemotingStats;
  runtime: NodeRuntimeStats;
}
