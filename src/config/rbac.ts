import type { SemanticMeta } from '@/config/status-meta';
import type {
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
    description: '可执行授权集群内的节点排空、虚拟 Actor 调测迁徙、Raft 晋升与共享存储 CAS 读写',
    permissions: [
      'cluster:read',
      'cluster:manage',
      'node:drain',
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
    description: '仅可观测动态拓扑、指标、EventStream 与集群共享存储，禁止任何变更与管理指令',
    permissions: ['cluster:read', 'store:read', 'users:read'],
  },
};

export const PERMISSION_CATALOG: { id: Permission; group: string; label: string }[] = [
  { id: 'cluster:read', group: '集群视图', label: '观测拓扑、节点与事件流' },
  { id: 'cluster:manage', group: '集群视图', label: '接入、移除与切换受管集群' },
  { id: 'node:drain', group: '节点运维', label: '执行 DrainVirtualActors 优雅排空' },
  { id: 'actor:invoke', group: '虚拟 Actor', label: '手动触发 Ask / 唤醒钝化体' },
  { id: 'actor:migrate', group: '虚拟 Actor', label: '触发跨节点再平衡迁徙' },
  { id: 'actor:revoke', group: '虚拟 Actor', label: '执行人工归属撤销恢复' },
  { id: 'coord:promote', group: '协调存储', label: 'Raft ChangeMembers 晋升与替换' },
  { id: 'store:read', group: '协调存储', label: '只读浏览集群共享存储' },
  { id: 'store:write', group: '协调存储', label: '执行共享存储 Create / CAS / Delete' },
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
