import { getLocale, setLocale, t } from '@/i18n/locale';
import { Eye, Lock, Moon, Plus, ShieldCheck, Sun, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { VividLogo } from '@/components/ui/VividLogo';
import { useAuth } from '@/store/auth-store';
import { useConsole } from '@/store/console-store';
import { ClusterSwitcher } from './ClusterSwitcher';
import { UserMenu } from './UserMenu';

export function TopBar() {
  const { can, isLiveAuthMode, isAuthenticated } = useAuth();
  const {
    activeCluster,
    theme,
    isReadOnly,
    toggleTheme,
    toggleAccessMode,
    setAddClusterOpen,
  } = useConsole();

  const isLive = activeCluster.gateway.mode === 'live';
  const liveStatus = activeCluster.gateway.status;
  const canManageClusters = can('cluster:manage', activeCluster.name);
  const canToggleAccess = !isLive || (isAuthenticated && can('node:drain', activeCluster.name));

  return (
    <header
      className="flex h-12 shrink-0 items-center justify-between gap-3 border-b px-3.5"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Brand + Cluster Switcher */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex items-center gap-2">
          <VividLogo size={26} />
          <div className="leading-none">
            <span className="text-sm font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Vivid
            </span>
            <span
              className="ml-1.5 text-xs font-medium"
              style={{ color: 'var(--brand-gold)' }}
            >
              Console
            </span>
          </div>
        </div>

        <div className="h-5 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

        <ClusterSwitcher />

        <div className="hidden items-center gap-1.5 md:flex">
          <Badge
            tone={
              !isLive
                ? 'gold'
                : liveStatus === 'connected'
                  ? 'up'
                  : liveStatus === 'reconnecting' || liveStatus === 'connecting'
                    ? 'leaving'
                    : 'error'
            }
            dot
            pulse={isLive && (liveStatus === 'connected' || liveStatus === 'reconnecting')}
            mono
          >
            {!isLive
              ? t('待连接')
              : liveStatus === 'connected'
                ? 'LIVE · WS'
                : liveStatus === 'reconnecting'
                  ? 'RECONNECTING'
                  : liveStatus === 'connecting'
                    ? 'CONNECTING'
                    : 'DISCONNECTED'}
          </Badge>
          {activeCluster.gateway.tlsVerified && (
            <Badge tone="up">
              <ShieldCheck className="h-3 w-3" />
              HTTPS
            </Badge>
          )}
        </div>
      </div>

      {/* Right actions */}
      <div className="flex items-center gap-1.5">
        <select
          aria-label={t('语言')}
          value={getLocale()}
          onChange={event => setLocale(event.target.value === 'zh-CN' ? 'zh-CN' : 'en')}
          className="h-8 rounded-md border px-1.5 text-xs"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        >
          <option value="en" lang="en">English</option>
          <option value="zh-CN" lang="zh-CN">简体中文</option>
        </select>
        {canToggleAccess ? (
          <Button
            size="xs"
            variant={isReadOnly ? 'secondary' : 'ghost'}
            icon={isReadOnly ? <Eye className="h-3.5 w-3.5" /> : <Wrench className="h-3.5 w-3.5" />}
            onClick={toggleAccessMode}
            title={t('切换当前集群的只读观测 / 运维管理权限')}
          >
            <span className="hidden sm:inline">{isReadOnly ? t('只读模式') : t('运维模式')}</span>
          </Button>
        ) : (
          <span
            className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            title={t('公开观测网关已由服务端强制只读、限流并启用 O(1) 内存快照缓存')}
          >
            <Lock className="h-3 w-3" style={{ color: 'var(--brand-gold)' }} />
            <span className="hidden sm:inline"> {t('公开只读')} </span>
          </span>
        )}

        {(!isLiveAuthMode || canManageClusters) && (
          <Button
            size="xs"
            variant="secondary"
            disabled={!canManageClusters}
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => setAddClusterOpen(true)}
          >
            <span className="hidden sm:inline"> {t('接入集群')} </span>
          </Button>
        )}


        <UserMenu />

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? t('切换至亮色主题') : t('切换至暗色主题')}
          className="flex h-8 w-8 items-center justify-center rounded-md border transition-colors hover:brightness-110"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </button>
      </div>
    </header>
  );
}
