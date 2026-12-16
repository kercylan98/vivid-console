import type { SemanticMeta } from '@/config/status-meta';
import type {
  ApiAccessToken,
  AuditLogEntry,
  ConsoleUser,
  Permission,
  UserRole,
} from '@/types/auth';

export interface RoleDefinition {
  id: UserRole;
  label: string;
  shortLabel: string;
  tone: SemanticMeta['tone'];
  description: string;
  permissions: Permission[];
}

export const ROLE_DEFINITIONS: Record<UserRole, RoleDefinition> = {
  super_admin: {
    id: 'super_admin',
    label: '超级管理员',
    shortLabel: 'Super Admin',
    tone: 'gold',
    description: '拥有多集群全量运维、Raft 成员变更、用户角色管理与 API Token 签发权限',
    permissions: [
      'cluster:read',
      'cluster:manage',
      'node:drain',
      'node:simulate',
      'actor:invoke',
      'actor:migrate',
      'actor:revoke',
      'coord:promote',
      'store:read',
      'store:write',
      'users:read',
      'users:manage',
    ],
  },
  operator: {
    id: 'operator',
    label: '集群运维',
    shortLabel: 'Operator',
    tone: 'up',
    description: '可执行授权集群内的节点排空、虚拟 Actor 调测迁徙、Raft 晋升与 KV CAS 读写',
    permissions: [
      'cluster:read',
      'cluster:manage',
      'node:drain',
      'node:simulate',
      'actor:invoke',
      'actor:migrate',
      'actor:revoke',
      'coord:promote',
      'store:read',
      'store:write',
      'users:read',
    ],
  },
  viewer: {
    id: 'viewer',
    label: '只读观测',
    shortLabel: 'Viewer',
    tone: 'joining',
    description: '仅可观测动态拓扑、指标、EventStream 与集群 KV，禁止任何变更与管理指令',
    permissions: ['cluster:read', 'store:read', 'users:read'],
  },
};

export const PERMISSION_CATALOG: { id: Permission; group: string; label: string }[] = [
  { id: 'cluster:read', group: '集群视图', label: '观测拓扑、节点与事件流' },
  { id: 'cluster:manage', group: '集群视图', label: '接入、移除与切换受管集群' },
  { id: 'node:drain', group: '节点运维', label: '执行 DrainVirtualActors 优雅排空' },
  { id: 'node:simulate', group: '节点运维', label: '在仿真沙盒注入故障与演练' },
  { id: 'actor:invoke', group: '虚拟 Actor', label: '手动触发 Ask / 唤醒钝化体' },
  { id: 'actor:migrate', group: '虚拟 Actor', label: '触发跨节点再平衡迁徙' },
  { id: 'actor:revoke', group: '虚拟 Actor', label: '执行人工归属撤销恢复' },
  { id: 'coord:promote', group: '协调存储', label: 'Raft ChangeMembers 晋升与替换' },
  { id: 'store:read', group: '协调存储', label: '只读浏览 Cluster().Store KV' },
  { id: 'store:write', group: '协调存储', label: '执行 KV Create / CAS / Delete' },
  { id: 'users:read', group: '安全治理', label: '查看成员角色、令牌与审计日志' },
  { id: 'users:manage', group: '安全治理', label: '增删用户、分配角色与签发吊销令牌' },
];

export function hasClusterScope(scopes: string[], clusterName?: string): boolean {
  if (!clusterName) return true;
  if (scopes.includes('*')) return true;
  return scopes.includes(clusterName);
}

export function evaluatePermission(
  user: ConsoleUser | null,
  permission: Permission,
  clusterName?: string
): boolean {
  if (!user || user.status !== 'active') return false;
  const def = ROLE_DEFINITIONS[user.role];
  if (!def.permissions.includes(permission)) return false;
  if (permission === 'users:read' || permission === 'users:manage') return true;
  return hasClusterScope(user.clusterScopes, clusterName);
}

export function createInitialUsers(): ConsoleUser[] {
  const now = Date.now();
  return [
    {
      id: 'usr-admin-01',
      username: 'kercylan',
      displayName: 'Kercylan',
      email: 'kercylan@gmail.com',
      role: 'super_admin',
      status: 'active',
      clusterScopes: ['*'],
      createdAt: now - 1000 * 60 * 60 * 24 * 60,
      lastLoginAt: now - 1000 * 60 * 2,
    },
    {
      id: 'usr-ops-02',
      username: 'sre-operator',
      displayName: '集群值班运维',
      email: 'sre@vivid.local',
      role: 'operator',
      status: 'active',
      clusterScopes: ['vivid-cluster-01', 'vivid-cluster-02'],
      createdAt: now - 1000 * 60 * 60 * 24 * 24,
      lastLoginAt: now - 1000 * 60 * 48,
    },
    {
      id: 'usr-viewer-03',
      username: 'public-viewer',
      displayName: '公开只读访客',
      email: 'viewer@vivid.local',
      role: 'viewer',
      status: 'active',
      clusterScopes: ['*'],
      createdAt: now - 1000 * 60 * 60 * 24 * 12,
      lastLoginAt: now - 1000 * 60 * 15,
    },
  ];
}

export function createInitialTokens(): ApiAccessToken[] {
  const now = Date.now();
  return [
    {
      id: 'tok-01',
      name: 'ci-deploy-admin',
      prefix: 'vvd_adm_9f2a',
      role: 'operator',
      clusterScopes: ['vivid-cluster-01'],
      createdBy: 'kercylan',
      createdAt: now - 1000 * 60 * 60 * 24 * 14,
      expiresAt: now + 1000 * 60 * 60 * 24 * 76,
      lastUsedAt: now - 1000 * 60 * 6,
      revoked: false,
    },
    {
      id: 'tok-02',
      name: 'public-dashboard-ro',
      prefix: 'vvd_ro_4c1e',
      role: 'viewer',
      clusterScopes: ['*'],
      createdBy: 'kercylan',
      createdAt: now - 1000 * 60 * 60 * 24 * 30,
      lastUsedAt: now - 1000 * 12,
      revoked: false,
    },
  ];
}

export function createInitialAuditLogs(): AuditLogEntry[] {
  const now = Date.now();
  return [
    {
      id: 'aud-01',
      timestamp: now - 1000 * 60 * 12,
      actorUsername: 'kercylan',
      actorRole: 'super_admin',
      action: 'token.issue',
      target: 'public-dashboard-ro',
      result: 'allowed',
      detail: '签发只读观测 Bearer 令牌 (Scopes: *)',
    },
    {
      id: 'aud-02',
      timestamp: now - 1000 * 60 * 4,
      actorUsername: 'sre-operator',
      actorRole: 'operator',
      action: 'actor.migrate',
      target: 'vivid-cluster-01 / counter/global-01',
      result: 'allowed',
      detail: '触发虚拟 Actor 再平衡迁徙',
    },
    {
      id: 'aud-03',
      timestamp: now - 1000 * 90,
      actorUsername: 'public-viewer',
      actorRole: 'viewer',
      action: 'node.drain',
      target: 'vivid-cluster-01 / worker-east-01',
      result: 'denied',
      detail: 'RBAC 拦截：viewer 角色不具备 node:drain 权限',
    },
  ];
}
