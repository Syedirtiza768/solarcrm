import { EntityManager } from 'typeorm';
import { hashPassword, SecretBox } from '@/common/crypto';
import { Permission, Role, User } from '@/modules/identity/identity.entities';
import { PERMISSIONS, SYSTEM_ROLES } from '@/modules/identity/permissions.catalog';
import { IntegrationConnection, IntegrationCredential, IntegrationProvider } from '@/modules/integrations/integration.entities';
import { LeadProvider, LeadSource } from '@/modules/leads/lead.entities';
import { PipelinesService } from '@/modules/pipelines/pipelines.service';
import { PartnerAgreement } from '@/modules/revenue/revenue.entities';
import { Organization, OrganizationSettings } from './organization.entity';

/** Global catalogue rows (idempotent). */
export async function syncCatalog(m: EntityManager) {
  for (const [key, description] of Object.entries(PERMISSIONS))
    await m.query(
      `INSERT INTO permissions (key, module, description) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET description = EXCLUDED.description`,
      [key, key.split('.')[0], description],
    );
  await m.query(
    `INSERT INTO integration_providers (key, name, category, capabilities, is_available) VALUES ($1, $2, $3, $4, true)
     ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, capabilities = EXCLUDED.capabilities`,
    ['solcertain', 'Solcertain RevShare', 'lead_provider', JSON.stringify({ outboundWebhook: true, inboundLeads: true, pullApi: true })],
  );
}

const PROVIDERS: Array<Pick<LeadProvider, 'key' | 'name' | 'type' | 'defaultAcquisitionModel'> & { source: { name: string; channel: LeadSource['channel'] } }> = [
  { key: 'solcertain', name: 'Solcertain', type: 'lead_vendor', defaultAcquisitionModel: 'revenue_share', source: { name: 'Solcertain RevShare', channel: 'partner' } },
  { key: 'meta', name: 'Meta Lead Ads', type: 'ad_platform', defaultAcquisitionModel: 'cost_per_lead', source: { name: 'Meta Lead Ads', channel: 'paid_social' } },
  { key: 'google', name: 'Google Ads', type: 'ad_platform', defaultAcquisitionModel: 'cost_per_lead', source: { name: 'Google Ads', channel: 'paid_search' } },
  { key: 'website', name: 'Website', type: 'internal', defaultAcquisitionModel: 'organic', source: { name: 'Website form', channel: 'website' } },
  { key: 'referral', name: 'Customer Referral', type: 'referral_partner', defaultAcquisitionModel: 'referral_commission', source: { name: 'Referral', channel: 'referral' } },
  { key: 'door_to_door', name: 'Door-to-door', type: 'internal', defaultAcquisitionModel: 'organic', source: { name: 'Canvassing', channel: 'door_to_door' } },
  { key: 'call_center', name: 'Call Center', type: 'lead_vendor', defaultAcquisitionModel: 'cost_per_appointment', source: { name: 'Outsourced call center', channel: 'call_center' } },
  { key: 'purchased', name: 'Purchased Leads', type: 'lead_vendor', defaultAcquisitionModel: 'cost_per_lead', source: { name: 'Purchased list', channel: 'purchased' } },
];

export interface ProvisionResult {
  org: Organization;
  roles: Record<string, Role>;
  providers: Record<string, LeadProvider>;
  solcertainConnection: IntegrationConnection;
}

/** Creates a fully configured tenant: settings, roles, pipelines, providers, Solcertain connection (mock, paused). */
export async function provisionOrganization(m: EntityManager, input: { name: string; slug: string; timezone?: string; prefix?: string }): Promise<ProvisionResult> {
  await syncCatalog(m);
  const org = await m.save(Organization, { name: input.name, slug: input.slug, timezone: input.timezone ?? 'America/New_York', dealReferencePrefix: input.prefix ?? 'CRM', kind: 'organization' });
  const settings = await m.save(OrganizationSettings, { organizationId: org.id, attributionPolicy: 'first_touch', leadAssignmentStrategy: 'round_robin' });

  const allPerms = await m.find(Permission);
  const roles: Record<string, Role> = {};
  for (const def of SYSTEM_ROLES) {
    roles[def.key] = await m.save(Role, {
      organizationId: org.id, key: def.key, name: def.name, description: def.description, dataScope: def.dataScope, isSystem: true,
      permissions: allPerms.filter((p) => def.permissions.includes(p.key)),
    });
  }

  const pipeline = await PipelinesService.provisionDefaults(m, org.id);
  settings.defaultPipelineId = pipeline.id;
  await m.save(OrganizationSettings, settings);

  const providers: Record<string, LeadProvider> = {};
  for (const p of PROVIDERS) {
    providers[p.key] = await m.save(LeadProvider, { organizationId: org.id, key: p.key, name: p.name, type: p.type, defaultAcquisitionModel: p.defaultAcquisitionModel, integrationProviderKey: p.key === 'solcertain' ? 'solcertain' : null });
    await m.save(LeadSource, { organizationId: org.id, name: p.source.name, channel: p.source.channel, providerId: providers[p.key].id });
  }
  for (const s of [{ name: 'Manual entry', channel: 'manual' }, { name: 'CSV import', channel: 'csv_import' }, { name: 'External API', channel: 'api' }] as const)
    await m.save(LeadSource, { organizationId: org.id, name: s.name, channel: s.channel, providerId: null });

  const solcertainConnection = await m.save(IntegrationConnection, {
    organizationId: org.id, providerKey: 'solcertain', name: 'Solcertain RevShare', status: 'paused', environment: 'mock', deliveryMethod: 'push',
    settings: { cancellationWindowDays: 90, cancellationWindowMode: 'elapsed', pullApprovalNote: null }, leadProviderId: providers.solcertain.id,
  });
  // Pricing is not in the integration specification → explicitly unconfigured.
  await m.save(PartnerAgreement, {
    organizationId: org.id, providerId: providers.solcertain.id, connectionId: solcertainConnection.id, name: 'Solcertain RevShare Agreement',
    pricingModel: 'unconfigured', clawbackWindowDays: 90, notes: 'RevShare pricing formula not yet provided by Solcertain. Configure when the commercial terms are confirmed.',
  });
  return { org, roles, providers, solcertainConnection };
}

export async function createUser(
  m: EntityManager,
  orgId: string,
  input: { email: string; firstName: string; lastName: string; password: string; roles: Role[]; teamId?: string | null; territoryId?: string | null; receivesLeads?: boolean },
) {
  return m.save(User, {
    organizationId: orgId, email: input.email.toLowerCase(), passwordHash: await hashPassword(input.password), firstName: input.firstName, lastName: input.lastName,
    status: 'active', roles: input.roles, teamId: input.teamId ?? null, territoryId: input.territoryId ?? null, receivesLeads: input.receivesLeads ?? false,
  });
}

export async function setCredential(m: EntityManager, box: SecretBox, conn: IntegrationConnection, kind: 'api_key' | 'inbound_secret', environment: IntegrationConnection['environment'], secret: string) {
  await m.update(IntegrationCredential, { connectionId: conn.id, kind, environment, isActive: true }, { isActive: false, revokedAt: new Date() });
  await m.insert(IntegrationCredential, { organizationId: conn.organizationId, connectionId: conn.id, kind, environment, ciphertext: box.encrypt(secret), keyVersion: box.version, last4: secret.slice(-4) });
}

export { IntegrationProvider };
