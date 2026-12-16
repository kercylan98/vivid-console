import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'warning';
type ButtonSize = 'xs' | 'sm' | 'md';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
}

const SIZE_CLASS: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-xs gap-1.5',
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-9 px-3.5 text-sm gap-2',
};

export function Button({
  variant = 'secondary',
  size = 'sm',
  icon,
  children,
  className = '',
  style,
  ...rest
}: ButtonProps) {
  const variantStyle =
    variant === 'primary'
      ? {
          backgroundColor: 'var(--brand-gold)',
          color: 'var(--on-brand-gold)',
          borderColor: 'var(--brand-gold)',
        }
      : variant === 'danger'
        ? {
            backgroundColor: 'var(--status-error-bg)',
            color: 'var(--status-error)',
            borderColor: 'color-mix(in srgb, var(--status-error) 35%, transparent)',
          }
        : variant === 'warning'
          ? {
              backgroundColor: 'var(--status-leaving-bg)',
              color: 'var(--status-leaving)',
              borderColor: 'color-mix(in srgb, var(--status-leaving) 35%, transparent)',
            }
          : variant === 'ghost'
            ? {
                backgroundColor: 'transparent',
                color: 'var(--text-secondary)',
                borderColor: 'transparent',
              }
            : {
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-primary)',
                borderColor: 'var(--border-subtle)',
              };

  return (
    <button
      type="button"
      className={`inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md border font-medium transition-colors duration-150 hover:brightness-110 disabled:opacity-45 ${SIZE_CLASS[size]} ${className}`}
      style={{ ...variantStyle, ...style }}
      {...rest}
    >
      {icon && <span className="shrink-0">{icon}</span>}
      {children}
    </button>
  );
}
