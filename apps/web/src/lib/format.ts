const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });

export const money = (v: string | number | null | undefined, opts: { cents?: boolean; compact?: boolean } = {}) => {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return opts.compact ? compactUsd.format(n) : opts.cents ? usdCents.format(n) : usd.format(n);
};

/** DC watts → "8.40 kW" */
export const kw = (watts: number | string | null | undefined, digits = 2) => {
  if (watts === null || watts === undefined || watts === '') return '—';
  const n = Number(watts) / 1000;
  return `${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} kW`;
};

export const mw = (watts: number | string | null | undefined) => {
  const n = Number(watts ?? 0);
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)} MW` : kw(n, 1);
};

export const pct = (v: number | null | undefined, digits = 0) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(digits)}%`);
export const num = (v: number | string | null | undefined) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('en-US'));

let tz: string | undefined;
export const setDisplayTimezone = (t?: string) => (tz = t);

export const date = (v: string | Date | null | undefined) =>
  v ? new Date(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: tz }) : '—';
export const dateTime = (v: string | Date | null | undefined) =>
  v ? new Date(v).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz, timeZoneName: 'short' }) : '—';
export const time = (v: string | Date | null | undefined) => (v ? new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }) : '—');

const rtf = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' });
export const relative = (v: string | Date | null | undefined) => {
  if (!v) return '—';
  const diff = (new Date(v).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return date(v);
};

export const titleCase = (s: string | null | undefined) => (s ? s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—');
export const initials = (name?: string | null) => (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('');
export const address = (p?: { street?: string | null; city?: string | null; state?: string | null; zip?: string | null } | null) =>
  p ? [p.street, [p.city, [p.state, p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join(', ') : '—';
