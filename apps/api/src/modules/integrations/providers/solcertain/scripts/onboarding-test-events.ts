/* eslint-disable no-console */
/**
 * Solcertain onboarding: creates five clearly synthetic deals and drives the event lifecycle against the
 * configured (mock or sandbox) endpoint so Solcertain can confirm receipt, parsing, matching and duplicates.
 *
 *   pnpm --filter api solcertain:test-events [org-slug]        (default: sunbelt-solar, or ORG_SLUG)
 *
 * Refuses to run against the production environment.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '@/app.module';
import { RequestContext } from '@/common/request-context';
import { DealsService } from '@/modules/deals/deals.service';
import { DeliveryService } from '@/modules/integrations/delivery.service';
import { DeliveryWorker } from '@/modules/integrations/delivery.worker';
import { IntegrationConnection, IntegrationEvent } from '@/modules/integrations/integration.entities';
import { LeadIntakeService } from '@/modules/leads/lead-intake.service';
import { ProjectsService } from '@/modules/projects/projects.service';
import { SolcertainAdapter } from '../solcertain.adapter';

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

async function main() {
  // Scripts never run the background delivery worker (avoids racing TRUNCATE/seed transactions).
  process.env.RUN_WORKER_IN_API = 'false';
  const slug = process.argv[2] ?? process.env.ORG_SLUG ?? 'sunbelt-solar';
  const app = await NestFactory.createApplicationContext(AppModule.forRoot(), { logger: ['error', 'warn'] });
  const ds = app.get(DataSource);
  try {
    const [org] = await ds.query(`SELECT id, name FROM organizations WHERE slug = $1`, [slug]);
    if (!org) throw new Error(`Organization "${slug}" not found`);
    const conn = await ds.getRepository(IntegrationConnection).findOne({ where: { organizationId: org.id, providerKey: 'solcertain' } });
    if (!conn || conn.status === 'archived') throw new Error('Solcertain connection is not configured for this organization');
    if (conn.environment === 'production') throw new Error('Refusing to send synthetic test events to the PRODUCTION environment');
    if (conn.status !== 'active') throw new Error('Solcertain connection is paused — enable it on Settings → Integrations → Solcertain first');

    const [admin] = await ds.query(
      `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
        WHERE u.organization_id = $1 AND u.status = 'active' AND r.key IN ('company_admin', 'platform_admin') ORDER BY u.created_at LIMIT 1`,
      [org.id],
    );
    if (!admin) throw new Error('No active company administrator found to act as the test operator');
    const perms: Array<{ permission_key: string }> = await ds.query(
      `SELECT DISTINCT rp.permission_key FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id WHERE ur.user_id = $1`,
      [admin.id],
    );
    const ctx: RequestContext = {
      orgId: org.id, userId: admin.id, actorType: 'user', permissions: new Set(perms.map((p) => p.permission_key)),
      dataScope: 'organization', teamId: null, roleKeys: ['company_admin'],
    };

    const intake = app.get(LeadIntakeService);
    const deals = app.get(DealsService);
    const projects = app.get(ProjectsService);
    const worker = app.get(DeliveryWorker);
    const delivery = app.get(DeliveryService);
    const adapter = app.get(SolcertainAdapter);

    const stamp = Date.now();
    const scenarios = ['closed_won', 'installed', 'eligible_cancellation', 'duplicate_delivery', 'additional_closed_won'] as const;
    const created: Array<{ scenario: string; dealId: string; reference: string }> = [];

    console.log(`[${conn.environment.toUpperCase()}] Creating ${scenarios.length} synthetic Solcertain test deals for ${org.name}…`);
    for (const [i, scenario] of scenarios.entries()) {
      const n = i + 1;
      const lead = await intake.intake(ctx, {
        contact: { firstName: 'SYNTHETIC', lastName: `TEST ${n}`, email: `synthetic.test.${stamp}.${n}@example.com`, phone: `(555) 010-${String(1000 + n).slice(-4)}` },
        property: { street: `${n} Synthetic Test Way`, city: 'Gainesville', state: 'FL', zip: '32607' },
        providerKey: 'solcertain',
        externalId: `sc_test_${stamp}_${n}`,
        acquiredAt: hoursAgo(72),
        receivedVia: 'manual',
        notes: 'Synthetic onboarding test record — not a real customer.',
      });
      const deal = await deals.convertLead(ctx, lead.lead.id, { name: `SYNTHETIC TEST ${n} – ${scenario}` });
      const contract = await deals.createContract(ctx, deal.id, { systemSizeWatts: 8000 + n * 100, contractValue: (25000 + n * 500).toFixed(2), financingType: 'cash' });
      await deals.signContract(ctx, contract.id, { signedAt: hoursAgo(3) });
      await deals.closeWon(ctx, deal.id, { closedAt: hoursAgo(2) });
      if (scenario === 'installed') {
        const full = await deals.get(ctx, deal.id);
        if (full.project) await projects.confirmInstallation(ctx, full.project.id, { installedAt: hoursAgo(1), note: 'Synthetic test installation' });
      }
      if (scenario === 'eligible_cancellation') await deals.cancel(ctx, deal.id, { reason: 'Synthetic test cancellation (inside window)', cancelledAt: hoursAgo(1) });
      created.push({ scenario, dealId: deal.id, reference: deal.reference });
    }

    console.log('Delivering queued events…');
    await worker.drain();

    // Duplicate delivery check: re-send an already delivered payload; the partner should return the same event_id.
    const dup = created.find((c) => c.scenario === 'duplicate_delivery')!;
    const original = await ds.getRepository(IntegrationEvent).findOne({ where: { organizationId: org.id, dealId: dup.dealId, eventKey: 'closed_won' } });
    if (original?.status === 'delivered') {
      const credential = await delivery.credentialFor(conn);
      const target = adapter.resolveTarget(conn, credential);
      if (!target.configError && credential) {
        const r = await adapter.deliver(original, target, credential);
        const same = r.externalEventId === original.externalEventId;
        console.log(
          `Duplicate check for ${dup.reference}/closed_won: HTTP ${r.httpStatus}, event_id ${r.externalEventId ?? '(none)'} — ` +
            (same ? 'SAME as original (partner deduplicated by deal_id+stage)' : `DIFFERENT from original ${original.externalEventId} — raise with Solcertain`),
        );
      }
    } else console.log(`Duplicate check skipped: original event is ${original?.status ?? 'missing'}`);

    const rows: Array<Record<string, string>> = await ds.query(
      `SELECT d.reference AS deal_id, e.event_key AS stage, e.status, coalesce(e.external_event_id, '') AS external_event_id,
              coalesce(e.delivered_environment, '') AS environment, coalesce(e.last_error, '') AS last_error
         FROM integration_events e JOIN deals d ON d.id = e.deal_id
        WHERE e.organization_id = $1 AND e.deal_id = ANY($2) ORDER BY d.reference, e.sequence`,
      [org.id, created.map((c) => c.dealId)],
    );
    console.table(rows);
    if (conn.environment === 'mock') console.log('NOTE: mock acknowledgements are NOT partner confirmations. Repeat in sandbox before go-live.');
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
