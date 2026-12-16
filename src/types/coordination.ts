export type CoordinationRole = 'FOLLOWER' | 'CANDIDATE' | 'LEADER';

export type ReplacementPhase =
  | 'WAITING_ADMISSION'
  | 'WAITING_CATCHUP'
  | 'CHANGING'
  | 'COMPLETED'
  | 'STALE'
  | 'CANCELLED';

export interface CoordinationMemberEntry {
  nodeId: number;
  address: string;
  dataCenter: string;
  role: CoordinationRole | 'LEARNER';
  isVoter: boolean;
  matchIndex: number;
  online: boolean;
}

export interface CoordinationReplacementStatus {
  oldId: number;
  learnerId: number;
  revision: number;
  phase: ReplacementPhase;
}

/**
 * Mirrors Vivid CoordinationStatus + CoordinationConfiguration.
 */
export interface CoordinationState {
  enabled: boolean;
  term: number;
  leaderNodeId: number;
  commitIndex: number;
  appliedIndex: number;
  configurationVersion: number;
  joint: boolean;
  quorumHealthy: boolean;
  heartbeatIntervalMs: number;
  electionMinMs: number;
  electionMaxMs: number;
  members: CoordinationMemberEntry[];
  replacement: CoordinationReplacementStatus | null;
}

/**
 * Mirrors Vivid system.Cluster().Store(namespace) records.
 * Limits from store.mdx: 16 MiB total, 32,768 records, 1 MiB max value.
 */
export interface ClusterStoreRecord {
  namespace: string;
  key: string;
  value: string;
  revision: number;
  sizeBytes: number;
  updatedAt: number;
}
