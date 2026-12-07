/* eslint-disable no-console */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '@/app.module';
import { SecretBox } from '@/common/crypto';
import { RequestContext } from '@/common/request-context';
import { ActivitiesService } from '@/modules/activities/activities.service';
import { DealsService } from '@/modules/deals/deals.service';
import { Team, Territory } from '@/modules/identity/identity.entities';
import { PERMISSIONS, SYSTEM_ROLES } from '@/modules/identity/permissions.catalog';
import { LeadsService } from '@/modules/leads/leads.service';
import { LeadIntakeService } from '@/modules/leads/lead-intake.service';
import { createUser, provisionOrganization, setCredential } from '@/modules/organizations/provisioning';
import { ProjectsService } from '@/modules/projects/projects.service';

/**
 * Synthetic demonstration data only — every person, address, phone number and lead ID below is fictitious.
 * Emails use the reserved .example TLD. Usage: pnpm seed [--reset]
 */
export const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD ?? 'SolarOS-demo-2026!';
export const MOCK_SOLCERTAIN_KEY = 'mock_test_key_0001';
export const DEMO_INBOUND_SECRET = 'whsec_demo_inbound_secret_0001';

let rnd = 42;
const rand = () => ((rnd = (rnd * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)];
const days = (n: number) => new Date(Date.now() - n * 86400_000);

const FIRST = ['Olivia', 'Liam', 'Emma', 'Noah', 'Ava', 'Elijah', 'Sophia', 'James', 'Isabella', 'Lucas', 'Mia', 'Mateo', 'Amelia', 'Ethan', 'Harper', 'Daniel', 'Evelyn', 'Henry', 'Camila', 'Jackson', 'Luna', 'Sebastian', 'Aria', 'Owen', 'Nora', 'Wyatt', 'Grace', 'Leo', 'Chloe', 'Julian'];
const LAST = ['Rivera', 'Thompson', 'Nguyen', 'Patel', 'Garcia', 'Johnson', 'Kim', 'Martinez', 'Okafor', 'Brooks', 'Hernandez', 'Walker', 'Lopez', 'Bennett', 'Cohen', 'Reyes', 'Foster', 'Singh', 'Ramirez', 'Hughes', 'Price', 'Sullivan', 'Morales', 'Ward', 'Torres'];
const PLACES = [
  { city: 'Gainesville', state: 'FL', zip: '32607', utility: 'Gainesville Regional Utilities' },
  { city: 'Gainesville', state: 'FL', zip: '32605', utility: 'Gainesville Regional Utilities' },
  { city: 'Orlando', state: 'FL', zip: '32803', utility: 'Orlando Utilities Commission' },
  { city: 'Tampa', state: 'FL', zip: '33606', utility: 'TECO Energy' },
  { city: 'Miami', state: 'FL', zip: '33133', utility: 'Florida Power & Light' },
  { city: 'Austin', state: 'TX', zip: '78704', utility: 'Austin Energy' },
  { city: 'Dallas', state: 'TX', zip: '75214', utility: 'Oncor' },
  { city: 'Cambridge', state: 'MA', zip: '02139', utility: 'Eversource' },
];
const STREETS = ['Magnolia Ave', 'Cypress Ln', 'Palmetto Dr', 'Oak Hollow Rd', 'Sunrise Blvd', 'Heron Way', 'Pecan St', 'Bluebonnet Ct', 'Harbor View Dr', 'Elm St'];

async function main() {
  // Scripts never run the background delivery worker (avoids racing TRUNCATE/seed transactions).
  process.env.RUN_WORKER_IN_API = 'false';
  const reset = process.argv.includes('--reset');
  const app = await NestFactory.createApplicationContext(AppModule.forRoot(), { logger: ['error', 'warn'] });
  const ds = app.get(DataSource);
  const box = app.get(SecretBox);

  const existing = await ds.query(`SELECT id FROM organizations WHERE slug = 'sunbelt-solar'`);
  if (existing.length && !reset) {
    console.log('Demo data already present. Use `pnpm seed --reset` to recreate it.');
    await app.close();
    return;
  }
  if (reset) {
    const tables: Array<{ tablename: string }> = await ds.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'migrations'`);
    await ds.query(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
    console.log('Truncated all tables.');
  }

  // ------------------------------------------------------------------ tenant A
  const A = await ds.transaction(async (m) => {
    const p = await provisionOrganization(m, { name: 'Sunbelt Solar Co.', slug: 'sunbelt-solar', prefix: 'CRM' });
    const fl = await m.save(Team, { organizationId: p.org.id, name: 'Florida Sales' });
    const tx = await m.save(Team, { organizationId: p.org.id, name: 'Texas Sales' });
    const flT = await m.save(Territory, { organizationId: p.org.id, name: 'Florida', states: ['FL'], zipPrefixes: ['32', '33', '34'], teamId: fl.id });
    const txT = await m.save(Territory, { organizationId: p.org.id, name: 'Texas', states: ['TX'], zipPrefixes: ['75', '76', '77', '78', '79'], teamId: tx.id });
    await m.save(Territory, { organizationId: p.org.id, name: 'New England', states: ['MA', 'CT', 'RI', 'NH'], zipPrefixes: ['01', '02'], teamId: fl.id });
    const u = async (email: string, first: string, last: string, role: string, extra: Partial<{ teamId: string; territoryId: string; receivesLeads: boolean }> = {}) =>
      createUser(m, p.org.id, { email, firstName: first, lastName: last, password: DEMO_PASSWORD, roles: [p.roles[role]], ...extra });
    const users = {
      platform: await u('platform@solaros.example', 'Pat', 'Platform', 'platform_admin'),
      admin: await u('admin@sunbelt.example', 'Avery', 'Admin', 'company_admin'),
      manager: await u('manager.fl@sunbelt.example', 'Morgan', 'Diaz', 'sales_manager', { teamId: fl.id }),
      ana: await u('ana.rep@sunbelt.example', 'Ana', 'Castillo', 'sales_rep', { teamId: fl.id, territoryId: flT.id, receivesLeads: true }),
      marcus: await u('marcus.rep@sunbelt.example', 'Marcus', 'Lee', 'sales_rep', { teamId: fl.id, territoryId: flT.id, receivesLeads: true }),
      tex: await u('tex.rep@sunbelt.example', 'Jordan', 'Hale', 'sales_rep', { teamId: tx.id, territoryId: txT.id, receivesLeads: true }),
      setter: await u('setter@sunbelt.example', 'Sam', 'Ortiz', 'appointment_setter', { teamId: fl.id }),
      marketing: await u('marketing@sunbelt.example', 'Riley', 'Chen', 'marketing_manager'),
      ops: await u('ops@sunbelt.example', 'Casey', 'Ford', 'operations_manager'),
      coordinator: await u('coordinator@sunbelt.example', 'Drew', 'Patel', 'project_coordinator'),
      finance: await u('finance@sunbelt.example', 'Jamie', 'Brooks', 'finance_manager'),
      integrations: await u('integrations@sunbelt.example', 'Taylor', 'Kim', 'integration_admin'),
      support: await u('support@sunbelt.example', 'Quinn', 'Adams', 'support_rep'),
      readonly: await u('readonly@sunbelt.example', 'Reese', 'Viewer', 'read_only'),
    };
    await m.update(Team, fl.id, { managerId: users.manager.id });
    // Solcertain: mock environment, enabled, mock key; inbound secret for the provisional lead webhook
    await setCredential(m, box, p.solcertainConnection, 'api_key', 'mock', MOCK_SOLCERTAIN_KEY);
    await setCredential(m, box, p.solcertainConnection, 'inbound_secret', 'mock', DEMO_INBOUND_SECRET);
    await m.query(`UPDATE integration_connections SET status = 'active' WHERE id = $1`, [p.solcertainConnection.id]);
    await m.query(`UPDATE organization_settings SET lead_assignment_strategy = 'territory' WHERE organization_id = $1`, [p.org.id]);
    return { ...p, users, teams: { fl, tx } };
  });

  const ctx: RequestContext = {
    orgId: A.org.id, userId: A.users.admin.id, actorType: 'user', permissions: new Set(Object.keys(PERMISSIONS).filter((k) => k !== 'platform.admin')),
    dataScope: 'organization', teamId: null, roleKeys: ['company_admin'],
  };
  const intake = app.get(LeadIntakeService);
  const leads = app.get(LeadsService);
  const deals = app.get(DealsService);
  const projects = app.get(ProjectsService);
  const activities = app.get(ActivitiesService);

  const providerMix = ['solcertain', 'solcertain', 'solcertain', 'meta', 'google', 'website', 'referral', 'door_to_door', 'call_center', 'purchased'];
  const created: Array<{ leadId: string; provider: string; age: number }> = [];
  for (let i = 0; i < 64; i++) {
    const provider = pick(providerMix);
    const place = pick(PLACES);
    const first = pick(FIRST);
    const last = pick(LAST);
    const age = Math.floor(rand() * 75);
    const r = await intake.intake(ctx, {
      contact: { firstName: first, lastName: last, email: `${first}.${last}${i}@example.com`.toLowerCase(), phone: `(555) ${String(200 + i).padStart(3, '0')}-${String(1000 + i * 7).slice(-4)}` },
      property: { street: `${100 + Math.floor(rand() * 8900)} ${pick(STREETS)}`, city: place.city, state: place.state, zip: place.zip, utilityProvider: place.utility, avgMonthlyBill: (120 + Math.floor(rand() * 260)).toFixed(2), ownershipStatus: 'owner', propertyType: 'single_family' },
      providerKey: provider,
      externalId: provider === 'solcertain' ? `lp_${(0x9f3e00 + i).toString(16)}` : provider === 'meta' ? `meta_${880000 + i}` : null,
      campaign: provider === 'meta' ? pick(['FL Spring Savings', 'Battery Backup Promo']) : provider === 'google' ? 'Solar Near Me' : null,
      leadCost: provider === 'meta' ? '42.00' : provider === 'google' ? '65.00' : provider === 'purchased' ? '18.50' : provider === 'call_center' ? '0.00' : null,
      acquiredAt: days(age),
      consents: provider === 'purchased' ? [] : [{ consentType: 'telemarketing', channel: 'phone', disclosureText: 'I agree to be contacted by Sunbelt Solar Co. about solar at the number provided, including by autodialer. Consent is not a condition of purchase.', disclosureVersion: 'web-2026-01', companyName: 'Sunbelt Solar Co.', evidence: { source: 'synthetic-demo' } }],
      receivedVia: provider === 'solcertain' ? 'inbound_webhook' : 'api',
    });
    created.push({ leadId: r.lead.id, provider, age });
  }

  // Funnel progression
  const ownerCtx = (ownerId: string | null) => ({ ...ctx, userId: ownerId ?? ctx.userId });
  let n = 0;
  for (const c of created.sort((a, b) => b.age - a.age)) {
    n++;
    const lead = await leads.get(ctx, c.leadId);
    const rc = ownerCtx(lead.ownerId);
    if (n % 9 === 0) continue; // untouched
    await leads.logAttempt(rc, c.leadId, { outcome: 'no_answer' });
    if (n % 7 === 0) {
      await leads.setStatus(rc, c.leadId, 'unresponsive');
      continue;
    }
    await leads.logAttempt(rc, c.leadId, { outcome: 'contacted', notes: 'Spoke with homeowner; interested in reducing bill.' });
    if (n % 6 === 0) {
      await leads.qualify(rc, c.leadId, { qualified: false, reason: 'Renter / shaded roof' });
      continue;
    }
    await leads.qualify(rc, c.leadId, { qualified: true, score: 60 + Math.floor(rand() * 40) });
    if (c.age < 4) continue;
    const deal = await deals.convertLead(rc, c.leadId, { estimatedSystemSizeWatts: 6000 + Math.floor(rand() * 60) * 100, estimatedValue: (18000 + Math.floor(rand() * 22000)).toFixed(2) });
    const start = new Date(Date.now() + (n % 5) * 86400_000);
    await activities.scheduleAppointment(rc, { type: n % 3 ? 'consultation_in_home' : 'consultation_virtual', dealId: deal.id, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3600_000).toISOString(), assignedToId: lead.ownerId ?? undefined });
    for (const key of ['appointment_scheduled', 'appointment_completed', 'solar_assessment', 'proposal_presented'])
      if (c.age > 8 || key === 'appointment_scheduled') await deals.transition(ctx, deal.id, { stageKey: key });
    if (c.age < 14) continue;
    if (n % 5 === 0) {
      await deals.transition(ctx, deal.id, { stageKey: 'closed_lost', reason: pick(['Chose competitor', 'Financing declined', 'Decided to wait']) });
      continue;
    }
    // signed contract & close
    const watts = 5200 + Math.floor(rand() * 70) * 100;
    const value = (watts * (2.9 + rand() * 0.6)).toFixed(2);
    const signedAt = days(c.age - 10);
    const contract = await deals.createContract(ctx, deal.id, { systemSizeWatts: watts, contractValue: value, financingType: pick(['cash', 'loan', 'lease']), financingPartner: pick(['GoodLeap', 'Mosaic', 'Sunlight Financial', null]), includesBattery: rand() > 0.6, panelCount: Math.round(watts / 410) });
    await deals.signContract(ctx, contract.id, { signedAt: signedAt.toISOString() });
    await deals.transition(ctx, deal.id, { stageKey: 'contract_pending' });
    await deals.closeWon(ctx, deal.id, { closedAt: new Date(signedAt.getTime() + 3600_000).toISOString() });
    const full = await deals.get(ctx, deal.id);
    if (c.age > 40 && n % 2 === 0 && full.project) await projects.confirmInstallation(ctx, full.project.id, { installedAt: days(c.age - 35).toISOString() });
    else if (c.age > 30 && n % 4 === 1) await deals.cancel(ctx, deal.id, { reason: 'Customer changed mind (financing)', cancelledAt: days(c.age - 25).toISOString() });
  }

  // Scenario D demo: closed 130 days ago, cancelled 120 days after close → recorded internally only
  const old = await intake.intake(ctx, {
    contact: { firstName: 'Harper', lastName: 'Okafor', email: 'harper.okafor.legacy@example.com', phone: '(555) 410-2201' },
    property: { street: '88 Heron Way', city: 'Tampa', state: 'FL', zip: '33606' },
    providerKey: 'solcertain', externalId: 'lp_legacy_0130', acquiredAt: days(160), receivedVia: 'inbound_webhook',
  });
  const oldDeal = await deals.convertLead(ctx, old.lead.id, {});
  const ok = await deals.createContract(ctx, oldDeal.id, { systemSizeWatts: 7600, contractValue: '24320.00', financingType: 'loan' });
  await deals.signContract(ctx, ok.id, { signedAt: days(131).toISOString() });
  await deals.closeWon(ctx, oldDeal.id, { closedAt: days(130).toISOString() });
  await deals.cancel(ctx, oldDeal.id, { reason: 'Moved out of state', cancelledAt: days(10).toISOString() });

  // Scenario H demo: purported Solcertain deal whose original lead ID was never captured
  const h = await intake.intake(ctx, {
    contact: { firstName: 'Nora', lastName: 'Bennett', email: 'nora.bennett.demo@example.com', phone: '(555) 410-3302' },
    property: { street: '415 Cypress Ln', city: 'Orlando', state: 'FL', zip: '32803' },
    providerKey: 'solcertain', externalId: null, acquiredAt: days(20), receivedVia: 'manual', notes: 'Entered by phone from a Solcertain transfer; lead ID not captured.',
  });
  const hDeal = await deals.convertLead(ctx, h.lead.id, {});
  const hk = await deals.createContract(ctx, hDeal.id, { systemSizeWatts: 8400, contractValue: '28500.00', financingType: 'cash' });
  await deals.signContract(ctx, hk.id, { signedAt: days(2).toISOString() });
  await deals.closeWon(ctx, hDeal.id, { closedAt: days(1).toISOString() });

  // ------------------------------------------------------------------ tenant B (isolation)
  await ds.transaction(async (m) => {
    const p = await provisionOrganization(m, { name: 'Northwind Solar LLC', slug: 'northwind-solar', prefix: 'NWS', timezone: 'America/Chicago' });
    const admin = await createUser(m, p.org.id, { email: 'admin@northwind.example', firstName: 'Blake', lastName: 'North', password: DEMO_PASSWORD, roles: [p.roles.company_admin] });
    return admin;
  });

  const counts = await ds.query(
    `SELECT (SELECT count(*) FROM leads)::int AS leads, (SELECT count(*) FROM deals)::int AS deals, (SELECT count(*) FROM integration_events)::int AS integration_events,
            (SELECT count(*) FROM integration_events WHERE status = 'blocked')::int AS blocked`,
  );
  console.log('Seed complete:', counts[0]);
  console.log(`Demo password for all *.example accounts: ${DEMO_PASSWORD}`);
  console.log(`Roles: ${SYSTEM_ROLES.map((r) => r.key).join(', ')}`);
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
