import { buildSolcertainPayload, isoSeconds, isWithinCancellationWindow, SOLCERTAIN_FIELDS } from './solcertain.payload';

function fakeManager(row: Record<string, unknown> | undefined) {
  return { query: jest.fn().mockResolvedValue(row ? [row] : []) } as any;
}

const baseRow = {
  reference: 'CRM-48213',
  first_closed_won_at: new Date('2026-12-03T14:22:00.123Z'),
  first_name: 'Jane',
  last_name: 'Doe',
  zip: '02139',
  system_size_watts: 8400,
  contract_value: '28500.00',
  signed_at: new Date('2026-12-02T10:00:00Z'),
  installed_at: null,
};

describe('Solcertain payload builder', () => {
  it('emits exactly the nine specification fields with spec types', async () => {
    const { payload, errors } = await buildSolcertainPayload(fakeManager(baseRow), 'org', 'deal', 'closed_won', 'lp_9f3e21');
    expect(errors).toEqual([]);
    expect(Object.keys(payload!).sort()).toEqual([...SOLCERTAIN_FIELDS].sort());
    expect(payload).toEqual({
      deal_id: 'CRM-48213',
      lead_id: 'lp_9f3e21',
      stage: 'closed_won',
      system_size_watts: 8400,
      contract_value_usd: 28500,
      closed_at: '2026-12-03T14:22:00Z',
      installed_at: null,
      customer_name: 'Jane Doe',
      customer_zip: '02139',
    });
    expect(typeof payload!.customer_zip).toBe('string');
    expect(Number.isInteger(payload!.system_size_watts)).toBe(true);
  });

  it('trims ZIP+4 to five digits and keeps leading zeros', async () => {
    const { payload } = await buildSolcertainPayload(fakeManager({ ...baseRow, zip: '02139-4307' }), 'o', 'd', 'closed_won', 'x');
    expect(payload!.customer_zip).toBe('02139');
  });

  it('formats closed_at as ISO 8601 without milliseconds', () => {
    expect(isoSeconds(new Date('2026-01-02T03:04:05.678Z'))).toBe('2026-01-02T03:04:05Z');
  });

  it('includes installed_at for installed events and requires it', async () => {
    const ok = await buildSolcertainPayload(fakeManager({ ...baseRow, installed_at: new Date('2027-01-15T12:00:00Z') }), 'o', 'd', 'installed', 'x');
    expect(ok.payload!.installed_at).toBe('2027-01-15T12:00:00Z');
    expect(ok.payload!.closed_at).toBe('2026-12-03T14:22:00Z');
    const missing = await buildSolcertainPayload(fakeManager(baseRow), 'o', 'd', 'installed', 'x');
    expect(missing.payload).toBeNull();
    expect(missing.errors.map((e) => e.field)).toContain('installed_at');
  });

  it('reports every missing required value and never builds a partial payload', async () => {
    const { payload, errors } = await buildSolcertainPayload(
      fakeManager({ ...baseRow, zip: null, last_name: '', system_size_watts: null, contract_value: null }),
      'o', 'd', 'closed_won', null,
    );
    expect(payload).toBeNull();
    expect(errors.map((e) => e.field).sort()).toEqual(['contract_value_usd', 'customer_name', 'customer_zip', 'lead_id', 'system_size_watts'].sort());
  });
});

describe('Cancellation window', () => {
  const closed = new Date('2026-01-01T12:00:00Z');
  const w = { days: 90, mode: 'elapsed' as const, timezone: 'America/New_York' };

  it('elapsed: exactly 90×24h is eligible, one second later is not', () => {
    expect(isWithinCancellationWindow(closed, new Date(closed.getTime() + 90 * 86_400_000), w)).toBe(true);
    expect(isWithinCancellationWindow(closed, new Date(closed.getTime() + 90 * 86_400_000 + 1000), w)).toBe(false);
  });

  it('45 days eligible, 120 days not', () => {
    expect(isWithinCancellationWindow(closed, new Date(closed.getTime() + 45 * 86_400_000), w)).toBe(true);
    expect(isWithinCancellationWindow(closed, new Date(closed.getTime() + 120 * 86_400_000), w)).toBe(false);
  });

  it('calendar_days: any time on day 90 (org timezone) is eligible, day 91 is not', () => {
    const cw = { ...w, mode: 'calendar_days' as const };
    // closed 2026-01-01 07:00 local; day 90 = 2026-04-01 local
    expect(isWithinCancellationWindow(closed, new Date('2026-04-02T03:59:00Z'), cw)).toBe(true); // 23:59 EDT Apr 1
    expect(isWithinCancellationWindow(closed, new Date('2026-04-02T04:01:00Z'), cw)).toBe(false); // 00:01 EDT Apr 2
  });
});
