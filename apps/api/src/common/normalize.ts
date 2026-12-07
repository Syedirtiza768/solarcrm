export function normalizeEmail(email?: string | null) {
  const e = email?.trim().toLowerCase();
  return e ? e : null;
}

/** US phone normalization to E.164 (+1XXXXXXXXXX). Returns null if not a plausible US number. */
export function normalizePhone(phone?: string | null) {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits.length >= 7 ? `+${digits}` : null;
}

/** First five digits of a US ZIP, preserving leading zeros. */
export function zip5(zip?: string | null) {
  if (zip == null) return null;
  const m = String(zip).trim().match(/^(\d{5})(?:-?\d{4})?$/);
  return m ? m[1] : null;
}

export function normalizeAddress(street?: string | null, zip?: string | null) {
  if (!street) return null;
  return `${street.toLowerCase().replace(/[^a-z0-9]/g, '')}|${zip5(zip) ?? ''}`;
}

export const kwToWatts = (kw: number) => Math.round(kw * 1000);
export const wattsToKw = (w: number) => Math.round(w) / 1000;
