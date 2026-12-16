import { useState } from 'react';
import { KeyRound, ShieldCheck, Users } from 'lucide-react';
import { MetricChip } from '@/components/ui/MetricChip';
import { ROLE_DEFINITIONS } from '@/config/rbac';
import { useAuth } from '@/store/auth-store';
import { AuditLogPanel } from './AuditLogPanel';
import { TokensPanel } from './TokensPanel';
import { UserTablePanel } from './UserTablePanel';

type UsersSubTab = 'members' | 'tokens' | 'audit';

export function UsersView() {
  const { users, tokens, auditLogs, currentUser } = useAuth();
  const [subTab, setSubTab] = useState<UsersSubTab>('members');

  const activeUsers = users.filter((u) => u.status === 'active').length;
  const activeTokens = tokens.filter((t) => !t.revoked).length;
  const deniedCount = auditLogs.filter((l) => l.result === 'denied').length;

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
