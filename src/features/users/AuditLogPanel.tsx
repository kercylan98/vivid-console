import { observationText } from '@/i18n/observation';
import { t } from '@/i18n/locale';
import { Check, Minus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Panel } from '@/components/ui/Panel';
import { PERMISSION_CATALOG, ROLE_DEFINITIONS } from '@/config/rbac';
import { useAuth } from '@/store/auth-store';
import type { UserRole } from '@/types/auth';
import { formatTimeClock } from '@/utils/format';

const ROLES: UserRole[] = ['super_admin', 'operator', 'viewer'];

export function AuditLogPanel() {
  const { auditLogs } = useAuth();

  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-4 xl:grid-cols-12">
      {/* Permission Matrix */}
      <div className="min-h-0 xl:col-span-5 xl:flex xl:flex-col">
        <Panel
          title={t('RBAC 角色权限矩阵')}
          subtitle={t('前后端统一权限定义，与 Go Gateway 中间件 1:1 映射')}
          bodyClassName="overflow-y-auto"
        >
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0" style={{ backgroundColor: 'var(--bg-elevated)' }}>
              <tr className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                <th className="px-3 py-2 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                   {t('权限项')} </th>
                {ROLES.map((r) => (
                  <th
                    key={r}
                    className="px-2 py-2 text-center text-[11px] font-medium"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {ROLE_DEFINITIONS[r].label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERMISSION_CATALOG.map((perm) => (
                <tr key={perm.id} className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                  <td className="px-3 py-2">
                    <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                      {perm.label}
                    </div>
                    <div className="font-mono-tabular text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {perm.id}
                    </div>
                  </td>
                  {ROLES.map((r) => {
                    const allowed = ROLE_DEFINITIONS[r].permissions.includes(perm.id);
                    return (
                      <td key={r} className="px-2 py-2 text-center">
                        {allowed ? (
                          <Check className="mx-auto h-3.5 w-3.5" style={{ color: 'var(--status-up)' }} />
                        ) : (
                          <Minus className="mx-auto h-3.5 w-3.5 opacity-30" style={{ color: 'var(--text-muted)' }} />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>

      {/* Audit log stream */}
      <div className="min-h-0 xl:col-span-7 xl:flex xl:flex-col">
        <Panel
          title={t('安全操作审计日志 ({0})', auditLogs.length)}
          subtitle={t('自动记录身份切换、角色变更、令牌签发吊销及集群高危操作')}
          bodyClassName="divide-y overflow-y-auto"
        >
          {auditLogs.map((log) => (
            <div
              key={log.id}
              className="flex flex-col gap-1 px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:gap-3"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span className="font-mono-tabular shrink-0 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {formatTimeClock(log.timestamp)}
              </span>
              <Badge tone={log.result === 'allowed' ? 'up' : 'error'} mono className="w-fit shrink-0">
                {log.result.toUpperCase()}
              </Badge>
              <Badge tone={ROLE_DEFINITIONS[log.actorRole].tone} mono className="w-fit shrink-0">
                {log.actorUsername}
              </Badge>
              <div className="min-w-0 flex-1">
                <span className="font-mono-tabular font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {log.action}
                </span>
                <span className="mx-1.5" style={{ color: 'var(--text-muted)' }}>
                  →
                </span>
                <span className="font-mono-tabular" style={{ color: 'var(--brand-gold)' }}>
                  {log.target}
                </span>
                <span className="ml-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {observationText(log.detail)}
                </span>
              </div>
            </div>
          ))}
        </Panel>
      </div>
    </div>
  );
}
