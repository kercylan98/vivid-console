import type { SVGProps } from 'react';

interface VividLogoProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

/**
 * Official Vivid V-Actor vector mark themed in Burnished Gold.
 * Derived directly from vivid/assets/logo-icon.svg geometry.
 */
export function VividLogo({ size = 28, className = '', ...rest }: VividLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 120 120"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      {...rest}
    >
      <circle cx="60" cy="60" r="54" fill="var(--brand-gold-subtle)" stroke="var(--border-brand)" strokeWidth="2.5" />
      <line x1="42" y1="48" x2="60" y2="30" stroke="var(--brand-gold)" strokeWidth="1.8" opacity="0.45" strokeDasharray="3,3" />
      <line x1="60" y1="30" x2="78" y2="48" stroke="var(--brand-gold)" strokeWidth="1.8" opacity="0.45" strokeDasharray="3,3" />
      <line x1="42" y1="48" x2="60" y2="72" stroke="var(--brand-gold)" strokeWidth="1.8" opacity="0.45" strokeDasharray="3,3" />
      <line x1="78" y1="48" x2="60" y2="72" stroke="var(--brand-gold)" strokeWidth="1.8" opacity="0.45" strokeDasharray="3,3" />
      <path
        d="M 30 36 L 60 84 L 90 36"
        stroke="var(--brand-gold)"
        strokeWidth="6.5"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="42" cy="48" r="4.5" fill="var(--brand-gold-soft)" />
      <circle cx="60" cy="30" r="4.5" fill="var(--brand-gold)" />
      <circle cx="78" cy="48" r="4.5" fill="var(--brand-gold-soft)" />
      <circle cx="60" cy="72" r="4.5" fill="var(--brand-gold)" />
      <circle cx="60" cy="56" r="3.5" fill="var(--text-primary)" />
    </svg>
  );
}
