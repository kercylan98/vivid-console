import type { ReactNode } from 'react';

interface MetricChipProps {
  label: string;
  value: string | number;
  subvalue?: string;
  accent?: string;
  icon?: ReactNode;
}

export function MetricChip({ label, value, subvalue, accent, icon }: MetricChipProps) {
  return (
    <div
      className="flex min-w-0 items-center gap-2.5 border-r px-3.5 py-2 last:border-r-0"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      {icon && (
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: accent ?? 'var(--text-secondary)',
          }}
        >
          {icon}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[11px] leading-tight" style={{ color: 'var(--text-muted)' }}>
          {label}
        </div>
        <div className="flex items-baseline gap-1.5">
          <span
            className="font-mono-tabular shrink-0 whitespace-nowrap text-sm font-semibold leading-tight"
            style={{ color: accent ?? 'var(--text-primary)' }}
          >
            {value}
          </span>
          {subvalue && (
            <span className="font-mono-tabular truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {subvalue}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
