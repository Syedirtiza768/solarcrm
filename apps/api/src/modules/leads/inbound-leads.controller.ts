import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Req, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { safeEqual, SecretBox } from '@/common/crypto';
import { Public } from '@/common/decorators';
import { redact } from '@/common/logger';
import { normalizePhone, zip5 } from '@/common/normalize';
import { systemContext } from '@/common/request-context';
import { IntegrationConnection, IntegrationCredential, IntegrationFieldMapping, IntegrationInboundLog } from '@/modules/integrations/integration.entities';
import { LeadIntakeInput, LeadIntakeService } from './lead-intake.service';

/**
 * Provisional default mapping for inbound partner leads. Solcertain has not yet supplied its inbound
 * lead delivery specification; administrators can override this per connection (field mappings).
 */
export const DEFAULT_INBOUND_MAPPING: Array<Pick<IntegrationFieldMapping, 'sourcePath' | 'targetField' | 'transform' | 'isRequired'>> = [
  { sourcePath: 'lead_id', targetField: 'externalId', transform: 'trim', isRequired: true },
  { sourcePath: 'first_name', targetField: 'contact.firstName', transform: 'trim', isRequired: true },
  { sourcePath: 'last_name', targetField: 'contact.lastName', transform: 'trim', isRequired: false },
  { sourcePath: 'email', targetField: 'contact.email', transform: 'lower', isRequired: false },
  { sourcePath: 'phone', targetField: 'contact.phone', transform: 'phone', isRequired: false },
  { sourcePath: 'address', targetField: 'property.street', transform: 'trim', isRequired: false },
  { sourcePath: 'city', targetField: 'property.city', transform: 'trim', isRequired: false },
  { sourcePath: 'state', targetField: 'property.state', transform: 'upper', isRequired: false },
  { sourcePath: 'zip', targetField: 'property.zip', transform: 'zip5', isRequired: false },
  { sourcePath: 'utility', targetField: 'property.utilityProvider', transform: 'trim', isRequired: false },
  { sourcePath: 'avg_monthly_bill', targetField: 'property.avgMonthlyBill', transform: 'number', isRequired: false },
  { sourcePath: 'campaign', targetField: 'campaign', transform: 'trim', isRequired: false },
  { sourcePath: 'created_at', targetField: 'acquiredAt', transform: 'iso_date', isRequired: false },
];

function get(obj: any, path: string) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function set(obj: any, path: string, value: unknown) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys[keys.length - 1]] = value;
}
function transform(v: unknown, t: IntegrationFieldMapping['transform']) {
  if (v == null || v === '') return null;
  const s = String(v);
  switch (t) {
    case 'trim': return s.trim();
    case 'lower': return s.trim().toLowerCase();
    case 'upper': return s.trim().toUpperCase();
    case 'digits': return s.replace(/\D/g, '');
    case 'zip5': return zip5(s.padStart(5, '0'));
    case 'phone': return normalizePhone(s);
    case 'number': return Number.isNaN(Number(s)) ? null : Number(s);
    case 'iso_date': return Number.isNaN(Date.parse(s)) ? null : new Date(s).toISOString();
    case 'kw_to_w': return Math.round(Number(s) * 1000);
    default: return v;
  }
}

@ApiTags('inbound webhooks')
@Controller('inbound')
export class InboundLeadsController {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly intake: LeadIntakeService, private readonly box: SecretBox) {}

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Post(':connectionId/leads')
  @HttpCode(200)
  @ApiOperation({ summary: 'Inbound lead webhook (Authorization: Bearer <connection inbound secret>). Idempotent per provider lead ID.' })
  async receive(@Param('connectionId', ParseUUIDPipe) connectionId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    const conn = await this.ds.getRepository(IntegrationConnection).findOne({ where: { id: connectionId } });
    if (!conn || conn.status === 'archived') throw new UnauthorizedException();
    const log = (status: IntegrationInboundLog['status'], extra: Partial<IntegrationInboundLog> = {}) =>
      this.ds.getRepository(IntegrationInboundLog).insert({
        organizationId: conn.organizationId, connectionId, status, payload: redact(body) as Record<string, unknown>, ip: req.ip ?? null, ...extra,
      });

    const secrets = await this.ds
      .getRepository(IntegrationCredential)
      .createQueryBuilder('c')
      .addSelect('c.ciphertext')
      .where('c.connection_id = :id AND c.kind = :k AND c.is_active = true', { id: connectionId, k: 'inbound_secret' })
      .getMany();
    const presented = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!presented || !secrets.some((s) => safeEqual(this.box.decrypt(s.ciphertext), presented))) {
      await log('unauthorized', { payload: null });
      throw new UnauthorizedException({ code: 'invalid_signature', message: 'Invalid inbound credentials' });
    }

    const custom = await this.ds.getRepository(IntegrationFieldMapping).find({ where: { connectionId, direction: 'inbound' } });
    const mapping = custom.length ? custom : DEFAULT_INBOUND_MAPPING;
    const mapped: any = { contact: {}, property: {} };
    const missing: string[] = [];
    for (const f of mapping) {
      const v = transform(get(body, f.sourcePath), f.transform);
      if (v == null) {
        if (f.isRequired) missing.push(f.sourcePath);
        continue;
      }
      set(mapped, f.targetField, v);
    }
    if (missing.length) {
      await log('rejected', { error: `Missing required fields: ${missing.join(', ')}` });
      throw new UnprocessableEntityException({ code: 'missing_fields', message: 'Missing required fields', details: missing });
    }

    const [provider] = await this.ds.query(`SELECT key FROM lead_providers WHERE id = $1 OR (organization_id = $2 AND key = $3) LIMIT 1`, [
      conn.leadProviderId, conn.organizationId, conn.providerKey,
    ]);
    const input: LeadIntakeInput = {
      ...mapped,
      property: Object.keys(mapped.property).length ? mapped.property : null,
      providerKey: provider?.key ?? conn.providerKey,
      receivedVia: 'inbound_webhook',
      rawPayload: redact(body) as Record<string, unknown>,
    };
    try {
      const r = await this.intake.intake(systemContext(conn.organizationId, 'inbound'), input);
      await log(r.duplicate ? 'duplicate' : 'accepted', { leadId: r.lead.id, externalId: input.externalId ?? null });
      return { received: true, duplicate: r.duplicate, lead_id: r.lead.id };
    } catch (e) {
      await log('rejected', { error: (e as any).response?.message ?? (e as Error).message, externalId: input.externalId ?? null });
      throw e;
    }
  }
}
