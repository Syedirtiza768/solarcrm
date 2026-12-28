/**
 * Phase 1 acceptance scenarios A–J (docs/01-product-requirements.md, master prompt §19)
 * against the real AppModule, PostgreSQL and an in-process mock Solcertain endpoint.
 */
import { INestApplication } from '@nestjs/common';
import { tmpdir } from 'os';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { SecretBox } from '@/common/crypto';
import { DeliveryService } from '@/modules/integrations/delivery.service';
import { DeliveryWorker } from '@/modules/integrations/delivery.worker';
import { IntegrationEvent } from '@/modules/integrations/integration.entities';
import { SolcertainAdapter } from '@/modules/integrations/providers/solcertain/solcertain.adapter';
import { isoSeconds, SOLCERTAIN_FIELDS } from '@/modules/integrations/providers/solcertain/solcertain.payload';
import { createUser, provisionOrganization, setCredential } from '@/modules/organizations/provisioning';
import { bootstrapTestApp, daysAgo, login, TEST_PASSWORD } from './helpers';

process.env.LOCAL_STORAGE_DIR = join(tmpdir(), 'solaros-test-storage');

type Agent = Awaited<ReturnType<typeof login>>;

let app: INestApplication;
let ds: DataSource;
let mock: any;
let worker: DeliveryWorker;
let A: Awaited<ReturnType<typeof provisionOrganization>>;
let B: Awaited<ReturnType<typeof provisionOrganization>>;
let admin: Agent, rep: Agent, ops: Agent, integ: Agent, adminB: Agent;
const users: Record<string, string> = {};
let seq = 0;

const drain = () => worker.drain(12);


const eventsFor = (dealId: string) => ds.getRepository(IntegrationEvent).find({ where: { dealId }, order: { sequence: 'ASC' } });

beforeAll(async () => {
  ({ app, ds, mock } = await bootstrapTestApp());
  worker = app.get(DeliveryWorker);
  const box = app.get(SecretBox);
  await ds.transaction(async (m) => {
    A = await provisionOrganization(m, { name: 'Test Solar A', slug: 'test-a', prefix: 'CRM' });
    B = await provisionOrganization(m, { name: 'Test Solar B', slug: 'test-b', prefix: 'TSB' });
    const mk = async (key: string, email: string, role: string, org = A, extra: object = {}) =>
      (users[key] = (await createUser(m, org.org.id, { email, firstName: key, lastName: 'Tester', password: TEST_PASSWORD, roles: [org.roles[role]], ...extra })).id);
    await mk('admin', 'admin@a.test', 'company_admin');
    await mk('rep', 'rep@a.test', 'sales_rep', A, { receivesLeads: true });
    await mk('rep2', 'rep2@a.test', 'sales_rep');
    await mk('ops', 'ops@a.test', 'operations_manager');
    await mk('integ', 'integ@a.test', 'integration_admin');
    await mk('adminB', 'admin@b.test', 'company_admin', B);
    await setCredential(m, box, A.solcertainConnection, 'api_key', 'mock', 'mock_test_key_0001');
    await m.query(`UPDATE integration_connections SET status = 'active' WHERE id = $1`, [A.solcertainConnection.id]);
  });
  admin = await login(app, 'admin@a.test');
  rep = await login(app, 'rep@a.test');
  ops = await login(app, 'ops@a.test');
  integ = await login(app, 'integ@a.test');
  adminB = await login(app, 'admin@b.test');
});

afterEach(() => mock?.setMode('ok'));

afterAll(async () => {
  await app?.close();
  mock?.server.closeAllConnections?.();
  await new Promise((r) => mock?.server.close(r));
});

interface DealOpts {
  provider?: string;
  externalId?: string | null;
  zip?: string;
  watts?: number;
  value?: string;
  closedAt?: string;
  signedAt?: string;
  firstName?: string;
  lastName?: string;
}

async function createLead(o: DealOpts) {
  const n = ++seq;
  const res = await admin.post('/api/v1/leads').send({
    contact: { firstName: o.firstName ?? `First${n}`, lastName: o.lastName ?? `Last${n}`, email: `person${n}@example.com`, phone: `(555) 300-${String(1000 + n)}` },
    property: { street: `${n} Test St`, city: 'Cambridge', state: 'MA', zip: o.zip ?? '02139' },
    providerId: A.providers[o.provider ?? 'solcertain'].id,
    ...(o.externalId === null ? {} : { externalId: o.externalId ?? `lp_test_${n}` }),
  });
  expect(res.status).toBe(201);
  return res.body.lead;
}

