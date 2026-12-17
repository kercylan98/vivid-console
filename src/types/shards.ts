/** clusteradmin 的只读观测模型。字段保持 Go 管理工具的原始命名，版本不能充当授权。 */
export interface ShardReplica {
  ID: number;
  Address: string;
  DataCenter: string;
  Voter: boolean;
}

export interface ShardDescriptor {
  ID: number;
  Group: string;
  PrimaryDataCenter: string;
  MinDataCenters: number;
  InitialReplicas: ShardReplica[];
  Local: boolean;
}

export interface ShardRequestMetrics {
  Completed: number;
  Succeeded: number;
  Conflict: number;
  NotLeader: number;
  Capacity: number;
  Timeout: number;
  Unknown: number;
  Invalid: number;
  Unavailable: number;
  Duration: number;
  MaxDuration: number;
}

export interface ShardObservation {
  Group: string;
  ObservedAt: string;
  Status: {
    NodeID: number;
    Role: number;
    Term: number;
    Leader: number;
    Commit: number;
    Applied: number;
    ConfigurationVersion: number;
    Joint: boolean;
  };
  LastIndex: number;
  BaseIndex: number;
  QueuedOperations: number;
  QueuedBytes: number;
  PendingBytes: number;
  PendingReads: number;
  PendingExecutions: number;
  Capacity: {
    SharedBytes: number;
    SharedEntries: number;
    CoordinationBytes: number;
    CoordinationEntries: number;
    Limits: { Bytes: number; Entries: number; ValueBytes: number; ActorStateBytes: number };
  };
  Replicas: (ShardReplica & {
    OutgoingVoter: boolean;
    Learner: boolean;
    Bootstrapping: boolean;
    Match: number;
    MatchKnown: boolean;
    SnapshotRequired: boolean;
  })[];
  Requests: { Read: ShardRequestMetrics; Write: ShardRequestMetrics; Validate: ShardRequestMetrics };
  Error: string;
}

export interface ShardDetail {
  observation: ShardObservation;
  configuration: {
    Stable: { Version: number; Voters: number[]; Learners: number[] };
    Pending: unknown;
    Replacement: { OldID: number; LearnerID: number; Revision: number; Phase: number } | null;
  };
  configurationError: string;
  scope: 'gateway-local';
}

export interface ShardCheck { Group: string; State: 'available' | 'unavailable' | 'unknown'; CheckedAt: string; Term: number; Index: number; Error: string }

export interface ShardDirectory { shards: ShardDescriptor[]; auditConfigured: boolean; scope: 'gateway-local' }
export type ShardAction = 'prepare' | 'add' | 'change' | 'replace';

export interface ShardActionBody {
  group?: string;
  nodeId?: number;
  address?: string;
  dataCenter?: string;
  expectedVersion?: number;
  voters?: number[];
  learners?: number[];
  oldId?: number;
  learnerId?: number;
  expectedRevision?: number;
  cancel?: boolean;
}

export interface ShardActionResult { outcome: 'accepted'; result: unknown; auditConfigured: boolean }
