import type { ClusterStoreRecord } from '@/types/coordination';
import type { ManagedCluster } from '@/types/console';
import type { ClusterGatewayClient } from './client';
import type { ShardAction, ShardActionBody, ShardActionResult, ShardCheck, ShardDescriptor, ShardDetail, ShardDirectory } from '@/types/shards';
import type {
  GatewayAuthMeResponse,
  GatewayHealthResponse,
  GatewaySnapshotResponse,
} from './protocol';

function buildHeaders(authToken?: string, json = false): HeadersInit {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (json) headers['Content-Type'] = 'application/json';
  if (authToken?.trim()) {
    headers.Authorization = `Bearer ${authToken.trim()}`;
  }
  return headers;
}

function cleanBase(url: string): string {
  return url.trim().replace(/\/$/, '');
}

async function storeResponseError(response: Response, action: string): Promise<Error> {
  const problem = await response.json().catch(() => null) as { error?: string; outcome?: string } | null;
  if (problem?.outcome === 'unknown') {
    return new Error('写入结果未知，请先读取核对，不要直接重试');
  }
  return new Error(problem?.error ?? `${action}失败: HTTP ${response.status}`);
}

/**
 * Production HTTP adapter implementing Vivid Admin Gateway Protocol v1.
 * Enforces client-side read-only guards and passes Bearer tokens cleanly.
 */