async function signedDeal(o: DealOpts = {}) {
  const lead = await createLead(o);
  const conv = await admin.post(`/api/v1/leads/${lead.id}/convert`).send({});
  expect(conv.status).toBe(201);
  const dealId = conv.body.id;
  const k = await admin.post(`/api/v1/deals/${dealId}/contracts`).send({ systemSizeWatts: o.watts ?? 8400, contractValue: o.value ?? '28500.00', financingType: 'cash' });
  expect(k.status).toBe(201);
  const s = await admin.post(`/api/v1/contracts/${k.body.id}/sign`).send({ signedAt: o.signedAt ?? daysAgo(1) });
  expect(s.status).toBe(200);
  return { lead, dealId };
}

async function closedDeal(o: DealOpts = {}) {
  const d = await signedDeal(o);
  const c = await admin.post(`/api/v1/deals/${d.dealId}/close-won`).send(o.closedAt ? { closedAt: o.closedAt } : {});
  expect(c.status).toBe(200);
  return { ...d, deal: c.body };
}

describe('Scenario A — successful Solcertain lead conversion', () => {
  let ctx: { dealId: string; leadId: string; closedAt: string; reference: string };

  it('ingests the lead, preserves the external ID, creates contact + property and assigns a rep', async () => {
    const lead = await createLead({ externalId: 'lp_9f3e21', firstName: 'Jane', lastName: 'Doe' });
    expect(lead.contact.fullName).toBe('Jane Doe');
    expect(lead.propertyId).toBeTruthy();
    expect(lead.ownerId).toBe(users.rep);
    expect(lead.externalReferences.map((r: any) => r.external_id)).toEqual(['lp_9f3e21']);
    const prop = await admin.get(`/api/v1/properties/${lead.propertyId}`);
    expect(prop.body.zip).toBe('02139');

    const conv = await admin.post(`/api/v1/leads/${lead.id}/convert`).send({});
    expect(conv.status).toBe(201);
    expect(conv.body.leadProvider).toMatchObject({ key: 'solcertain', externalId: 'lp_9f3e21' });
    const dealId = conv.body.id;
    for (const key of ['qualified', 'appointment_scheduled', 'appointment_completed', 'proposal_presented', 'contract_pending']) {
      const t = await admin.post(`/api/v1/deals/${dealId}/transition`).send({ stageKey: key });
      expect(t.status).toBe(200);
    }
    // Closed Won is refused without a signed contract
    const early = await admin.post(`/api/v1/deals/${dealId}/close-won`).send({});
    expect(early.status).toBe(422);
    expect(await eventsFor(dealId)).toHaveLength(0);

    const k = await admin.post(`/api/v1/deals/${dealId}/contracts`).send({ systemSizeWatts: 8400, contractValue: '28500.00' });
    await admin.post(`/api/v1/contracts/${k.body.id}/sign`).send({ signedAt: daysAgo(11) });
    const closedAt = daysAgo(10);
    const c = await admin.post(`/api/v1/deals/${dealId}/close-won`).send({ closedAt });
    expect(c.status).toBe(200);
    expect(c.body.status).toBe('won');
    expect(c.body.project).toBeTruthy();
    ctx = { dealId, leadId: lead.id, closedAt, reference: c.body.reference };
  });

  it('records a durable event in the same transaction and delivers the exact payload', async () => {
    const [evt] = await eventsFor(ctx.dealId);
    expect(evt).toMatchObject({ eventKey: 'closed_won', status: 'pending', sequence: 1 });
    await drain();
    const [delivered] = await eventsFor(ctx.dealId);
    expect(delivered.status).toBe('delivered');
    expect(delivered.externalEventId).toMatch(/^mock_evt_/);
    expect(delivered.deliveredEnvironment).toBe('mock');
    const received = mock.events.get(`${ctx.reference}|closed_won`);
    expect(Object.keys(received.payload).sort()).toEqual([...SOLCERTAIN_FIELDS].sort());
    expect(received.payload).toEqual({
      deal_id: ctx.reference, lead_id: 'lp_9f3e21', stage: 'closed_won', system_size_watts: 8400, contract_value_usd: 28500,
      closed_at: isoSeconds(new Date(ctx.closedAt)), installed_at: null, customer_name: 'Jane Doe', customer_zip: '02139',
    });
    expect(received.event_id).toBe(delivered.externalEventId);
    const attempts = await ds.query(`SELECT * FROM integration_delivery_attempts WHERE event_id = $1`, [delivered.id]);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].request_headers.Authorization).toMatch(/^Bearer \*\*\*\*0001$/);
  });

  it('appears in the reconciliation report (mock delivery flagged as mock)', async () => {
    const r = await admin.get('/api/v1/reconciliation');
    expect(r.status).toBe(200);
    const row = r.body.rows.find((x: any) => x.dealId === ctx.reference);
    expect(row).toMatchObject({ leadId: 'lp_9f3e21', systemSizeWatts: 8400, liabilityStatus: 'pricing_unconfigured', reconciliationStatus: 'unreconciled' });
    expect(row.closedWonEvent.status).toBe('delivered_mock');
    expect(row.expectedLiability).toBeNull();
  });

  // ------------------------------------------------------------------ B
  it('Scenario B — installation sends installed without a second closed_won', async () => {
    const deal = await admin.get(`/api/v1/deals/${ctx.dealId}`);
    const installedAt = daysAgo(2);
    const r = await ops.post(`/api/v1/projects/${deal.body.project.id}/confirm-installation`).send({ installedAt });
    expect(r.status).toBe(200);
    // idempotent
    const again = await ops.post(`/api/v1/projects/${deal.body.project.id}/confirm-installation`).send({ installedAt });
    expect(again.body.alreadyInstalled).toBe(true);
    await drain();
    const evts = await eventsFor(ctx.dealId);
    expect(evts.map((e) => [e.eventKey, e.status])).toEqual([['closed_won', 'delivered'], ['installed', 'delivered']]);
    const p = mock.events.get(`${ctx.reference}|installed`).payload;
    expect(p).toMatchObject({ stage: 'installed', deal_id: ctx.reference, lead_id: 'lp_9f3e21', closed_at: isoSeconds(new Date(ctx.closedAt)), installed_at: isoSeconds(new Date(installedAt)) });
    const recon = await admin.get('/api/v1/reconciliation');
    expect(recon.body.rows.find((x: any) => x.dealId === ctx.reference).installationStatus).toBe('installed');
  });
});

