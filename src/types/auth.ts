export type UserRole = 'super_admin' | 'operator' | 'viewer';

export type Permission =
  | 'cluster:read'
  | 'cluster:manage'
  | 'node:drain'
  | 'node:simulate'
  | 'actor:invoke'
  | 'actor:migrate'
  | 'actor:revoke'
  | 'coord:promote'
  | 'store:read'
  | 'store:write'
  | 'users:read'
  | 'users:manage';

export type UserStatus = 'active' | 'disabled';

export interface ConsoleUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  /** ['*'] grants access to all clusters; otherwise restricted to listed ClusterNames */
  clusterScopes: string[];
  createdAt: number;
  lastLoginAt: number;
}

export interface ApiAccessToken {
  id: string;
  name: string;
  prefix: string;
  role: UserRole;
  clusterScopes: string[];
  createdBy: string;
  createdAt: number;
  expiresAt?: number;
  lastUsedAt?: number;
  revoked: boolean;
}

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  actorUsername: string;
  actorRole: UserRole;
  action: string;
  target: string;
  result: 'allowed' | 'denied';
  detail: string;
}

export interface CreateUserInput {
  username: string;
  displayName: string;
  email: string;
  role: UserRole;
  clusterScopes: string[];
}

export interface IssueTokenInput {
  name: string;
  role: UserRole;
  clusterScopes: string[];
  ttlDays?: number;
}
