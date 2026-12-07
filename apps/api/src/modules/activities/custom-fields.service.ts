import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RequestContext } from '@/common/request-context';
import { AuditService } from '@/modules/audit/audit.service';
import { CustomFieldDefinition } from './activity.entities';

type EntityType = CustomFieldDefinition['entityType'];

@Injectable()
export class CustomFieldsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly audit: AuditService) {}

  list(ctx: RequestContext, entityType?: EntityType) {
    return this.ds.getRepository(CustomFieldDefinition).find({
      where: { organizationId: ctx.orgId, ...(entityType ? { entityType } : {}) },
      order: { entityType: 'ASC', position: 'ASC' },
    });
  }

  async upsert(ctx: RequestContext, id: string | null, input: Partial<CustomFieldDefinition>) {
    const repo = this.ds.getRepository(CustomFieldDefinition);
    let def: CustomFieldDefinition | null;
    if (id) {
      def = await repo.findOne({ where: { id, organizationId: ctx.orgId } });
      if (!def) throw new NotFoundException();
      // key / entity / type are stable once created (values already stored against them)
      Object.assign(def, { label: input.label ?? def.label, options: input.options ?? def.options, required: input.required ?? def.required, position: input.position ?? def.position, isActive: input.isActive ?? def.isActive });
    } else {
      if (!input.entityType || !input.label || !input.fieldType) throw new BadRequestException('entityType, label and fieldType are required');
      const key = (input.key ?? input.label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60);
      def = repo.create({ organizationId: ctx.orgId, entityType: input.entityType, key, label: input.label, fieldType: input.fieldType, options: input.options ?? [], required: input.required ?? false, position: input.position ?? 0 });
    }
    if (def.fieldType === 'select' && !def.options.length) throw new BadRequestException('Select fields need at least one option');
    await repo.save(def);
    await this.audit.log(null, ctx, id ? 'custom_field.updated' : 'custom_field.created', 'custom_field', def.id, null, def);
    return def;
  }

  /** Validates and coerces custom field values against active definitions. Unknown keys are rejected. */
  async validate(ctx: RequestContext, entityType: EntityType, values: Record<string, unknown>, isCreate: boolean) {
    const defs = await this.ds.getRepository(CustomFieldDefinition).find({ where: { organizationId: ctx.orgId, entityType, isActive: true } });
    const byKey = new Map(defs.map((d) => [d.key, d]));
    const out: Record<string, unknown> = {};
    const errors: string[] = [];
    for (const [k, v] of Object.entries(values ?? {})) {
      const d = byKey.get(k);
      if (!d) {
        errors.push(`Unknown custom field "${k}"`);
        continue;
      }
      if (v === null || v === '') {
        out[k] = null;
        continue;
      }
      switch (d.fieldType) {
        case 'number':
          if (Number.isNaN(Number(v))) errors.push(`${d.label} must be a number`);
          else out[k] = Number(v);
          break;
        case 'boolean':
          out[k] = v === true || v === 'true';
          break;
        case 'date':
          if (Number.isNaN(Date.parse(String(v)))) errors.push(`${d.label} must be a date`);
          else out[k] = String(v).slice(0, 10);
          break;
        case 'select':
          if (!d.options.includes(String(v))) errors.push(`${d.label} must be one of: ${d.options.join(', ')}`);
          else out[k] = String(v);
          break;
        default:
          out[k] = String(v).slice(0, 2000);
      }
    }
    if (isCreate) for (const d of defs) if (d.required && (out[d.key] === undefined || out[d.key] === null)) errors.push(`${d.label} is required`);
    if (errors.length) throw new BadRequestException({ code: 'invalid_custom_fields', message: errors.join('; '), details: errors });
    return out;
  }
}
