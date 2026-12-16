import { useState, type FormEvent } from 'react';
import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { ROLE_DEFINITIONS } from '@/config/rbac';
import { useAuth } from '@/store/auth-store';
import { useConsole } from '@/store/console-store';

export function LoginModal() {
  const {
    users,
    isLiveAuthMode,
    loginModalOpen,
    setLoginModalOpen,
    signInByUsername,
    signInWithGatewayToken,
  } = useAuth();
  const { activeCluster } = useConsole();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSandboxSubmit = (e: FormEvent) => {
    e.preventDefault();
    const res = signInByUsername(username);
    if (!res.ok) {
      setError(res.error ?? '登录失败');
      return;
    }
    setError(null);
    setUsername('');
    setPassword('');
    setLoginModalOpen(false);
  };

  const handleLiveTokenSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token.trim()) {
      setError('请输入管理员 Bearer Token');
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await signInWithGatewayToken(activeCluster.gateway.endpointUrl, token);
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error ?? '认证失败');
      return;
    }
    setToken('');
    setLoginModalOpen(false);
  };

  if (isLiveAuthMode) {
    return (
      <Modal
        open={loginModalOpen}
        onClose={() => {
          setError(null);
          setLoginModalOpen(false);
        }}
        title="Vivid Admin Gateway 管理员认证"
        subtitle="凭据将直接发往后端网关 /api/v1/auth/me 完成服务端验签，不存储在 localStorage"
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setLoginModalOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="vivid-live-login-form"
              disabled={!token.trim() || submitting}
            >
              {submitting ? '验证中…' : '验证并登录'}
            </Button>
          </>
        }
      >
        <form id="vivid-live-login-form" onSubmit={(e) => void handleLiveTokenSubmit(e)} className="space-y-3.5 text-xs">
          <div
            className="flex items-start gap-2.5 rounded-lg border p-3 text-[11px] leading-relaxed"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--brand-gold)' }} />
            <div>
              公开部署默认以<strong style={{ color: 'var(--text-primary)' }}>只读访客</strong>身份开放观测；所有写接口（排空、归属撤销、Raft 变更、KV 写入）均由服务端强制校验权限并受限流保护。
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
              当前验证网关端点
            </label>
            <div
              className="font-mono-tabular truncate rounded-md border px-2.5 py-2 text-[11px]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              {activeCluster.gateway.endpointUrl}/auth/me
            </div>
          </div>

          <div>
            <label htmlFor="login-bearer-token" className="mb-1 flex items-center gap-1.5 font-medium" style={{ color: 'var(--text-secondary)' }}>
              <KeyRound className="h-3.5 w-3.5" style={{ color: 'var(--brand-gold)' }} />
              管理员 Bearer Token
            </label>
            <input
              id="login-bearer-token"
              type="password"
              required
              autoFocus
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setError(null);
              }}
              placeholder="输入 VIVID_GATEWAY_ADMIN_TOKEN"
              className="font-mono-tabular h-9 w-full rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          {error && (
            <div
              className="rounded-md border px-3 py-2 text-[11px]"
              style={{
                backgroundColor: 'var(--status-error-bg)',
                borderColor: 'color-mix(in srgb, var(--status-error) 35%, transparent)',
                color: 'var(--status-error)',
              }}
            >
              {error}
            </div>
          )}
        </form>
      </Modal>
    );
  }

  return (
    <Modal
      open={loginModalOpen}
      onClose={() => {
        setError(null);
        setLoginModalOpen(false);
      }}
      title="登录 / 切换 Vivid Console 账号"
      subtitle="本地 RBAC 沙盒模式：体验不同角色权限边界，生产网关对接时映射为 Bearer Token"
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={() => setLoginModalOpen(false)}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="vivid-login-form" disabled={!username.trim()}>
            登录
          </Button>
        </>
      }
    >
      <form id="vivid-login-form" onSubmit={handleSandboxSubmit} className="space-y-3.5 text-xs">
        <div>
          <label htmlFor="login-username" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
            用户名
          </label>
          <input
            id="login-username"
            required
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              setError(null);
            }}
            placeholder="例如 kercylan / sre-operator / public-viewer"
            className="font-mono-tabular h-8 w-full rounded-md border px-2.5 outline-none"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
        </div>

        <div>
          <label htmlFor="login-password" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
            密码 / 凭证（本地 RBAC 沙盒可留空）
          </label>
          <input
            id="login-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="font-mono-tabular h-8 w-full rounded-md border px-2.5 outline-none"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
        </div>

        {error && (
          <div
            className="rounded-md border px-3 py-2 text-[11px]"
            style={{
              backgroundColor: 'var(--status-error-bg)',
              borderColor: 'color-mix(in srgb, var(--status-error) 35%, transparent)',
              color: 'var(--status-error)',
            }}
          >
            {error}
          </div>
        )}

        <div className="pt-1">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
            <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--brand-gold)' }} />
            已有活跃账号（点击一键填充）
          </div>
          <div className="space-y-1.5">
            {users
              .filter((u) => u.status === 'active')
              .map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    setUsername(u.username);
                    setError(null);
                  }}
                  className="flex w-full items-center justify-between rounded-md border px-3 py-2 text-left transition-colors hover:brightness-110"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div>
                    <div className="font-mono-tabular font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {u.username}
                    </div>
                    <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {u.displayName} · Scopes: {u.clusterScopes.join(', ')}
                    </div>
                  </div>
                  <Badge tone={ROLE_DEFINITIONS[u.role].tone}>{ROLE_DEFINITIONS[u.role].label}</Badge>
                </button>
              ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}
