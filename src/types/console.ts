import type { ClusterNode } from './cluster';
import type { ClusterStoreRecord, CoordinationState } from './coordination';
import type { ClusterEventItem, MessageFlowPacket, MetricSample, PacketKind } from './telemetry';
import type { VirtualActorFlight, VirtualActorRecord } from './virtual-actor';

export type ConsoleViewId =
  | 'topology'
  | 'fleet'
  | 'nodes'
  | 'virtual-actors'
  | 'coordination'
  | 'metrics'
  | 'users';

export type ThemeMode = 'dark' | 'light';

export type ClusterConnectionMode = 'live';

export type ClusterAccessMode = 'admin' | 'readonly';

export type ClusterConnectionStatus =
  | 'connected'
  | 'connecting'
  | 'reconnecting'
  | 'disconnected';

export interface GatewayConfig {
  mode: ClusterConnectionMode;
  accessMode: ClusterAccessMode;
  status: ClusterConnectionStatus;
  endpointUrl: string;
  wsUrl: string;
  authToken?: string;
  tlsVerified: boolean;
  pollIntervalMs: number;
  lastError?: string;
  authenticationRequired?: boolean;
  lastSyncedAt?: number;
  flowStatus?: FlowStreamStatus;
  lastFlowAt?: number;
}

export type FlowStreamStatus = 'waiting' | 'observed' | 'no_observed_traffic' | 'unknown' | 'stale' | 'disabled';

export interface ClusterSettings {
  gossipIntervalMs: number;
  probeTimeoutMs: number;
  reachabilityTtlMs: number;
  memberRetentionMs: number;
  rebalanceIntervalMs: number;
  failureTimeoutMs: number;
}

export interface ManagedCluster {
  telemetry?: import('./telemetry').TelemetryObservation;
  id: string;
  /** Vivid WithActorSystemClusterName */
  name: string;
  displayName: string;
  description: string;
  displayNameZh?: string;
  descriptionZh?: string;
  environment: 'production' | 'staging' | 'development';
  gateway: GatewayConfig;
  settings: ClusterSettings;
  /** 当前 Admin Gateway 所在节点的启动实例 ID，仅用于标记本机。 */
  localNodeId?: string;
  snapshotRevision: number;
  nodes: ClusterNode[];
  virtualActors: VirtualActorRecord[];
  activeFlights: VirtualActorFlight[];
  packets: MessageFlowPacket[];
  coordination: CoordinationState;
  storeRecords: ClusterStoreRecord[];
  events: ClusterEventItem[];
  metricsHistory: MetricSample[];
}

export type LayerVisibility = Record<PacketKind, boolean> & {
  showDataCenters: boolean;
  showAddresses: boolean;
};

export interface NewClusterInput {
  name: string;
  displayName: string;
  description: string;
  environment: ManagedCluster['environment'];
  mode: ClusterConnectionMode;
  accessMode: ClusterAccessMode;
  endpointUrl: string;
  wsUrl?: string;
  authToken?: string;
}

export interface NewNodeInput {
  name: string;
  address: string;
  dataCenter: string;
  version: string;
  isSeed: boolean;
  hostsVirtualActors: boolean;
}
