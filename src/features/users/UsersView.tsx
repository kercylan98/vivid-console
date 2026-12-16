import { useState } from 'react';
import { KeyRound, Lock, LogIn, ShieldCheck, Users } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { MetricChip } from '@/components/ui/MetricChip';
import { ROLE_DEFINITIONS } from '@/config/rbac';
import { useAuth } from '@/store/auth-store';
import { AuditLogPanel } from './AuditLogPanel';
import { TokensPanel } from './TokensPanel';
import { UserTablePanel } from './UserTablePanel';

type UsersSubTab = 'members' | 'tokens' | 'audit';

export function UsersView() {
  const {
    users,
    tokens,
    auditLogs,
    currentUser,
    isLiveAuthMode,
    isAuthenticated,
    setLoginModalOpen,
  } = useAuth();
  const [subTab, setSubTab] = useState<UsersSubTab>(
    isLiveAuthMode && !isAuthenticated ? 'audit' : 'members'
  );

  const activeUsers = users.filter((u) => u.status === 'active').length;
  const activeTokens = tokens.filter((t) => !t.revoked).length;
  const deniedCount = auditLogs.filter((l) => l.result === 'denied').length;

  // Public live deployment unauthenticated view: never expose local demo users/tokens
  if (isLiveAuthMode && !isAuthenticated) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <div
          className="grid shrink-0 grid-cols-2 border-b lg:grid-cols-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <MetricChip
            label="当前访问身份"
            value="公开访客"
            subvalue="Viewer · 仅观测"
            accent="var(--status-joining)"
            icon={<Lock className="h-3.5 w-3.5" />}
          />
          <MetricChip
            label="网关写入保护"
            value="SERVER READONLY"
            subvalue="写接口强返 HTTP 403"
            accent="var(--status-up)"
            icon={<ShieldCheck className="h-3.5 w-3.5" />}
          />
          <MetricChip
            label="速率与连接防护"
            value="限流 + 内存缓存"
            subvalue="WS ≤64 / 单IP ≤4"
            accent="var(--brand-gold)"
          />
          <MetricChip
            label="本会话审计"
            value={auditLogs.length}
            subvalue={deniedCount > 0 ? `${deniedCount} 次拦截` : '0 异常'}
          />
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div
            className="flex flex-col justify-between gap-4 rounded-xl border p-5 sm:flex-row sm:items-center"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-brand)',
            }}
          >
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                <Lock className="h-4 w-4" style={{ color: 'var(--brand-gold)' }} />
                当前为公开只读观测会话（未登录管理员）
              </div>
              <p className="max-w-2xl text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                成员列表、API 令牌签发及集群变更指令均受服务端 RBAC 与网关限流保护。如果您持有后端{' '}
                <code className="font-mono-tabular">VIVID_GATEWAY_ADMIN_TOKEN</code>，请点击右侧按钮向{' '}
                <code className="font-mono-tabular">/api/v1/auth/me</code> 验证登录。
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              icon={<LogIn className="h-3.5 w-3.5" />}
              onClick={() => setLoginModalOpen(true)}
            >
              管理员登录
            </Button>
          </div>

          <div className="min-h-[380px]">
            <AuditLogPanel />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Security KPI bar */}
      <div
        className="grid shrink-0 grid-cols-2 border-b lg:grid-cols-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <MetricChip
          label="当前登录身份"
          value={currentUser.username}
          subvalue={ROLE_DEFINITIONS[currentUser.role].label}
          accent="var(--brand-gold)"
          icon={<ShieldCheck className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label="活跃成员账号"
          value={`${activeUsers}/${users.length}`}
          accent="var(--status-up)"
          icon={<Users className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label="有效 API 令牌"
          value={activeTokens}
          subvalue={`共 ${tokens.length} 枚`}
          icon={<KeyRound className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label="审计记录 / 拦截"
          value={auditLogs.length}
          subvalue={deniedCount > 0 ? `${deniedCount} 次越权拦截` : '0 异常'}
          accent={deniedCount > 0 ? 'var(--status-leaving)' : 'var(--status-up)'}
        />
      </div>

      {/* Sub-navigation bar */}
      <div
        className="flex shrink-0 items-center gap-1.5 border-b px-4 py-2"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {(
          [
            { id: 'members', label: '成员与角色' },
            { id: 'tokens', label: 'Bearer API 令牌' },
            { id: 'audit', label: '权限矩阵与审计日志' },
          ] as const
        ).map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className="rounded-md border px-3 py-1.5 text-xs font-medium transition-colors"
              style={{
                backgroundColor: active ? 'var(--brand-gold-subtle)' : 'var(--bg-elevated)',
                borderColor: active ? 'var(--brand-gold)' : 'var(--border-subtle)',
                color: active ? 'var(--brand-gold)' : 'var(--text-secondary)',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden p-4">
        {subTab === 'members' && <UserTablePanel />}
        {subTab === 'tokens' && <TokensPanel />}
        {subTab === 'audit' && <AuditLogPanel />}
      </div>
    </div>
  );
}
