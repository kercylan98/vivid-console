export type VirtualActorStatus = 'UNKNOWN' | 'ACTIVE' | 'MIGRATING' | 'FENCING' | 'PASSIVATED';

export type MigrationReason = 'drain' | 'rebalance' | 'failover';

/**
 * Mirrors Vivid VirtualRef(kind, name) + VirtualActivation + OnRestoreVirtualState.
 */
export interface VirtualActorRecord {
  /** True only when business state/count was observed, independently of ownership. */
  stateObserved?: boolean;
  /** Canonical key: `${kind}/${name}` */
  id: string;
  kind: string;
  name: string;
  status: VirtualActorStatus;
  /** Current owner node instance ID (empty when passivated) */
  ownerNodeId: string | null;
  /** Destination node ID while migrating */
  targetNodeId?: string | null;
  /** Monotonic activation generation committed by Raft coordination */
  generation: number;
  /** Persisted snapshot payload size; admission limits belong to the cluster configuration. */
  snapshotBytes: number;
  /** Total messages handled across generations */
  messageCount: number;
  /** Preferred DataCenter configured in VirtualActorRoutingOptions */
  preferredDataCenter?: string;
  /** Cloud / DC history visited across migrations */
  visitedDataCenters: string[];
  /** Human-readable business state preview */
  stateSummary: string;
  lastActiveAt: number;
}

/**
 * Active animated migration / failover flight between two nodes.
 */
export interface VirtualActorFlight {
  id: string;
  actorId: string;
  kind: string;
  name: string;
  fromNodeId: string;
  toNodeId: string;
  reason: MigrationReason;
  previousGeneration: number;
  nextGeneration: number;
  snapshotBytes: number;
  /** Normalized flight progress 0..1 */
  progress: number;
  startedAt: number;
}
