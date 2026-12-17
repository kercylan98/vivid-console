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
  matchIndex: number | null;
  online: boolean | null;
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
export interface CoordinationTransition {
 previousTerm: number;
 term: number;
 previousLeaderNodeId: number;
 leaderNodeId: number;
 previousRole: string;
 role: string;
 observedAt: number;
}

export interface CoordinationState {
 localNodeId?: number;
 localRole?: CoordinationRole;
 lastTransition?: CoordinationTransition;
  enabled: boolean;
  term: number;
  leaderNodeId: number;
  commitIndex: number;
  appliedIndex: number;
  configurationVersion: number;
  joint: boolean;
  quorumHealthy: boolean | null;
  quorumCheck?: { state: string; checkedAt: number; validForMs: number; term: number; index: number; error?: string };
  heartbeatIntervalMs: number | null;
  electionMinMs: number | null;
  electionMaxMs: number | null;
  members: CoordinationMemberEntry[];
  replacement: CoordinationReplacementStatus | null;
}

/**
 * Mirrors Vivid system.Cluster().Store(namespace) records.
 * Only tracked records are included; this list is not a cluster-wide capacity snapshot.
 */
export interface ClusterStoreRecord {
  namespace: string;
  key: string;
  value: string;
  revision: string;
  sizeBytes: number;
  updatedAt: number;
}
