import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { ROLE_DEFINITIONS } from '@/config/rbac';
import { useAuth } from '@/store/auth-store';

export function LoginModal() {
  const { users, loginModalOpen, setLoginModalOpen, signInByUsername } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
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

  return (
    <Modal
      open={loginModalOpen}
      onClose={() => {
        setError(null);
        setLoginModalOpen(false);
      }}
      title="登录 / 切换 Vivid Console 账号"
      subtitle="支持基于 RBAC 的多角色权限校验，生产网关对接时自动映射至 Bearer Token 身份"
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
      <form id="vivid-login-form" onSubmit={handleSubmit} className="space-y-3.5 text-xs">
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
