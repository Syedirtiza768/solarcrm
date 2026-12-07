import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Brackets, DataSource } from 'typeorm';
import { RequestContext } from '@/common/request-context';
import { SavedView } from './contact.entities';

@Injectable()
export class SavedViewsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  list(ctx: RequestContext, entityType: string) {
    return this.ds
      .getRepository(SavedView)
      .createQueryBuilder('v')
      .where('v.organization_id = :org AND v.entity_type = :et', { org: ctx.orgId, et: entityType })
      .andWhere(new Brackets((b) => b.where('v.owner_id = :me', { me: ctx.userId }).orWhere('v.is_shared = true')))
      .orderBy('v.name')
      .getMany();
  }

  create(ctx: RequestContext, input: Pick<SavedView, 'entityType' | 'name' | 'filters'> & Partial<Pick<SavedView, 'columns' | 'sort' | 'isShared'>>) {
    return this.ds.getRepository(SavedView).save({
      organizationId: ctx.orgId,
      ownerId: ctx.userId!,
      entityType: input.entityType,
      name: input.name,
      filters: input.filters,
      columns: input.columns ?? [],
      sort: input.sort ?? null,
      isShared: input.isShared ?? false,
    });
  }

  async remove(ctx: RequestContext, id: string) {
    const r = await this.ds.getRepository(SavedView).delete({ id, organizationId: ctx.orgId, ownerId: ctx.userId! });
    if (!r.affected) throw new NotFoundException();
    return { ok: true };
  }
}
