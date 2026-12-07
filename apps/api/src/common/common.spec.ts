import { randomBytes } from 'crypto';
import { backoffDelay } from '@/modules/integrations/delivery.service';
import { base32Encode, hashPassword, SecretBox, totp, verifyPassword, verifyTotp } from './crypto';
import { normalizeEmail, normalizePhone, zip5 } from './normalize';
import { redact } from './logger';

describe('backoffDelay', () => {
  it('grows exponentially within [d/2, d] and is capped', () => {
    for (let n = 1; n <= 20; n++) {
      const d = Math.min(6 * 3600_000, 30_000 * 2 ** (n - 1));
      expect(backoffDelay(n, 30_000, 6 * 3600_000, () => 0)).toBe(d / 2);
      expect(backoffDelay(n, 30_000, 6 * 3600_000, () => 1)).toBe(d);
      const v = backoffDelay(n, 30_000, 6 * 3600_000);
      expect(v).toBeGreaterThanOrEqual(d / 2);
      expect(v).toBeLessThanOrEqual(d);
    }
  });
});

describe('SecretBox', () => {
  const k1 = randomBytes(32);
  const k2 = randomBytes(32);
  it('round-trips and never contains the plaintext', () => {
    const box = new SecretBox(k1, 1);
    const ct = box.encrypt('sk_live_super_secret');
    expect(ct).not.toContain('super_secret');
    expect(ct.startsWith('v1:')).toBe(true);
    expect(box.decrypt(ct)).toBe('sk_live_super_secret');
  });
  it('decrypts values encrypted with the previous key after rotation', () => {
    const old = new SecretBox(k1, 1).encrypt('old-secret');
    const rotated = new SecretBox(k2, 2, { key: k1, version: 1 });
    expect(rotated.decrypt(old)).toBe('old-secret');
    expect(rotated.encrypt('x').startsWith('v2:')).toBe(true);
    expect(() => new SecretBox(k2, 2).decrypt(old)).toThrow();
  });
  it('detects tampering', () => {
    const box = new SecretBox(k1, 1);
    const parts = box.encrypt('abc').split(':');
    parts[3] = Buffer.from('xyz').toString('base64url');
    expect(() => box.decrypt(parts.join(':'))).toThrow();
  });
  it('rejects wrong key sizes', () => {
    expect(() => new SecretBox(randomBytes(16), 1)).toThrow();
  });
});

describe('passwords & TOTP', () => {
  it('hashes with scrypt and verifies', async () => {
    const h = await hashPassword('correct horse battery staple');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('correct horse battery staple', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
  });
  it('verifies current TOTP codes and rejects others', () => {
    const secret = base32Encode(randomBytes(20));
    const code = totp(secret);
    expect(verifyTotp(secret, code)).toBe(true);
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    expect(verifyTotp(secret, wrong, 0)).toBe(false);
  });
});

describe('normalization', () => {
  it('zip5 keeps leading zeros and handles ZIP+4', () => {
    expect(zip5('02139')).toBe('02139');
    expect(zip5('02139-4307')).toBe('02139');
    expect(zip5('2139')).toBeNull();
    expect(zip5(null)).toBeNull();
  });
  it('normalizes US phones to E.164', () => {
    expect(normalizePhone('(555) 123-4567')).toBe('+15551234567');
    expect(normalizePhone('1-555-123-4567')).toBe('+15551234567');
    expect(normalizePhone('123')).toBeNull();
  });
  it('normalizes emails', () => {
    expect(normalizeEmail('  Jane@Example.COM ')).toBe('jane@example.com');
    expect(normalizeEmail('')).toBeNull();
  });
});

describe('log redaction', () => {
  it('masks secrets and bearer tokens', () => {
    const out = redact({ authorization: 'Bearer abc', nested: { apiKey: 'k', ok: 'Bearer zzz.yyy' }, password: 'p' }) as any;
    expect(out.authorization).toBe('[REDACTED]');
    expect(out.password).toBe('[REDACTED]');
    expect(out.nested.apiKey).toBe('[REDACTED]');
    expect(out.nested.ok).toBe('Bearer [REDACTED]');
  });
});

describe('mock Solcertain validator', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { validate } = require('../../../mock-solcertain/server.js');
  const good = {
    deal_id: 'CRM-1', lead_id: 'lp_1', stage: 'closed_won', system_size_watts: 8400, contract_value_usd: 28500,
    closed_at: '2026-12-03T14:22:00Z', installed_at: null, customer_name: 'Jane Doe', customer_zip: '02139',
  };
  it('accepts the specification example', () => expect(validate(good)).toEqual([]));
  it('rejects extra fields', () => expect(validate({ ...good, ssn: '123' }).join()).toMatch(/unexpected field ssn/));
  it('rejects numeric ZIP', () => expect(validate({ ...good, customer_zip: 2139 }).join()).toMatch(/customer_zip/));
  it('rejects fractional watts', () => expect(validate({ ...good, system_size_watts: 8400.5 }).join()).toMatch(/system_size_watts/));
});
