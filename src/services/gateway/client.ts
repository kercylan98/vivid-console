import type { ClusterStoreRecord } from '@/types/coordination';
import type { ManagedCluster, NewNodeInput } from '@/types/console';

/**
 * Clean abstraction separating Vivid Console UI from the underlying cluster transport.
 * Implementations can target either the built-in real-time simulation engine or a live
 * Go Vivid Admin HTTP/WebSocket gateway backed by pkg/clusteradmin + EventStream.
 */
export interface ClusterGatewayClient {
  fetchClusterSnapshot(cluster: ManagedCluster): Promise<Partial<ManagedCluster>>;
  drainNode(cluster: ManagedCluster, nodeId: string): Promise<void>;
  revokeOwnership(cluster: ManagedCluster, kind: string, name: string): Promise<void>;
  upsertStoreRecord(
    cluster: ManagedCluster,
    record: Pick<ClusterStoreRecord, 'namespace' | 'key' | 'value' | 'revision'>
  ): Promise<void>;
  deleteStoreRecord(
    cluster: ManagedCluster,
    namespace: string,
    key: string,
    expectedRevision: string
  ): Promise<void>;
  joinNode?(cluster: ManagedCluster, input: NewNodeInput): Promise<void>;
}
