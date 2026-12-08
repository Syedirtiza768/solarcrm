/* eslint-disable no-console */
/**
 * Provision a real (non-demo) organization with its administrators.
 *
 * Reads JSON from stdin so passwords never appear in process lists or shell history:
 *   {
 *     "name": "Green Brilliance", "slug": "green-brilliance", "prefix": "GB", "timezone": "America/New_York",
 *     "password": "<initial password, min 12 chars>",
 *     "users": [{ "email": "a@b.com", "firstName": "A", "lastName": "B", "role": "company_admin" }]
 *   }
 *
 * Usage (production): cat org.json | docker compose run --rm -T api node dist/database/scripts/provision-organization.js
 *
 * The Solcertain connection is created PAUSED: Closed Won / installed / cancelled events are recorded
 * durably and held until an Integration Administrator enters the Solcertain key and enables delivery.
 * No mock credential is configured, so no real event can ever be "delivered" to the mock receiver.
 */
import 'reflect-metadata';
import { DataSource, In } from 'typeorm';
import { dataSourceOptions } from '../data-source';
import { Role, User } from '../../modules/identity/identity.entities';
import { SYSTEM_ROLES } from '../../modules/identity/permissions.catalog';
import { createUser, provisionOrganization } from '../../modules/organizations/provisioning';
import { Organization } from '../../modules/organizations/organization.entity';
import { AuditLog } from '../../modules/audit/audit-log.entity';

interface Input {
  name: string;
  slug: string;
  prefix?: string;
  timezone?: string;
  password: string;
  users: Array<{ email: string; firstName: string; lastName: string; role?: string }>;
}

async function readStdin() {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Input;
}

async function main() {
  const input = await readStdin();
  if (!input.name || !/^[a-z0-9-]{3,60}$/.test(input.slug ?? '')) throw new Error('name and a lowercase slug are required');
  if (!input.password || input.password.length < 12) throw new Error('password must be at least 12 characters');
  if (!input.users?.length) throw new Error('at least one user is required');
  const roleKeys = new Set(SYSTEM_ROLES.map((r) => r.key));
  for (const u of input.users) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u.email)) throw new Error(`invalid email ${u.email}`);
    if (u.role && !roleKeys.has(u.role)) throw new Error(`unknown role ${u.role}`);
    if (u.role === 'platform_admin') throw new Error('platform_admin cannot be granted by this script');
  }

  const ds = new DataSource(dataSourceOptions());
  await ds.initialize();
  try {
    const result = await ds.transaction(async (m) => {
      let org = await m.findOne(Organization, { where: { slug: input.slug } });
      let created = false;
      if (!org) {
        org = (await provisionOrganization(m, { name: input.name, slug: input.slug, prefix: input.prefix ?? 'CRM', timezone: input.timezone ?? 'America/New_York' })).org;
        created = true;
      }
      const roles = await m.find(Role, { where: { organizationId: org.id } });
      const users: string[] = [];
      for (const u of input.users) {
        const email = u.email.trim().toLowerCase();
        const exists = await m.findOne(User, { where: { email } });
        if (exists) {
          if (exists.organizationId !== org.id) throw new Error(`${email} already belongs to another organization`);
          users.push(`${email} (already existed, unchanged)`);
          continue;
        }
        const role = roles.find((r) => r.key === (u.role ?? 'company_admin'))!;
        const user = await createUser(m, org.id, { email, firstName: u.firstName.trim(), lastName: u.lastName.trim(), password: input.password, roles: [role] });
        await m.insert(AuditLog, { organizationId: org.id, actorId: null, actorType: 'system', action: 'user.created', entityType: 'user', entityId: user.id, before: null, after: { email, roles: [role.key], via: 'provision-organization' } as any });
        users.push(`${email} (${role.key})`);
      }
      const roleCount = await m.count(Role, { where: { organizationId: org.id, key: In([...roleKeys]) } });
      return { organization: { id: org.id, name: org.name, slug: org.slug, created }, roles: roleCount, users };
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await ds.destroy();
  }
}

main().catch((e) => {
  console.error(`Provisioning failed: ${(e as Error).message}`);
  process.exit(1);
});
