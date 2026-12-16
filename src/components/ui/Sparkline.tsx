interface SparklineProps {
  data: number[];
  color: string;
  height?: number;
  unit?: string;
  label?: string;
}

export function Sparkline({ data, color, height = 84, unit = '', label }: SparklineProps) {
  const safeData = data.length >= 2 ? data : [0, ...data, 0];
  const min = Math.min(...safeData);
  const max = Math.max(...safeData);
  const span = Math.max(max - min, 1);

  const w = 320;
  const h = height;
  const padY = 8;

  const points = safeData.map((v, i) => {
    const x = (i / (safeData.length - 1)) * w;
    const y = h - padY - ((v - min) / span) * (h - padY * 2);
    return { x, y };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${w} ${h} L 0 ${h} Z`;
  const last = points[points.length - 1];
  const latestVal = safeData[safeData.length - 1];

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full overflow-visible"
        style={{ height }}
        role="img"
        aria-label={label ? `${label}: ${latestVal}${unit}` : undefined}
      >
        <defs>
          <linearGradient id={`grad-${color.replace(/[^a-zA-Z0-9]/g, '')}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.26" />
            <stop offset="100%" stopColor={color} stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <line x1="0" y1={h * 0.33} x2={w} y2={h * 0.33} stroke="var(--border-subtle)" strokeDasharray="3 4" />
        <line x1="0" y1={h * 0.66} x2={w} y2={h * 0.66} stroke="var(--border-subtle)" strokeDasharray="3 4" />
        <path d={areaPath} fill={`url(#grad-${color.replace(/[^a-zA-Z0-9]/g, '')})`} />
        <path d={linePath} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={last.x} cy={last.y} r="3.5" fill={color} />
      </svg>
    </div>
  );
}
