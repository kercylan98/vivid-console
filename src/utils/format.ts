import { t } from '@/i18n/locale';
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

export function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 5) return t('刚刚');
  if (diffSec < 60) return t('{0}s 前', diffSec);
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t('{0}m 前', diffMin);
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return t('{0}h 前', diffHour);
  return t('{0}d 前', Math.floor(diffHour / 24));
}

export function formatCountdown(expiresAt?: number, now = Date.now()): string {
  if (!expiresAt) return t('常驻');
  const remainSec = Math.floor((expiresAt - now) / 1000);
  if (remainSec <= 0) return t('即将到期');
  if (remainSec < 60) return t('{0}s 后到期', remainSec);
  const mins = Math.floor(remainSec / 60);
  if (mins < 60) return t('{0}m 后到期', mins);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function formatTimeClock(timestamp: number): string {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function shortInstanceId(id: string): string {
  if (id.length <= 14) return id;
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}
