import { t } from '@/i18n/locale';
export function TopologyLegend() {
  const items = [
    { label: 'Raft Leader', color: 'var(--brand-gold)', shape: 'diamond' },
    { label: t('UP · 直连可达'), color: 'var(--status-up)', shape: 'dot' },
    { label: t('JOINING 握手'), color: 'var(--status-joining)', shape: 'dot' },
    { label: t('LEAVING / 排空迁徙'), color: 'var(--status-leaving)', shape: 'ring' },
    { label: t('UNREACHABLE / 失联'), color: 'var(--status-error)', shape: 'dot' },
  ];

  return (
    <div
      className="pointer-events-none absolute bottom-3 left-3 hidden items-center gap-3 rounded-lg border px-3 py-1.5 text-[11px] md:flex"
      style={{
        backgroundColor: 'var(--bg-overlay)',
        borderColor: 'var(--border-subtle)',
        color: 'var(--text-secondary)',
      }}
    >
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          {item.shape === 'diamond' ? (
            <span
              className="inline-block h-2 w-2 rotate-45"
              style={{ backgroundColor: item.color }}
            />
          ) : item.shape === 'ring' ? (
            <span
              className="inline-block h-2.5 w-2.5 rounded-full border-2"
              style={{ borderColor: item.color }}
            />
          ) : (
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: item.color }}
            />
          )}
          {item.label}
        </span>
      ))}
    </div>
  );
}