describe('Scenario C / D — cancellation window', () => {
  it('C: cancelled 45 days after close → cancelled event + expected clawback', async () => {
    const { dealId, deal } = await closedDeal({ signedAt: daysAgo(51), closedAt: daysAgo(50) });
    const r = await admin.post(`/api/v1/deals/${dealId}/cancel`).send({ reason: 'Customer withdrew', cancelledAt: daysAgo(5) });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('cancelled');
    expect(new Date(r.body.firstClosedWonAt).toISOString()).toBe(new Date(deal.firstClosedWonAt).toISOString());
    await drain();
    const evts = await eventsFor(dealId);
    expect(evts.map((e) => [e.eventKey, e.status])).toEqual([['closed_won', 'delivered'], ['cancelled', 'delivered']]);
    expect(mock.events.get(`${deal.reference}|cancelled`).payload.closed_at).toBe(isoSeconds(new Date(deal.firstClosedWonAt)));
    const [rs] = await ds.query(`SELECT clawback_status FROM revenue_share_records WHERE deal_id = $1`, [dealId]);
    expect(rs.clawback_status).toBe('expected');
  });

  it('D: cancelled 120 days after close → internal only, not eligible', async () => {
    const { dealId } = await closedDeal({ signedAt: daysAgo(126), closedAt: daysAgo(125) });
    const r = await admin.post(`/api/v1/deals/${dealId}/cancel`).send({ reason: 'Moved', cancelledAt: daysAgo(5) });
    expect(r.status).toBe(200);
    expect(r.body.cancelledAt).toBeTruthy();
    await drain();
    expect((await eventsFor(dealId)).map((e) => e.eventKey)).toEqual(['closed_won']);
    const [rs] = await ds.query(`SELECT clawback_status FROM revenue_share_records WHERE deal_id = $1`, [dealId]);
    expect(rs.clawback_status).toBe('not_eligible');
    const recon = await admin.get('/api/v1/reconciliation');
    const row = recon.body.rows.find((x: any) => x.dealUuid === dealId);
    expect(row.cancellationEligible).toBe(false);
    expect(row.cancelledEvent.status).toBe('not_created');
  });

  it('cancellation of a deal that never closed is refused (use Closed Lost)', async () => {
    const { dealId } = await signedDeal();
    const r = await admin.post(`/api/v1/deals/${dealId}/cancel`).send({ reason: 'nope' });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('not_closed');
  });
});

