import { getLocale, t } from '@/i18n/locale';
import { CoordinationNotice } from '@/components/topology/CoordinationNotice';
import { quorumHealth } from '@/utils/telemetry';
import { ArrowUpCircle, CheckCircle2, Database, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Panel } from '@/components/ui/Panel';
import { useConsole } from '@/store/console-store';
import { formatCompactNumber } from '@/utils/format';

export function QuorumPanel() {
  const { activeCluster, isReadOnly, promoteLearner } = useConsole();
  const { coordination } = activeCluster;

  const voterCount = coordination.members.filter((m) => m.isVoter).length;
  const quorumRequired = Math.floor(voterCount / 2) + 1;

  return (
    <Panel
      title={t('控制组 · Raft 协调与多数派配置')}
      subtitle={t('管理 Voter / Learner 角色与 WAL 日志复制进度（成员发现不自动授予投票权）')}
      actions={
        <Badge tone={quorumHealth(activeCluster) === null ? 'gold' : quorumHealth(activeCluster) ? 'up' : 'error'} dot mono>
          {quorumHealth(activeCluster) === null ? t('多数派可用性未验证') : quorumHealth(activeCluster)
            ? t('多数派读取已验证（需 ≥{0} 票）', quorumRequired)
            : t('多数派读取失败')}
        </Badge>
      }
      bodyClassName="p-4 space-y-4 overflow-y-auto"
    >
      <CoordinationNotice coordination={coordination}/>
      {/* Key Raft metadata strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <CoordStat label={t('当前任期 (Term)')} value={`#${coordination.term}`} accent="var(--brand-gold)" />
        <CoordStat label={t('当前 Leader')} value={coordination.leaderNodeId ? `NodeID ${coordination.leaderNodeId}` : t('未知')} />
        <CoordStat label="Commit / Applied" value={formatCompactNumber(coordination.commitIndex)} />
        <CoordStat
          label={t('配置版本 / 心跳')}
          value={`v${coordination.configurationVersion} · ${coordination.heartbeatIntervalMs === null ? t('心跳未观测') : `${coordination.heartbeatIntervalMs}ms`}`}
        />
      </div>

      {coordination.quorumCheck && <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
         {t('多数派读取检查：')} {new Date(coordination.quorumCheck.checkedAt).toLocaleTimeString(getLocale())} · {coordination.quorumCheck.state} · Term {coordination.quorumCheck.term} · Index {coordination.quorumCheck.index} {t('。仅代表本次读取，不提供后续操作授权。')} </p>}
      {/* Coordination members list */}
      <div
        className="divide-y rounded-lg border"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {coordination.members.map((m) => {
          const lag = m.matchIndex === null ? null : Math.max(0, coordination.commitIndex - m.matchIndex);
          return (
            <div
              key={m.nodeId}
              className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
            >
              <div className="flex items-center gap-3">
                <span
                  className="font-mono-tabular flex h-7 w-7 items-center justify-center rounded-md border font-bold"
                  style={{
                    backgroundColor:
                      m.role === 'LEADER' ? 'var(--brand-gold-subtle)' : 'var(--bg-surface)',
                    borderColor:
                      m.role === 'LEADER' ? 'var(--brand-gold)' : 'var(--border-subtle)',
                    color: m.role === 'LEADER' ? 'var(--brand-gold)' : 'var(--text-primary)',
                  }}
                >
                  {m.nodeId}
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {m.address}
                    </span>
                    <Badge
                      tone={
                        m.role === 'LEADER'
                          ? 'gold'
                          : m.role === 'LEARNER'
                            ? 'joining'
                            : 'up'
                      }
                      mono
                    >
                      {m.role}
                    </Badge>
                    <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {m.dataCenter}
                    </span>
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {m.matchIndex === null ? t('复制进度未提供') : t('MatchIndex: {0} · 复制延迟: {1} 条目', m.matchIndex.toLocaleString(getLocale()), lag)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <span
                  className="inline-flex items-center gap-1 text-[11px] font-medium"
                  style={{ color: m.online === null ? 'var(--text-muted)' : m.online ? 'var(--status-up)' : 'var(--status-error)' }}
                >
                  {m.online === null ? null : m.online ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                  {m.online === null ? t('在线状态未知') : m.online ? t('在线') : t('离线')}
                </span>
                {!m.isVoter && m.online !== false && (
                  <Button
                    size="xs"
                    variant="primary"
                    disabled={isReadOnly}
                    icon={<ArrowUpCircle className="h-3.5 w-3.5" />}
                    onClick={() => promoteLearner(m.nodeId)}
                  >
                     {t('晋升为 Voter')} </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div
        className="flex items-center gap-2 rounded-md border px-3 py-2 text-[11px]"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        <Database className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--brand-gold)' }} />
        <span>
           {t('竞选超时窗口')} {coordination.electionMinMs === null || coordination.electionMaxMs === null ? t('未观测') : `${coordination.electionMinMs}ms – ${coordination.electionMaxMs}ms`}  {t('· 联合配置状态：')} {coordination.joint ? t('变更进行中 (Joint)') : t('稳定 (Stable)')}
        </span>
      </div>
    </Panel>
  );
}

function CoordStat({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div
      className="rounded-lg border px-3 py-2.5"
      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
        {label}
      </div>
      <div
        className="font-mono-tabular mt-1 text-sm font-semibold"
        style={{ color: accent ?? 'var(--text-primary)' }}
      >
        {value}
      </div>
    </div>
  );
}
