import { createHmac } from 'crypto';
import { authHeaders, signBody, validatePushAuthSettings } from './solcertain.signing';

const body = JSON.stringify({ deal_id: 'GB-10001', stage: 'closed_won' });
const secret = 'whsec_test_secret_123456';

describe('Solcertain push request signing', () => {
  it('uses a bearer token by default and masks it in logs', () => {
    const r = authHeaders({}, 'key_abcdef1234', body);
    expect(r.headers).toEqual({ Authorization: 'Bearer key_abcdef1234' });
    expect(r.sanitized.Authorization).toBe('Bearer ****1234');
  });

  it('signs the exact body with HMAC-SHA256 (sha256=<hex>) and sends no bearer token', () => {
    const r = authHeaders({ authMode: 'hmac_sha256' }, secret, body);
    const expected = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
    expect(r.headers).toEqual({ 'X-Signature': expected });
    expect(JSON.stringify(r.sanitized)).not.toContain(secret);
  });

  it('signs "<timestamp>.<body>" when a timestamp header is configured', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    const r = authHeaders({ authMode: 'hmac_sha256', signatureHeader: 'X-VS-Signature', signatureTimestampHeader: 'X-VS-Timestamp', signatureFormat: 'hex' }, secret, body, now);
    const ts = String(now.getTime());
    expect(ts).toBe('1797422400000');
    expect(r.headers['X-VS-Timestamp']).toBe(ts);
    expect(r.headers['X-VS-Signature']).toBe(createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex'));
  });

  it('supports base64 digests', () => {
    expect(signBody(secret, body, 'base64', null)).toBe(createHmac('sha256', secret).update(body).digest('base64'));
  });

  it('rejects unsafe or invalid settings', () => {
    expect(validatePushAuthSettings({ authMode: 'hmac_sha256', signatureHeader: 'X-Signature', signatureTimestampHeader: null })).toEqual([]);
    expect(validatePushAuthSettings({ authMode: 'basic' })).toHaveLength(1);
    expect(validatePushAuthSettings({ signatureHeader: 'Authorization' })).toHaveLength(1);
    expect(validatePushAuthSettings({ signatureHeader: 'X Bad' })).toHaveLength(1);
    expect(validatePushAuthSettings({ signatureFormat: 'md5' })).toHaveLength(1);
    expect(validatePushAuthSettings({ endpointUrl: 'http://example.com/hook' })).toEqual(['endpointUrl must use HTTPS']);
    expect(validatePushAuthSettings({ endpointUrl: 'https://api.example.com/partner/webhooks/custom/x' })).toEqual([]);
  });
});