describe('Scenario E — partner endpoint unavailable', () => {
  it('keeps the deal and event durable, retries, dead-letters, then replays once without duplicates', async () => {
    mock.setMode('fail_500');
    const { dealId, deal } = await closedDeal();
    await drain();
    let [evt] = await eventsFor(dealId);
    expect(evt.status).toBe('dead_letter');
    expect(evt.attemptCount).toBe(4);
    expect(evt.lastHttpStatus).toBe(503);
    const d = await admin.get(`/api/v1/deals/${dealId}`);
    expect(d.body.status).toBe('won');
    expect(d.body.integrationStatus).toBe('failed');
    expect(await ds.query(`SELECT 1 FROM dead_letter_events WHERE integration_event_id = $1`, [evt.id])).toHaveLength(1);
    expect(await ds.query(`SELECT 1 FROM tasks WHERE integration_event_id = $1 AND type = 'remediation'`, [evt.id])).not.toHaveLength(0);
    expect(mock.events.has(`${deal.reference}|closed_won`)).toBe(false);

    // only integration admins may retry
    expect((await rep.post(`/api/v1/integrations/events/${evt.id}/retry`).send({})).status).toBe(403);
    mock.setMode('ok');
    expect((await integ.post(`/api/v1/integrations/events/${evt.id}/retry`).send({})).status).toBe(201);
    await drain();
    [evt] = await eventsFor(dealId);
    expect(evt.status).toBe('delivered');
    expect(await eventsFor(dealId)).toHaveLength(1);
    expect(mock.events.get(`${deal.reference}|closed_won`).duplicates).toBe(0);
    const attempts = await ds.query(`SELECT outcome FROM integration_delivery_attempts WHERE event_id = $1 ORDER BY attempt_number`, [evt.id]);
    expect(attempts.map((a: any) => a.outcome)).toEqual(['retryable_failure', 'retryable_failure', 'retryable_failure', 'retryable_failure', 'success']);
    // replaying a delivered event is refused
    expect((await integ.post(`/api/v1/integrations/events/${evt.id}/retry`).send({})).status).toBe(409);
  });

  it('a timed-out request is retried with the identical payload', async () => {
    mock.setMode('timeout');
    const { dealId } = await closedDeal();
    const [e1] = await eventsFor(dealId);
    expect(await app.get(DeliveryService).deliver(e1.id)).toBe('retry_scheduled');
    const [after] = await eventsFor(dealId);
    expect(after.lastError).toMatch(/timed out/i);
    mock.setMode('ok');
    await drain();
    const [done] = await eventsFor(dealId);
    expect(done.status).toBe('delivered');
    expect(done.payloadHash).toBe(e1.payloadHash);
  });

  it('re-sending an already delivered event is acknowledged by the partner as a duplicate of the same event id', async () => {
    const { dealId } = await closedDeal();
    await drain();
    const [evt] = await eventsFor(dealId);
    const adapter = app.get(SolcertainAdapter);
    const r = await adapter.deliver(evt, { url: process.env.SOLCERTAIN_MOCK_URL! }, 'mock_test_key_0001');
    expect(r.outcome).toBe('success');
    expect(r.externalEventId).toBe(evt.externalEventId);
    expect(JSON.parse(r.responseBody!).duplicate).toBe(true);
  });
});

describe('Scenario F — reopen and re-close', () => {
  it('never produces a second billable event', async () => {
    const { dealId, deal } = await closedDeal({ signedAt: daysAgo(3), closedAt: daysAgo(2) });
    await drain();
    // sales reps cannot reopen
    const repTry = await rep.post(`/api/v1/deals/${dealId}/transition`).send({ stageKey: 'negotiation' });
    expect(repTry.status).toBe(403);
    const reopen = await admin.post(`/api/v1/deals/${dealId}/transition`).send({ stageKey: 'negotiation', reason: 'Customer revising scope' });
    expect(reopen.status).toBe(200);
    expect(reopen.body.status).toBe('open');
    const reclose = await admin.post(`/api/v1/deals/${dealId}/close-won`).send({});
    expect(reclose.status).toBe(200);
    expect(reclose.body.closedWonCount).toBe(2);
    expect(new Date(reclose.body.firstClosedWonAt).toISOString()).toBe(new Date(deal.firstClosedWonAt).toISOString());
    await drain();
    const evts = await eventsFor(dealId);
    expect(evts.map((e) => e.eventKey)).toEqual(['closed_won']);
    expect(mock.events.get(`${deal.reference}|closed_won`).duplicates).toBe(0);
    const firsts = await ds.query(`SELECT count(*)::int AS n FROM deal_stage_history WHERE deal_id = $1 AND is_first_closed_won`, [dealId]);
    expect(firsts[0].n).toBe(1);
  });
});

describe('Scenario G — non-Solcertain lead', () => {
  it('converts and closes without any Solcertain event', async () => {
    const { dealId, deal } = await closedDeal({ provider: 'meta', externalId: 'meta_123' });
    expect(deal.status).toBe('won');
    expect(deal.leadProvider.key).toBe('meta');
    await drain();
    expect(await eventsFor(dealId)).toHaveLength(0);
    expect(deal.integrationStatus).toBe('none');
  });
});

