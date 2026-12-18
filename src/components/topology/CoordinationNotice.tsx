import { getLocale, t } from '@/i18n/locale';
import type { CoordinationState } from '@/types/coordination';

export function CoordinationNotice({ coordination }: { coordination: CoordinationState }) {
  const change = coordination.lastTransition;
  const leader = (id: number) => id ? 'NodeID ' + id : t('未知');

  return (
    <div
      role="status"
      className="rounded-lg border px-3 py-2 text-[11px] shadow-sm backdrop-blur-md"
      style={{
        backgroundColor: 'var(--bg-overlay)',
        borderColor: coordination.leaderNodeId ? 'var(--border-subtle)' : 'var(--brand-gold)',
        color: 'var(--text-secondary)',
      }}
    >
      <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
        Term {coordination.term} · Leader {leader(coordination.leaderNodeId)}
        {coordination.localRole === 'CANDIDATE' ? t(' · 本地正在竞选') : ''}
      </div>
      {change && (
        <div className="mt-1">
           {t('最近协调变化')} {new Date(change.observedAt).toLocaleTimeString(getLocale())} · Term {change.previousTerm} → {change.term}
          <br />
          Leader {leader(change.previousLeaderNodeId)} → {leader(change.leaderNodeId)}
        </div>
      )}
      <div className="mt-1" style={{ color: 'var(--text-muted)' }}>
         {t('本地真实观测 · 投票报文未采集')} </div>
    </div>
  );
}
