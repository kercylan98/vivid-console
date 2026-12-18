export type PacketKind = 'gossip' | 'raft' | 'business' | 'telemetry' | 'migration' | 'fence' | 'connection';

export interface FlowVisual {
  /** Handed to a sender; no peer receipt is implied. */
  dispatchOnly?: boolean;
  label?: string;
  outcome?: 'ok' | 'failed' | 'closed';
  oneShot?: boolean;
  count?: number;
  /** Measured aggregation window; playback stops when this bounded window expires. */
  windowMs?: number;
}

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
  | 'NodeLifecycleChangedEvent'
  | 'NodeReachabilityChangedEvent'
  | 'RemotingConnectionFailedEvent'
  | 'RemotingEnvelopSendFailedEvent'
  | 'RemotingInboundConnectionEstablishedEvent'
  | 'RemotingOutboundConnectionEstablishedEvent'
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
  source?: 'node_counters';
  windowStart?: number;
  windowEnd?: number;
  sampledNodes?: number;
  expectedNodes?: number;
  rateSampledNodes?: number;
  businessRequestsPerSec?: number | null;
  businessScope?: string;
  admissionRejectedPerSec?: number | null;
  timestamp: number;
  internalActorProcessedPerSec: number;
  remotingEnvelopsPerSec: number;
  remotingBytesPerSec: number;
  aliveActors: number;
  pendingEnvelops: number;
  deathLettersDelta: number;
  coordinationLatencyMs: number | null;
}

export interface TelemetryObservation {
  gossip?: { enabledNodes: number; reportingNodes: number; expectedNodes: number; dropped: number };
  enabled: boolean;
  intervalMs: number;
  deploymentWorkloadEnabled: boolean;
  trafficObservation: 'unknown' | 'observed' | 'no_observed_traffic';
}
