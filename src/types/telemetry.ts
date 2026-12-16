export type PacketKind = 'gossip' | 'raft' | 'business' | 'migration' | 'fence';

/**
 * Directed communication packet rendered on the live topology canvas.
 */
export interface MessageFlowPacket {
  id: string;
  kind: PacketKind;
  fromNodeId: string;
  toNodeId: string;
  /** Normalized progress along the curved edge (0..1) */
  progress: number;
  /** Progress units per second */
  speed: number;
  /** Curvature offset to prevent overlapping bidirectional packets */
  arcOffset: number;
  label: string;
  actorId?: string;
  bytes?: number;
}

export type ClusterEventType =
  | 'ClusterMembersChangedEvent'
  | 'ClusterReachabilityChangedEvent'
  | 'VirtualActorMigratedEvent'
  | 'VirtualActorFailoverEvent'
  | 'CoordinationRoleChangedEvent'
  | 'RemotingConnectionClosedEvent'
  | 'ClusterStoreUpdatedEvent';

export type EventSeverity = 'info' | 'success' | 'warning' | 'error';

export interface ClusterEventItem {
  id: string;
  timestamp: number;
  type: ClusterEventType;
  severity: EventSeverity;
  sourceNode?: string;
  targetNode?: string;
  summary: string;
  detail: string;
}

/**
 * Time-series point aligned with github.com/kercylan98/vivid/pkg/metrics.
 */
export interface MetricSample {
  timestamp: number;
  messagesPerSec: number;
  remotingEnvelopsPerSec: number;
  remotingBytesPerSec: number;
  aliveActors: number;
  pendingEnvelops: number;
  deathLettersDelta: number;
  coordinationLatencyMs: number;
}
