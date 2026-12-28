import { createHmac } from 'crypto';
import { SolcertainAdapter } from './solcertain.adapter';
import { toCustomCrmBody } from './solcertain.custom-crm';
import type { SolcertainPayload } from './solcertain.payload';

const base: SolcertainPayload = {
  deal_id: 'GB-10001', lead_id: 'fbe82f95', stage: 'closed_won', system_size_watts: 8200, contract_value_usd: 25000,
  closed_at: '2026-12-21T19:31:15Z', installed_at: null, customer_name: 'Test Person', customer_zip: '19103',
};
const installed: SolcertainPayload = { ...base, stage: 'installed', system_size_watts: 8000, installed_at: '2026-12-21T19:33:15Z' };

describe('custom-CRM webhook body', () => {
  it('sends closed_won in the partner envelope and field names', () => {
    expect(toCustomCrmBody(base, 'evt-1')).toEqual({
      event_type: 'deal.closed_won', event_id: 'evt-1', occurred_at: base.closed_at,
      deal: {
        partner_deal_id: 'GB-10001', solcertain_lead_id: 'fbe82f95', billable_quantity: 8200,
        deal_name: 'Test Person', closed_won_at: base.closed_at, stage: 'Closed Won',
      },
    });
  });

  it('sends installation as installation_confirmed with the installed watts', () => {
    const b = toCustomCrmBody(installed, 'evt-2') as any;
    expect(b.event_type).toBe('deal.installation_confirmed');
    expect(b.occurred_at).toBe(installed.installed_at);
    expect(b.deal.billable_quantity).toBe(8000);
    expect(b.deal.stage).toBeUndefined();
  });

  it('has no body for a cancellation', () => {
    expect(toCustomCrmBody({ ...base, stage: 'cancelled' }, 'evt-3')).toBeNull();
  });
});

describe('delivery in custom-CRM format', () => {
  const adapter = new SolcertainAdapter({ delivery: { timeoutMs: 1000 } } as any, {} as any, {} as any);
  const target = {
    url: 'https://partner.example.test/partner/webhooks/custom/x', payloadFormat: 'vs_custom_crm',
    auth: { authMode: 'hmac_sha256', signatureHeader: 'X-VS-Signature', signatureTimestampHeader: 'X-VS-Timestamp', signatureFormat: 'sha256=hex' },
  };
  const event = (payload: SolcertainPayload) => ({ id: 'evt-1', payload }) as any;
  const reply = (body: string) => jest.spyOn(global, 'fetch').mockResolvedValue(new Response(body, { status: 200 }));
  afterEach(() => jest.restoreAllMocks());

  it('signs exactly the bytes it sends and accepts received=true', async () => {
    const fetchSpy = reply('{"received":true,"events":1}');
    const r = await adapter.deliver(event(base), target, 'secret');
    expect(r.outcome).toBe('success');
    const init = fetchSpy.mock.calls[0][1] as any;
    expect(JSON.parse(init.body).event_type).toBe('deal.closed_won');
    const ts = init.headers['X-VS-Timestamp'];
    expect(init.headers['X-VS-Signature']).toBe('sha256=' + createHmac('sha256', 'secret').update(`${ts}.${init.body}`).digest('hex'));
  });

  it('does not treat a 200 without received=true as delivered', async () => {
    reply('OK');
    const r = await adapter.deliver(event(base), target, 'secret');
    expect(r.outcome).toBe('retryable_failure');
    expect(r.needsAdminAttention).toBe(true);
  });

  it('holds a cancellation without calling the partner', async () => {
    const fetchSpy = reply('{"received":true}');
    const r = await adapter.deliver(event({ ...base, stage: 'cancelled' }), target, 'secret');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.outcome).toBe('permanent_failure');
    expect(r.needsAdminAttention).toBe(true);
  });

  it('still sends the flat nine fields by default', async () => {
    const fetchSpy = reply('{"received":true}');
    await adapter.deliver(event(base), { url: target.url, auth: {} }, 'key');
    expect(JSON.parse((fetchSpy.mock.calls[0][1] as any).body)).toEqual(base);
  });
});
