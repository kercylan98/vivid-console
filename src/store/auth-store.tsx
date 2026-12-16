import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  createInitialAuditLogs,
  createInitialTokens,
  createInitialUsers,
  evaluatePermission,
} from '@/config/rbac';
import { liveGatewayAdapter } from '@/services/gateway/live-adapter';
import { hasConfiguredLiveClusters } from '@/services/gateway/live-presets';
import type {
  ApiAccessToken,
  AuditLogEntry,
  ConsoleUser,
  CreateUserInput,
  IssueTokenInput,
  Permission,
  UserRole,
} from '@/types/auth';

const STORAGE_USERS = 'vivid_console.rbac_users.v1';
const STORAGE_TOKENS = 'vivid_console.rbac_tokens.v1';
const STORAGE_AUDITS = 'vivid_console.rbac_audits.v1';
const STORAGE_CURRENT_USER = 'vivid_console.rbac_current_user.v1';

const GUEST_VIEWER_USER: ConsoleUser = {
  id: 'usr-guest-viewer',
  username: 'guest',
  displayName: '公开访客',
  email: 'readonly@vivid',
  role: 'viewer',
  status: 'active',
  clusterScopes: ['*'],
  createdAt: Date.now(),
  lastLoginAt: Date.now(),
};

function loadJson<T>(key: string, fallback: () => T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback();
    return JSON.parse(raw) as T;
  } catch {
    return fallback();
  }
}