describe('Scenario H — missing external lead ID', () => {
  it('blocks the submission, creates remediation, and recovers once the ID is added', async () => {
    const { dealId, lead, deal } = await closedDeal({ externalId: null });
    expect(deal.status).toBe('won'); // the sale itself is not blocked
    let [evt] = await eventsFor(dealId);
    expect(evt.status).toBe('blocked');
    expect(evt.payload).toBeNull();
    expect(evt.validationErrors.map((e) => e.field)).toEqual(['lead_id']);
    expect((await admin.get(`/api/v1/deals/${dealId}`)).body.integrationStatus).toBe('needs_correction');
    const tasks = await ds.query(`SELECT * FROM tasks WHERE integration_event_id = $1 AND type = 'remediation' AND status = 'open'`, [evt.id]);
    expect(tasks).toHaveLength(1);
    await drain();
    expect(mock.events.has(`${deal.reference}|closed_won`)).toBe(false);

    // revalidating without fixing keeps it blocked
    const still = await admin.post(`/api/v1/integrations/events/${evt.id}/revalidate`).send({});
    expect(still.body.status).toBe('blocked');

    const add = await admin.post(`/api/v1/leads/${lead.id}/external-references`).send({ providerId: A.providers.solcertain.id, externalId: 'lp_recovered_77' });
    expect(add.status).toBe(201);
    // references are immutable: a second one for the same provider is refused
    expect((await admin.post(`/api/v1/leads/${lead.id}/external-references`).send({ providerId: A.providers.solcertain.id, externalId: 'lp_other' })).status).toBe(409);
    [evt] = await eventsFor(dealId);
    expect(evt.status).toBe('pending');
    await drain();
    [evt] = await eventsFor(dealId);
    expect(evt.status).toBe('delivered');
    expect(mock.events.get(`${deal.reference}|closed_won`).payload.lead_id).toBe('lp_recovered_77');
    const open = await ds.query(`SELECT 1 FROM tasks WHERE integration_event_id = $1 AND status = 'open'`, [evt.id]);
    expect(open).toHaveLength(0);
  });
});

describe('Scenario I — concurrent close requests', () => {
  it('persists one first-close transition and one billable event', async () => {
    const { dealId } = await signedDeal();
    const results = await Promise.all(Array.from({ length: 5 }, () => admin.post(`/api/v1/deals/${dealId}/close-won`).send({})));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(results.filter((r) => r.body.alreadyClosed === false)).toHaveLength(1);
    const firsts = await ds.query(`SELECT count(*)::int AS n FROM deal_stage_history WHERE deal_id = $1 AND is_first_closed_won`, [dealId]);
    expect(firsts[0].n).toBe(1);
    const closes = await ds.query(`SELECT count(*)::int AS n FROM deal_stage_history WHERE deal_id = $1 AND to_semantic = 'closed_won'`, [dealId]);
    expect(closes[0].n).toBe(1);
    expect(await eventsFor(dealId)).toHaveLength(1);
  });

  it('Idempotency-Key replays the original response', async () => {
    const { dealId } = await signedDeal();
    const first = await admin.post(`/api/v1/deals/${dealId}/close-won`).set('Idempotency-Key', `k-${dealId}`).send({});
    const second = await admin.post(`/api/v1/deals/${dealId}/close-won`).set('Idempotency-Key', `k-${dealId}`).send({});
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.headers['idempotent-replay']).toBe('true');
    expect(second.body).toEqual(first.body);
    const conflict = await admin.post(`/api/v1/deals/${dealId}/close-won`).set('Idempotency-Key', `k-${dealId}`).send({ closedAt: daysAgo(0) });
    expect(conflict.status).toBe(409);
  });
});

