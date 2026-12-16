import type { ReactNode } from 'react';
import type { SemanticMeta } from '@/config/status-meta';

interface BadgeProps {
  tone?: SemanticMeta['tone'];
  children: ReactNode;
  dot?: boolean;
  pulse?: boolean;
  mono?: boolean;
  className?: string;
}

const TONE_STYLES: Record<SemanticMeta['tone'], { bg: string; fg: string; dot: string; border: string }> = {
  up: {
    bg: 'var(--status-up-bg)',
    fg: 'var(--status-up)',
    dot: 'var(--status-up)',
    border: 'color-mix(in srgb, var(--status-up) 28%, transparent)',
  },
  joining: {
    bg: 'var(--status-joining-bg)',
    fg: 'var(--status-joining)',
    dot: 'var(--status-joining)',
    border: 'color-mix(in srgb, var(--status-joining) 28%, transparent)',
  },
  leaving: {
    bg: 'var(--status-leaving-bg)',
    fg: 'var(--status-leaving)',
    dot: 'var(--status-leaving)',
    border: 'color-mix(in srgb, var(--status-leaving) 32%, transparent)',
  },
  error: {
    bg: 'var(--status-error-bg)',
    fg: 'var(--status-error)',
    dot: 'var(--status-error)',
    border: 'color-mix(in srgb, var(--status-error) 32%, transparent)',
  },
  removed: {
    bg: 'var(--status-removed-bg)',
    fg: 'var(--text-secondary)',
    dot: 'var(--status-removed)',
    border: 'var(--border-subtle)',
  },
  gold: {
    bg: 'var(--brand-gold-subtle)',
    fg: 'var(--brand-gold)',
    dot: 'var(--brand-gold)',
    border: 'var(--border-brand)',
  },
};

export function Badge({
  tone = 'removed',
  children,
  dot = false,
  pulse = false,
  mono = false,
  className = '',
}: BadgeProps) {
  const palette = TONE_STYLES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium leading-4 ${
        mono ? 'font-mono-tabular' : ''
      } ${className}`}
      style={{
        backgroundColor: palette.bg,
        color: palette.fg,
        borderColor: palette.border,
      }}
    >
      {dot && (
        <span className="relative flex h-1.5 w-1.5 shrink-0">
          {pulse && (
            <span
              className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
              style={{ backgroundColor: palette.dot }}
            />
          )}
          <span
            className="relative inline-flex h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: palette.dot }}
          />
        </span>
      )}
      {children}
    </span>
  );
}
