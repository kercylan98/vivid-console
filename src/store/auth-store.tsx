import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { evaluatePermission } from '@/config/rbac';
import { liveGatewayAdapter } from '@/services/gateway/live-adapter';
import type { AuditLogEntry, ConsoleUser, Permission } from '@/types/auth';

const GUEST: ConsoleUser = {
  id: 'guest', username: 'guest', displayName: '未登录访客', email: '',
  role: 'viewer', status: 'active', clusterScopes: ['*'], createdAt: 0, lastLoginAt: 0,
};
interface AuthContextValue {
  auditLogs: AuditLogEntry[];
  currentUser: ConsoleUser;
  isLiveAuthMode: boolean;
  isAuthenticated: boolean;
  gatewayToken: string | null;
  gatewayAccessMode: 'admin' | 'readonly';
  verifiedEndpoint: string | null;
  loginModalOpen: boolean;
  setLoginModalOpen: (open: boolean) => void;
  can: (permission: Permission, clusterName?: string) => boolean;
  signInWithGatewayToken: (endpoint: string, token: string) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => void;
  recordAudit: (action: string, target: string, result: 'allowed' | 'denied', detail: string) => void;
}
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<ConsoleUser | null>(null);
  const [gatewayToken, setGatewayToken] = useState<string | null>(null);
  const [verifiedEndpoint, setVerifiedEndpoint] = useState<string | null>(null);
  const [gatewayAccessMode, setGatewayAccessMode] = useState<'admin' | 'readonly'>('readonly');
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const currentUser = user ?? GUEST;
  const recordAudit = useCallback((action: string, target: string, result: 'allowed' | 'denied', detail: string) => {
    setAuditLogs(previous => [{ id: crypto.randomUUID(), timestamp: Date.now(),
      actorUsername: currentUser.username, actorRole: currentUser.role, action, target, result, detail,
    }, ...previous].slice(0, 120));
  }, [currentUser.username, currentUser.role]);
  const can = useCallback((permission: Permission, clusterName?: string) =>
    evaluatePermission(currentUser, permission, clusterName), [currentUser]);
  const signOut = useCallback(() => {
    setUser(null);
    setGatewayToken(null);
    setVerifiedEndpoint(null);
    setGatewayAccessMode('readonly');
  }, []);
  const signInWithGatewayToken = useCallback(async (endpoint: string, token: string) => {
    const result = await liveGatewayAdapter.verifyToken(endpoint, token);
    if (!result.ok || !result.profile) {
      recordAudit('auth.login', endpoint, 'denied', result.error ?? '认证失败');
      return { ok: false, error: result.error ?? '认证失败' };
    }
    const profile = result.profile;
    if (!['super_admin', 'operator', 'viewer'].includes(profile.role) || !Array.isArray(profile.clusterScopes)) {
      return { ok: false, error: '网关返回的角色或集群权限范围无效' };
    }
    const now = Date.now();
    setUser({ id: `gateway:${profile.username}`, username: profile.username, displayName: profile.username,
      email: '', role: profile.role, status: 'active', clusterScopes: profile.clusterScopes,
      createdAt: now, lastLoginAt: now });
    setGatewayToken(token.trim());
    setVerifiedEndpoint(endpoint.trim().replace(/\/$/, ''));
    setGatewayAccessMode(profile.accessMode);
    recordAudit('auth.login', endpoint, 'allowed', `服务端验证身份、角色及范围：${profile.role}`);
    return { ok: true };
  }, [recordAudit]);
  const value = useMemo<AuthContextValue>(() => ({
    auditLogs, currentUser, isLiveAuthMode: true, isAuthenticated: user !== null, gatewayToken,
    gatewayAccessMode, verifiedEndpoint, loginModalOpen, setLoginModalOpen, can,
    signInWithGatewayToken, signOut, recordAudit,
  }), [auditLogs, currentUser, user, gatewayToken, gatewayAccessMode, verifiedEndpoint,
    loginModalOpen, can, signInWithGatewayToken, signOut, recordAudit]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