describe('Scenario J — tenant isolation and record scope', () => {
  let contactId: string, dealId: string, leadId: string, attachmentId: string, eventId: string;

  beforeAll(async () => {
    const d = await closedDeal();
    dealId = d.dealId;
    leadId = d.lead.id;
    contactId = d.lead.contactId;
    const att = await admin.agent
      .post(`/api/v1/attachments/contact/${contactId}`)
      .set('x-csrf-token', admin.csrf)
      .attach('file', Buffer.from('%PDF-1.4 synthetic'), { filename: 'contract.pdf', contentType: 'application/pdf' });
    expect(att.status).toBe(201);
    attachmentId = att.body.id;
    eventId = (await eventsFor(dealId))[0].id;
  });

  it('org B cannot read org A records by id', async () => {
    for (const url of [`/api/v1/contacts/${contactId}`, `/api/v1/deals/${dealId}`, `/api/v1/leads/${leadId}`, `/api/v1/attachments/${attachmentId}/url`, `/api/v1/integrations/events/${eventId}`, `/api/v1/integrations/connections/${A.solcertainConnection.id}`])
      { const status = (await adminB.get(url)).status; expect({ url, denied: [403, 404].includes(status) }).toEqual({ url, denied: true }); }
  });

  it('org B cannot modify org A records', async () => {
    expect([403, 404]).toContain((await adminB.patch(`/api/v1/contacts/${contactId}`).send({ firstName: 'Hacked' })).status);
    expect([403, 404]).toContain((await adminB.post(`/api/v1/deals/${dealId}/cancel`).send({ reason: 'cross tenant' })).status);
    expect([403, 404]).toContain((await adminB.post(`/api/v1/integrations/events/${eventId}/retry`).send({})).status);
  });

  it('org B lists, reports and reconciliation contain none of org A data', async () => {
    expect((await adminB.get('/api/v1/contacts')).body.meta.total).toBe(0);
    expect((await adminB.get('/api/v1/deals')).body.meta.total).toBe(0);
    expect((await adminB.get('/api/v1/leads')).body.meta.total).toBe(0);
    expect((await adminB.get('/api/v1/reconciliation')).body.rows).toHaveLength(0);
    const dash = await adminB.get('/api/v1/reports/dashboard');
    expect(dash.body.current.totalLeads).toBe(0);
    expect(dash.body.current.closedWon).toBe(0);
    const conns = await adminB.get('/api/v1/integrations/connections');
    expect(conns.body.every((c: any) => c.organizationId === B.org.id)).toBe(true);
    const search = await adminB.get('/api/v1/search?q=Last');
    expect([...search.body.contacts, ...search.body.deals, ...search.body.leads]).toHaveLength(0);
  });

  it('credentials are never returned by the API', async () => {
    const ov = await integ.get('/api/v1/integrations/connections/solcertain');
    expect(ov.status).toBe(200);
    expect(JSON.stringify(ov.body)).not.toContain('mock_test_key_0001');
    expect(ov.body.credentials[0].masked).toBe('••••••••0001');
  });

  it('a sales rep (own scope) cannot see a deal owned by another rep', async () => {
    const lead = await createLead({ provider: 'website', externalId: null });
    const other = await admin.post('/api/v1/deals').send({ contactId: lead.contactId, ownerId: users.rep2, name: 'Owned by rep2' });
    expect(other.status).toBe(201);
    expect((await rep.get(`/api/v1/deals/${other.body.id}`)).status).toBe(403);
    const list = await rep.get('/api/v1/deals?pageSize=200');
    expect(list.body.data.every((d: any) => d.ownerId === users.rep)).toBe(true);
    // and a rep cannot manage integrations
    expect((await rep.get('/api/v1/integrations/connections')).status).toBe(403);
  });

  it('mutations without the CSRF token are rejected', async () => {
    const r = await admin.agent.post(`/api/v1/deals/${dealId}/transition`).send({ stageKey: 'negotiation' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('csrf_failed');
  });
});

describe('Database integrity guards', () => {
  it('stage history is append-only', async () => {
    await expect(ds.query(`UPDATE deal_stage_history SET reason = 'tamper' WHERE id = (SELECT id FROM deal_stage_history LIMIT 1)`)).rejects.toThrow(/append-only/);
  });
  it('first_closed_won_at cannot be changed once set', async () => {
    await expect(ds.query(`UPDATE deals SET first_closed_won_at = now() WHERE id = (SELECT id FROM deals WHERE first_closed_won_at IS NOT NULL LIMIT 1)`)).rejects.toThrow(/cannot change/);
  });
  it('external lead IDs are immutable', async () => {
    await expect(ds.query(`UPDATE external_lead_references SET external_id = 'x' WHERE id = (SELECT id FROM external_lead_references LIMIT 1)`)).rejects.toThrow(/immutable/);
  });
  it('sent payloads are immutable', async () => {
    await expect(ds.query(`UPDATE integration_events SET payload = '{}'::jsonb WHERE id = (SELECT id FROM integration_events WHERE status = 'delivered' LIMIT 1)`)).rejects.toThrow(/immutable/);
  });
  it('audit log is append-only and records the close', async () => {
    const [row] = await ds.query(`SELECT id FROM audit_logs WHERE action = 'deal.closed_won' LIMIT 1`);
    expect(row).toBeTruthy();
    await expect(ds.query(`DELETE FROM audit_logs WHERE id = $1`, [row.id])).rejects.toThrow(/append-only/);
  });
});

describe('Pull API alternative', () => {
  it('is disabled while push is the delivery method', async () => {
    const key = await integ.post('/api/v1/api-keys').send({ name: 'Solcertain pull', scopes: ['solcertain.deals.read'] });
    expect(key.status).toBe(201);
    const res = await (await import('supertest')).default(app.getHttpServer()).get('/api/v1/integrations/solcertain/deals').set('Authorization', `Bearer ${key.body.secret}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('pull_disabled');
    // API keys cannot call other endpoints
    const other = await (await import('supertest')).default(app.getHttpServer()).get('/api/v1/contacts').set('Authorization', `Bearer ${key.body.secret}`);
    expect(other.status).toBe(403);
  });

  it('returns only Solcertain deals, paginated, when pull is enabled', async () => {
    await integ.patch('/api/v1/integrations/connections/solcertain').send({ deliveryMethod: 'pull' });
    const key = await integ.post('/api/v1/api-keys').send({ name: 'Solcertain pull 2', scopes: ['solcertain.deals.read'] });
    const st = (await import('supertest')).default;
    const page1 = await st(app.getHttpServer()).get('/api/v1/integrations/solcertain/deals?limit=2').set('Authorization', `Bearer ${key.body.secret}`);
    expect(page1.status).toBe(200);
    expect(page1.body.data).toHaveLength(2);
    expect(page1.body.next_cursor).toBeTruthy();
    const page2 = await st(app.getHttpServer()).get(`/api/v1/integrations/solcertain/deals?limit=200&cursor=${page1.body.next_cursor}`).set('Authorization', `Bearer ${key.body.secret}`);
    const all = [...page1.body.data, ...page2.body.data];
    expect(new Set(all.map((d: any) => d.deal_id)).size).toBe(all.length);
    expect(all.some((d: any) => d.stage === 'cancelled')).toBe(true);
    expect(all.every((d: any) => typeof d.customer_zip === 'string')).toBe(true);
    await integ.patch('/api/v1/integrations/connections/solcertain').send({ deliveryMethod: 'push' });
  });
});

describe('Per-installed-watt RevShare (Solcertain terms, Dec 2026)', () => {
  const st = async () => (await import('supertest')).default;

  it('bills delivery rate × installed watts at installation, with floor, range and corrections', async () => {
    const existing = await admin.get('/api/v1/partner-agreements');
    expect(existing.status).toBe(200);
    const list = Array.isArray(existing.body) ? existing.body : existing.body.data ?? existing.body.rows ?? [];
    const prior = list.find((a: any) => a.providerId === A.providers.solcertain.id);
    const body = { providerId: A.providers.solcertain.id, name: 'Solcertain RevShare', pricingModel: 'per_installed_watt', rate: '0.12', minRate: '0.10', eligibleMinWatts: 2000, eligibleMaxWatts: 30000, effectiveFrom: null, effectiveTo: null };
    const ag = prior ? await admin.patch(`/api/v1/partner-agreements/${prior.id}`).send(body) : await admin.post('/api/v1/partner-agreements').send(body);
    expect([200, 201]).toContain(ag.status);

    // closed but not installed → awaiting installation, nothing billable yet
    const { dealId, lead } = await closedDeal({ watts: 8400, externalId: 'lp_watt_1', signedAt: daysAgo(6), closedAt: daysAgo(5) });
    const deal = await admin.get(`/api/v1/deals/${dealId}`);
    let recon = await admin.get('/api/v1/reconciliation');
    let row = recon.body.rows.find((x: any) => x.leadId === lead.externalId || x.leadId === 'lp_watt_1');
    expect(row.liabilityStatus).toBe('awaiting_installation');
    expect(row.billableAt).toBeNull();

    // installed watts differ from contracted watts: installed governs
    const installedAt = daysAgo(1);
    const inst = await ops.post(`/api/v1/projects/${deal.body.project.id}/confirm-installation`).send({ installedAt, installedSystemWatts: 8000 });
    expect(inst.status).toBe(200);
    recon = await admin.get('/api/v1/reconciliation');
    row = recon.body.rows.find((x: any) => x.leadId === 'lp_watt_1');
    expect(row).toMatchObject({ liabilityStatus: 'calculated', installedWatts: 8000, expectedLiability: '960.00' });
    expect(Number(row.rateCentsPerWatt)).toBe(12);
    expect(row.billableAt).toBeTruthy();

    // correction after installation recomputes
    const fix = await ops.patch(`/api/v1/projects/${deal.body.project.id}`).send({ installedSystemWatts: 9000 });
    expect(fix.status).toBe(200);
    recon = await admin.get('/api/v1/reconciliation');
    row = recon.body.rows.find((x: any) => x.leadId === 'lp_watt_1');
    expect(row).toMatchObject({ installedWatts: 9000, expectedLiability: '1080.00' });

    // out of range: > 30,000 W bills nothing
    const big = await closedDeal({ watts: 31000, externalId: 'lp_watt_big', signedAt: daysAgo(6), closedAt: daysAgo(5) });
    const bigDeal = await admin.get(`/api/v1/deals/${big.dealId}`);
    await ops.post(`/api/v1/projects/${bigDeal.body.project.id}/confirm-installation`).send({ installedAt, installedSystemWatts: 31000 });
    recon = await admin.get('/api/v1/reconciliation');
    expect(recon.body.rows.find((x: any) => x.leadId === 'lp_watt_big')).toMatchObject({ liabilityStatus: 'out_of_range', expectedLiability: '0.00' });

    // pull API exposes the reconciliation keys
    await integ.patch('/api/v1/integrations/connections/solcertain').send({ deliveryMethod: 'pull' });
    const key = await integ.post('/api/v1/api-keys').send({ name: 'Solcertain pull watts', scopes: ['solcertain.deals.read'] });
    const http = await st();
    const res = await http(app.getHttpServer()).get('/api/v1/integrations/solcertain/deals?limit=200').set('Authorization', `Bearer ${key.body.secret}`);
    expect(res.status).toBe(200);
    const pulled = res.body.data.find((d: any) => d.solcertain_lead_id === 'lp_watt_1');
    expect(pulled).toMatchObject({ installed_watts: 9000, solcertain_system_watts: 9000 });
    expect(pulled.installation_confirmed_at).toBeTruthy();
    // the billable field stays empty on deals that are not installed yet
    const notInstalled = res.body.data.filter((d: any) => !d.installed_at);
    expect(notInstalled.length).toBeGreaterThan(0);
    expect(notInstalled.every((d: any) => d.solcertain_system_watts === null)).toBe(true);
    await integ.patch('/api/v1/integrations/connections/solcertain').send({ deliveryMethod: 'push' });
  });
});

describe('HMAC-signed push delivery', () => {
  afterAll(async () => {
    await integ.patch('/api/v1/integrations/connections/solcertain').send({ settings: { authMode: 'bearer', signatureTimestampHeader: null } });
  });

  it('rejects unsafe signing settings', async () => {
    const r = await integ.patch('/api/v1/integrations/connections/solcertain').send({ settings: { authMode: 'hmac_sha256', signatureHeader: 'Authorization' } });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('invalid_settings');
  });

  it('signs each event with the stored secret instead of sending a bearer token', async () => {
    const p = await integ.patch('/api/v1/integrations/connections/solcertain').send({ settings: { authMode: 'hmac_sha256', signatureHeader: 'X-Signature', signatureFormat: 'sha256=hex', signatureTimestampHeader: 'X-Timestamp' } });
    expect(p.status).toBe(200);
    const { dealId, deal } = await closedDeal({ externalId: 'lp_signed_1' });
    await drain();
    const [evt] = await eventsFor(dealId);
    expect(evt.status).toBe('delivered');
    expect(mock.events.get(`${deal.reference}|closed_won`).auth).toBe('hmac');
    const [attempt] = await ds.query(`SELECT request_headers FROM integration_delivery_attempts WHERE event_id = $1`, [evt.id]);
    expect(attempt.request_headers.Authorization).toBeUndefined();
    expect(attempt.request_headers['X-Signature']).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(attempt.request_headers['X-Timestamp']).toMatch(/^\d{13}$/);
  });
});

describe('Inbound leads in the shape Solcertain sends (Dec 2026 test batch)', () => {
  it('stores zip, utility, homeowner, shading, property type and consent evidence; duplicate is idempotent', async () => {
    const st = (await import('supertest')).default;
    const sec = await integ.put(`/api/v1/integrations/connections/${A.solcertainConnection.id}/credentials`).send({ environment: 'mock', kind: 'inbound_secret' });
    expect(sec.status).toBe(200);
    const url = `/api/v1/inbound/${A.solcertainConnection.id}/leads`;
    const body = {
      lead_id: 'fbe82f95-342f-4cca-be4e-65cfd019ffaf', lp_lead_id: 'fbe82f95-342f-4cca-be4e-65cfd019ffaf', source: 'solcertain',
      first_name: 'TestPAThree', last_name: 'TestLast', email: 'test+gb-3@example.com', phone: '2155550199',
      address: '456 Market St', city: 'Philadelphia', state: 'PA', zip: '19103', homeowner: 'yes', utility: 'PECO',
      monthly_electric_bill: '275', roof_shade: 'No Shade', property_type: 'single_family', credit_rating: 'excellent', time_frame: '1-3 months',
      trustedform_cert_url: 'https://cert.trustedform.com/abc123', consent_timestamp: '2026-12-21T17:00:00Z',
      tcpa_text: 'By submitting I agree to be contacted by solar installers.', ip_address: '203.0.113.7', user_agent: 'Mozilla/5.0', landing_page_url: 'https://example.com/solar',
    };
    const r1 = await st(app.getHttpServer()).post(url).set('Authorization', `Bearer ${sec.body.secret}`).send(body);
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ accepted: true, duplicate: false, status: 'accepted' });
    const [row] = await ds.query(
      `SELECT p.zip, p.state, p.utility_provider, p.ownership_status, p.shading, p.property_type, l.raw_payload
         FROM leads l JOIN properties p ON p.id = l.property_id WHERE l.id = $1`, [r1.body.lead_id]);
    expect(row).toMatchObject({ zip: '19103', state: 'PA', utility_provider: 'PECO', ownership_status: 'owner', shading: 'none', property_type: 'single_family' });
    expect(row.raw_payload.credit_rating).toBe('excellent');
    const [consent] = await ds.query(`SELECT disclosure_text, evidence FROM contact_consents WHERE lead_id = $1`, [r1.body.lead_id]);
    expect(consent.disclosure_text).toContain('contacted by solar installers');
    expect(consent.evidence).toMatchObject({ trustedFormCertUrl: 'https://cert.trustedform.com/abc123', ipAddress: '203.0.113.7', landingPageUrl: 'https://example.com/solar' });

    const r2 = await st(app.getHttpServer()).post(url).set('Authorization', `Bearer ${sec.body.secret}`).send(body);
    expect(r2.status).toBe(200);
    expect(r2.body).toMatchObject({ accepted: false, duplicate: true, status: 'duplicate' });
    expect(r2.body.lead_id).toBe(r1.body.lead_id);
  });
});