interface AuthContextValue {
  users: ConsoleUser[];
  tokens: ApiAccessToken[];
  auditLogs: AuditLogEntry[];
  currentUser: ConsoleUser;
  isLiveAuthMode: boolean;
  isAuthenticated: boolean;
  gatewayToken: string | null;
  gatewayAccessMode: 'admin' | 'readonly';
  loginModalOpen: boolean;
  setLoginModalOpen: (open: boolean) => void;
  can: (permission: Permission, clusterName?: string) => boolean;
  switchUser: (userId: string) => void;
  signInByUsername: (username: string) => { ok: boolean; error?: string };
  signInWithGatewayToken: (
    endpointUrl: string,
    token: string
  ) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => void;
  createUser: (input: CreateUserInput) => { ok: boolean; error?: string };
  updateUserRole: (userId: string, role: UserRole) => void;
  updateUserScopes: (userId: string, scopes: string[]) => void;
  toggleUserStatus: (userId: string) => void;
  deleteUser: (userId: string) => void;
  issueToken: (input: IssueTokenInput) => { plaintext: string; record: ApiAccessToken } | null;
  revokeToken: (tokenId: string) => void;
  recordAudit: (action: string, target: string, result: 'allowed' | 'denied', detail: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const isLiveAuthMode = hasConfiguredLiveClusters();

  const [users, setUsers] = useState<ConsoleUser[]>(() =>
    isLiveAuthMode ? [] : loadJson(STORAGE_USERS, createInitialUsers)
  );
  const [tokens, setTokens] = useState<ApiAccessToken[]>(() =>
    isLiveAuthMode ? [] : loadJson(STORAGE_TOKENS, createInitialTokens)
  );
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(() =>
    isLiveAuthMode ? [] : loadJson(STORAGE_AUDITS, createInitialAuditLogs)
  );
  const [currentUserId, setCurrentUserId] = useState<string>(() => {
    if (isLiveAuthMode) return GUEST_VIEWER_USER.id;
    try {
      return window.localStorage.getItem(STORAGE_CURRENT_USER) || 'usr-admin-01';
    } catch {
      return 'usr-admin-01';
    }
  });
  const [verifiedLiveUser, setVerifiedLiveUser] = useState<ConsoleUser | null>(null);
  const [gatewayToken, setGatewayToken] = useState<string | null>(null);
  const [gatewayAccessMode, setGatewayAccessMode] = useState<'admin' | 'readonly'>('readonly');
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  const currentUser = useMemo(() => {
    if (isLiveAuthMode) {
      return verifiedLiveUser ?? GUEST_VIEWER_USER;
    }
    return users.find((u) => u.id === currentUserId) ?? users[0] ?? GUEST_VIEWER_USER;
  }, [isLiveAuthMode, verifiedLiveUser, users, currentUserId]);

  const isAuthenticated = isLiveAuthMode ? verifiedLiveUser !== null : true;

  useEffect(() => {
    if (isLiveAuthMode) return;
    try {
      window.localStorage.setItem(STORAGE_USERS, JSON.stringify(users));
      window.localStorage.setItem(STORAGE_TOKENS, JSON.stringify(tokens));
      window.localStorage.setItem(STORAGE_AUDITS, JSON.stringify(auditLogs));
      window.localStorage.setItem(STORAGE_CURRENT_USER, currentUser.id);
    } catch {
      // ignore quota errors
    }
  }, [isLiveAuthMode, users, tokens, auditLogs, currentUser.id]);

  const recordAudit = useCallback(
    (action: string, target: string, result: 'allowed' | 'denied', detail: string) => {
      const entry: AuditLogEntry = {
        id: `aud-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}`,
        timestamp: Date.now(),
        actorUsername: currentUser.username,
        actorRole: currentUser.role,
        action,
        target,
        result,
        detail,
      };
      setAuditLogs((prev) => [entry, ...prev].slice(0, 120));
    },
    [currentUser.username, currentUser.role]
  );

  const can = useCallback(
    (permission: Permission, clusterName?: string) =>
      evaluatePermission(currentUser, permission, clusterName),
    [currentUser]
  );

  const switchUser = useCallback(
    (userId: string) => {
      const target = users.find((u) => u.id === userId);
      if (!target || target.status !== 'active') return;
      setCurrentUserId(target.id);
      setUsers((prev) =>
        prev.map((u) => (u.id === target.id ? { ...u, lastLoginAt: Date.now() } : u))
      );
      setAuditLogs((prev) => [
        {
          id: `aud-${Date.now().toString(36)}`,
          timestamp: Date.now(),
          actorUsername: target.username,
          actorRole: target.role,
          action: 'auth.switch',
          target: target.username,
          result: 'allowed' as const,
          detail: `切换会话身份至 ${target.displayName} (${target.role})`,
        },
        ...prev,
      ].slice(0, 120));
    },
    [users]
  );

  const signInByUsername = useCallback(
    (username: string): { ok: boolean; error?: string } => {
      if (isLiveAuthMode) {
        return { ok: false, error: '实时网关部署仅支持通过 Bearer Token 完成服务端鉴权登录' };
      }
      const clean = username.trim().toLowerCase();
      const found = users.find((u) => u.username.toLowerCase() === clean);
      if (!found) {
        return { ok: false, error: `账号 "${username}" 不存在` };
      }
      if (found.status !== 'active') {
        return { ok: false, error: `账号 "${found.username}" 已被禁用` };
      }
      switchUser(found.id);
      return { ok: true };
    },
    [isLiveAuthMode, users, switchUser]
  );

  const signInWithGatewayToken = useCallback(
    async (endpointUrl: string, token: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await liveGatewayAdapter.verifyToken(endpointUrl, token);
      if (!res.ok || !res.profile) {
        recordAudit('auth.login', endpointUrl, 'denied', res.error ?? 'Bearer Token 校验失败');
        return { ok: false, error: res.error ?? '网关认证失败' };
      }
      const now = Date.now();
      const verified: ConsoleUser = {
        id: `usr-gw-${res.profile.username}`,
        username: res.profile.username,
        displayName: res.profile.username,
        email: `${res.profile.username}@gateway`,
        role: res.profile.role,
        status: 'active',
        clusterScopes:
          res.profile.clusterScopes && res.profile.clusterScopes.length > 0
            ? res.profile.clusterScopes
            : ['*'],
        createdAt: now,
        lastLoginAt: now,
      };
      setVerifiedLiveUser(verified);
      setGatewayToken(token.trim());
      setGatewayAccessMode(res.profile.accessMode);
      setAuditLogs((prev) => [
        {
          id: `aud-${now.toString(36)}`,
          timestamp: now,
          actorUsername: verified.username,
          actorRole: verified.role,
          action: 'auth.gateway_login',
          target: endpointUrl,
          result: 'allowed' as const,
          detail: `通过网关 Bearer Token 验签登录 (${verified.role}, mode=${res.profile!.accessMode})`,
        },
        ...prev,
      ].slice(0, 120));
      return { ok: true };
    },
    [recordAudit]
  );

  const signOut = useCallback(() => {
    setVerifiedLiveUser(null);
    setGatewayToken(null);
    setGatewayAccessMode('readonly');
  }, []);

  const createUser = useCallback(
    (input: CreateUserInput): { ok: boolean; error?: string } => {
      if (!can('users:manage')) {
        recordAudit('users.create', input.username, 'denied', '缺少 users:manage 权限');
        return { ok: false, error: '当前账号无权创建用户' };
      }
      const cleanUser = input.username.trim();
      if (!cleanUser) return { ok: false, error: '用户名不能为空' };
      if (users.some((u) => u.username.toLowerCase() === cleanUser.toLowerCase())) {
        return { ok: false, error: `用户名 ${cleanUser} 已存在` };
      }
      const now = Date.now();
      const created: ConsoleUser = {
        id: `usr-${now.toString(36)}`,
        username: cleanUser,
        displayName: input.displayName.trim() || cleanUser,
        email: input.email.trim() || `${cleanUser}@vivid.local`,
        role: input.role,
        status: 'active',
        clusterScopes: input.clusterScopes.length > 0 ? input.clusterScopes : ['*'],
        createdAt: now,
        lastLoginAt: now,
      };
      setUsers((prev) => [created, ...prev]);
      recordAudit(
        'users.create',
        created.username,
        'allowed',
        `新建用户 · 角色=${created.role} · 作用域=${created.clusterScopes.join(',')}`
      );
      return { ok: true };
    },
    [can, users, recordAudit]
  );

  const updateUserRole = useCallback(
    (userId: string, role: UserRole) => {
      if (!can('users:manage')) return;
      const target = users.find((u) => u.id === userId);
      if (!target) return;
      // Prevent locking out the last active super_admin
      if (
        target.role === 'super_admin' &&
        role !== 'super_admin' &&
        users.filter((u) => u.role === 'super_admin' && u.status === 'active').length <= 1
      ) {
        recordAudit('users.role', target.username, 'denied', '系统至少保留一名活跃超级管理员');
        return;
      }
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, role } : u)));
      recordAudit('users.role', target.username, 'allowed', `角色变更：${target.role} → ${role}`);
    },
    [can, users, recordAudit]
  );

  const updateUserScopes = useCallback(
    (userId: string, scopes: string[]) => {
      if (!can('users:manage')) return;
      const target = users.find((u) => u.id === userId);
      if (!target) return;
      const nextScopes = scopes.length > 0 ? scopes : ['*'];
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, clusterScopes: nextScopes } : u)));
      recordAudit('users.scope', target.username, 'allowed', `集群作用域更新为 ${nextScopes.join(', ')}`);
    },
    [can, users, recordAudit]
  );

  const toggleUserStatus = useCallback(
    (userId: string) => {
      if (!can('users:manage') || userId === currentUser.id) return;
      const target = users.find((u) => u.id === userId);
      if (!target) return;
      const nextStatus = target.status === 'active' ? 'disabled' : 'active';
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, status: nextStatus } : u)));
      recordAudit('users.status', target.username, 'allowed', `账号状态变更为 ${nextStatus}`);
    },
    [can, currentUser.id, users, recordAudit]
  );

  const deleteUser = useCallback(
    (userId: string) => {
      if (!can('users:manage') || userId === currentUser.id) return;
      const target = users.find((u) => u.id === userId);
      if (!target) return;
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      recordAudit('users.delete', target.username, 'allowed', `删除用户 ${target.username}`);
    },
    [can, currentUser.id, users, recordAudit]
  );

  const issueToken = useCallback(
    (input: IssueTokenInput) => {
      if (!can('users:manage')) {
        recordAudit('token.issue', input.name, 'denied', '缺少 users:manage 权限');
        return null;
      }
      const randBytes = new Uint8Array(18);
      crypto.getRandomValues(randBytes);
      const hex = Array.from(randBytes, (b) => b.toString(16).padStart(2, '0')).join('');
      const roleTag = input.role === 'super_admin' ? 'adm' : input.role === 'operator' ? 'ops' : 'ro';
      const plaintext = `vvd_${roleTag}_${hex}`;
      const prefix = plaintext.slice(0, 12);
      const now = Date.now();
      const record: ApiAccessToken = {
        id: `tok-${now.toString(36)}`,
        name: input.name.trim() || `token-${now.toString(36)}`,
        prefix,
        role: input.role,
        clusterScopes: input.clusterScopes.length > 0 ? input.clusterScopes : ['*'],
        createdBy: currentUser.username,
        createdAt: now,
        expiresAt: input.ttlDays ? now + input.ttlDays * 86_400_000 : undefined,
        revoked: false,
      };
      setTokens((prev) => [record, ...prev]);
      recordAudit(
        'token.issue',
        record.name,
        'allowed',
        `签发 ${record.role} Bearer 令牌 (${record.prefix}…) · 作用域=${record.clusterScopes.join(',')}`
      );
      return { plaintext, record };
    },
    [can, currentUser.username, recordAudit]
  );

  const revokeToken = useCallback(
    (tokenId: string) => {
      if (!can('users:manage')) return;
      const target = tokens.find((t) => t.id === tokenId);
      if (!target || target.revoked) return;
      setTokens((prev) => prev.map((t) => (t.id === tokenId ? { ...t, revoked: true } : t)));
      recordAudit('token.revoke', target.name, 'allowed', `吊销令牌 ${target.prefix}…`);
    },
    [can, tokens, recordAudit]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      users,
      tokens,
      auditLogs,
      currentUser,
      isLiveAuthMode,
      isAuthenticated,
      gatewayToken,
      gatewayAccessMode,
      loginModalOpen,
      setLoginModalOpen,
      can,
      switchUser,
      signInByUsername,
      signInWithGatewayToken,
      signOut,
      createUser,
      updateUserRole,
      updateUserScopes,
      toggleUserStatus,
      deleteUser,
      issueToken,
      revokeToken,
      recordAudit,
    }),
    [
      users,
      tokens,
      auditLogs,
      currentUser,
      isLiveAuthMode,
      isAuthenticated,
      gatewayToken,
      gatewayAccessMode,
      loginModalOpen,
      can,
      switchUser,
      signInByUsername,
      signInWithGatewayToken,
      signOut,
      createUser,
      updateUserRole,
      updateUserScopes,
      toggleUserStatus,
      deleteUser,
      issueToken,
      revokeToken,
      recordAudit,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
