import { createHmac } from 'crypto';

/**
 * How outbound Solcertain requests are authenticated.
 * - bearer: `Authorization: Bearer <api key>` (original spec)
 * - hmac_sha256: the stored credential is a shared signing secret; each request carries an
 *   HMAC-SHA256 signature of the exact body bytes sent (optionally prefixed by a timestamp).
 */
export type PushAuthMode = 'bearer' | 'hmac_sha256';
export type SignatureFormat = 'sha256=hex' | 'hex' | 'base64';

export interface PushAuthSettings {
  authMode?: PushAuthMode;
  signatureHeader?: string;
  signatureFormat?: SignatureFormat;
  /** When set, a Unix-seconds timestamp is sent in this header and the signed string is `${timestamp}.${body}`. */
  signatureTimestampHeader?: string | null;
}

export const PUSH_AUTH_DEFAULTS: Required<PushAuthSettings> = {
  authMode: 'bearer',
  signatureHeader: 'X-Signature',
  signatureFormat: 'sha256=hex',
  signatureTimestampHeader: null,
};

const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const RESERVED = new Set(['authorization', 'content-type', 'content-length', 'host', 'accept', 'user-agent']);

export function validatePushAuthSettings(s: Record<string, any>): string[] {
  const errors: string[] = [];
  if (s.authMode !== undefined && !['bearer', 'hmac_sha256'].includes(s.authMode)) errors.push("authMode must be 'bearer' or 'hmac_sha256'");
  if (s.signatureFormat !== undefined && !['sha256=hex', 'hex', 'base64'].includes(s.signatureFormat))
    errors.push("signatureFormat must be 'sha256=hex', 'hex' or 'base64'");
  for (const k of ['signatureHeader', 'signatureTimestampHeader'] as const) {
    const v = s[k];
    if (v === undefined || (k === 'signatureTimestampHeader' && (v === null || v === ''))) continue;
    if (typeof v !== 'string' || !HEADER_NAME.test(v) || RESERVED.has(v.toLowerCase())) errors.push(`${k} must be a custom HTTP header name`);
  }
  if (s.endpointUrl !== undefined && s.endpointUrl !== null && s.endpointUrl !== '') {
    try {
      if (new URL(String(s.endpointUrl)).protocol !== 'https:') errors.push('endpointUrl must use HTTPS');
    } catch {
      errors.push('endpointUrl must be a valid URL');
    }
  }
  return errors;
}

export function signBody(secret: string, rawBody: string, format: SignatureFormat, timestamp: string | null) {
  const mac = createHmac('sha256', secret).update(timestamp ? `${timestamp}.${rawBody}` : rawBody, 'utf8');
  if (format === 'base64') return mac.digest('base64');
  const hex = mac.digest('hex');
  return format === 'sha256=hex' ? `sha256=${hex}` : hex;
}

/** Headers that authenticate one request, plus a copy safe to store in delivery logs. */
export function authHeaders(settings: PushAuthSettings, credential: string, rawBody: string, now = new Date()): { headers: Record<string, string>; sanitized: Record<string, string> } {
  const s = { ...PUSH_AUTH_DEFAULTS, ...settings };
  if (s.authMode !== 'hmac_sha256') {
    return { headers: { Authorization: `Bearer ${credential}` }, sanitized: { Authorization: `Bearer ****${credential.slice(-4)}` } };
  }
  const ts = s.signatureTimestampHeader ? String(Math.floor(now.getTime() / 1000)) : null;
  const signature = signBody(credential, rawBody, s.signatureFormat, ts);
  const headers: Record<string, string> = { [s.signatureHeader]: signature };
  if (ts && s.signatureTimestampHeader) headers[s.signatureTimestampHeader] = ts;
  // the signature is not a secret, but it is only useful for this exact body; keep it for support
  return { headers, sanitized: { ...headers } };
}