export class LiveVividGatewayAdapter implements ClusterGatewayClient {
  private async shardRequest<T>(cluster: ManagedCluster, path: string, body?: ShardActionBody): Promise<T> {
    if (cluster.gateway.mode !== 'live') throw new Error('仅支持真实网关的分片观测或管理');
    if (body && cluster.gateway.accessMode === 'readonly') throw new Error('当前网关为只读模式');
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(`${cleanBase(cluster.gateway.endpointUrl)}/shards${path}`, {
        method: body ? 'POST' : 'GET', headers: buildHeaders(cluster.gateway.authToken, !!body),
        body: body ? JSON.stringify(body) : undefined, signal: controller.signal,
      });
      if (body && response.status >= 500) throw new Error('管理请求结果未知，请只读查询分片配置和准备进度，不要直接重试');
      if (!response.ok) throw await storeResponseError(response, '分片请求');
      return await response.json() as T;
    } catch (error) {
      if (body && error instanceof Error && (error.name === 'AbortError' || error instanceof TypeError || error.name === 'SyntaxError')) {
        throw new Error('管理请求结果未知，请只读查询分片配置和准备进度，不要直接重试');
      }
      throw error;
    } finally { window.clearTimeout(timer); }
  }

  fetchShards(cluster: ManagedCluster): Promise<ShardDirectory> { return this.shardRequest(cluster, ''); }
  observeShard(cluster: ManagedCluster, id: number): Promise<ShardDetail> { return this.shardRequest(cluster, `/${id}`); }
  async checkShard(cluster: ManagedCluster, id: number): Promise<{ check: ShardCheck; error: string }> { return this.shardRequest(cluster, `/${id}/check`); }
  locateShard(cluster: ManagedCluster, type: 'actor' | 'store', first: string, second: string): Promise<ShardDescriptor> {
    const query = new URLSearchParams(type === 'actor' ? { type, kind: first, name: second } : { type, namespace: first, key: second });
    return this.shardRequest(cluster, `/locate?${query}`);
  }
  shardAction(cluster: ManagedCluster, id: number, action: ShardAction, body: ShardActionBody): Promise<ShardActionResult> {
    return this.shardRequest(cluster, `/${id}/${action}`, body);
  }
  shardNode(cluster: ManagedCluster, id: number, nodeId: number): Promise<unknown> { return this.shardRequest(cluster, `/${id}/nodes/${nodeId}?credentials=true`); }
  migrationPlan(cluster: ManagedCluster, id: number, oldId: number, targetId: number): Promise<unknown> {
    return this.shardRequest(cluster, `/${id}/migration?${new URLSearchParams({ oldId: String(oldId), targetId: String(targetId) })}`);
  }
  retirement(cluster: ManagedCluster): Promise<unknown> { return this.shardRequest(cluster, '/retirement'); }
  async testConnection(
    endpointUrl: string,
    authToken?: string
  ): Promise<{ ok: boolean; health?: GatewayHealthResponse; error?: string }> {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${cleanBase(endpointUrl)}/health`, {
        headers: buildHeaders(authToken),
        signal: controller.signal,
      });
      if (!res.ok) {
        return { ok: false, error: `HTTP ${res.status} ${res.statusText}` };
      }
      const health = (await res.json()) as GatewayHealthResponse;
      return { ok: true, health };
    } catch (err) {
      const message =
        err instanceof Error
          ? err.name === 'AbortError'
            ? '连接超时 (5s)'
            : err.message
          : '无法连接到网关';
      return { ok: false, error: message };
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async verifyToken(
    endpointUrl: string,
    authToken: string
  ): Promise<{ ok: boolean; profile?: GatewayAuthMeResponse; error?: string }> {
    const cleanToken = authToken.trim();
    if (!cleanToken) {
      return { ok: false, error: '请输入访问 Bearer Token' };
    }
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${cleanBase(endpointUrl)}/auth/me`, {
        headers: buildHeaders(cleanToken),
        signal: controller.signal,
      });
      window.clearTimeout(timeout);
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          error: '网关认证失败：Bearer Token 无效或缺少当前集群的访问权限',
        };
      }
      if (!res.ok) {
        return { ok: false, error: `网关验证失败: HTTP ${res.status}` };
      }
      const profile = (await res.json()) as GatewayAuthMeResponse;
      if (!profile.authenticated) {
        return { ok: false, error: '该令牌未通过网关身份校验' };
      }
      return { ok: true, profile };
    } catch (err) {
      const message =
        err instanceof Error
          ? err.name === 'AbortError'
            ? '网关验证超时 (5s)'
            : err.message
          : '无法连接到网关验证端点';
      return { ok: false, error: message };
    }
  }

  async fetchSnapshotByEndpoint(
    endpointUrl: string,
    authToken?: string
  ): Promise<Partial<ManagedCluster>> {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    try {
      const [res, connection] = await Promise.all([
        fetch(`${cleanBase(endpointUrl)}/snapshot`, {
          headers: buildHeaders(authToken),
          signal: controller.signal,
        }),
        this.testConnection(endpointUrl, authToken),
      ]);
      if (!res.ok) {
        if (res.status === 401) { const error = new Error('此网关需要登录，请先验证访问凭据'); error.name = 'GatewayAuthenticationRequired'; throw error; }
        throw new Error(`Snapshot 请求失败: HTTP ${res.status}`);
      }
      const data = (await res.json()) as GatewaySnapshotResponse;
      return {
        // 本机身份来自健康接口，不能从 Leader 角色或 UNKNOWN 可达性推断。
        localNodeId: typeof data.localNodeId === 'string' ? data.localNodeId
          : connection.ok && typeof connection.health?.localNodeId === 'string'
            ? connection.health.localNodeId : undefined,
        telemetry: data.telemetry,
        snapshotRevision: data.snapshotRevision ?? 0,
        nodes: Array.isArray(data.nodes) ? data.nodes : [],
        virtualActors: Array.isArray(data.virtualActors) ? data.virtualActors : [],
        coordination: data.coordination
          ? {
              ...data.coordination,
              members: Array.isArray(data.coordination.members) ? data.coordination.members : [],
            }
          : undefined,
        storeRecords: Array.isArray(data.storeRecords) ? data.storeRecords : [],
        events: Array.isArray(data.events) ? data.events : [],
        metricsHistory: Array.isArray(data.metricsHistory) ? data.metricsHistory : [],
      };
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async fetchClusterSnapshot(cluster: ManagedCluster): Promise<Partial<ManagedCluster>> {
    return this.fetchSnapshotByEndpoint(cluster.gateway.endpointUrl, cluster.gateway.authToken);
  }

  async drainNode(cluster: ManagedCluster, nodeId: string): Promise<void> {
    if (cluster.gateway.accessMode === 'readonly') {
      throw new Error('当前集群处于只读模式，禁止执行排空操作');
    }
    const res = await fetch(
      `${cleanBase(cluster.gateway.endpointUrl)}/nodes/${encodeURIComponent(nodeId)}/drain`,
      { method: 'POST', headers: buildHeaders(cluster.gateway.authToken) }
    );
    if (!res.ok) {
      throw new Error(`DrainVirtualActors 失败: HTTP ${res.status}`);
    }
  }

  async revokeOwnership(cluster: ManagedCluster, kind: string, name: string): Promise<void> {
    if (cluster.gateway.accessMode === 'readonly') {
      throw new Error('当前集群处于只读模式，禁止撤销归属');
    }
    const res = await fetch(
      `${cleanBase(cluster.gateway.endpointUrl)}/virtual-actors/${encodeURIComponent(kind)}/${encodeURIComponent(name)}/revoke`,
      { method: 'POST', headers: buildHeaders(cluster.gateway.authToken) }
    );
    if (!res.ok) {
      throw new Error(`RevokeOwnership 失败: HTTP ${res.status}`);
    }
  }

  async promoteLearner(cluster: ManagedCluster, nodeId: number): Promise<void> {
    if (cluster.gateway.accessMode === 'readonly') {
      throw new Error('当前集群处于只读模式，禁止变更协调成员');
    }
    const res = await fetch(`${cleanBase(cluster.gateway.endpointUrl)}/coordination/promote`, {
      method: 'POST',
      headers: buildHeaders(cluster.gateway.authToken, true),
      body: JSON.stringify({ nodeId }),
    });
    if (!res.ok) {
      throw new Error(`ChangeMembers 晋升失败: HTTP ${res.status}`);
    }
  }

  async upsertStoreRecord(
    cluster: ManagedCluster,
    record: Pick<ClusterStoreRecord, 'namespace' | 'key' | 'value' | 'revision'>
  ): Promise<void> {
    if (cluster.gateway.accessMode === 'readonly') {
      throw new Error('当前集群处于只读模式，禁止写入共享存储');
    }
    const res = await fetch(
      `${cleanBase(cluster.gateway.endpointUrl)}/store/${encodeURIComponent(record.namespace)}/${encodeURIComponent(record.key)}`,
      {
        method: 'PUT',
        headers: buildHeaders(cluster.gateway.authToken, true),
        body: JSON.stringify({ value: record.value, expectedRevision: record.revision }),
      }
    );
    if (!res.ok) {
      throw await storeResponseError(res, '共享存储写入');
    }
  }

  async deleteStoreRecord(
    cluster: ManagedCluster,
    namespace: string,
    key: string,
    expectedRevision: string
  ): Promise<void> {
    if (cluster.gateway.accessMode === 'readonly') {
      throw new Error('当前集群处于只读模式，禁止删除共享存储');
    }
    const res = await fetch(
      `${cleanBase(cluster.gateway.endpointUrl)}/store/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}?revision=${encodeURIComponent(expectedRevision)}`,
      { method: 'DELETE', headers: buildHeaders(cluster.gateway.authToken) }
    );
    if (!res.ok) {
      throw await storeResponseError(res, '共享存储删除');
    }
  }
}

export const liveGatewayAdapter = new LiveVividGatewayAdapter();
