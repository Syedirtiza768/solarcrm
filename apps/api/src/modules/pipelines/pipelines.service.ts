import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { RequestContext } from '@/common/request-context';
import { runInTransaction } from '@/common/transaction';
import { AuditService } from '@/modules/audit/audit.service';
import { ProjectStage } from '@/modules/projects/project.entities';
import { DEFAULT_PROJECT_STAGES, DEFAULT_SALES_STAGES } from './defaults';
import { Pipeline, PipelineStage, StageRequirements } from './pipeline.entities';

@Injectable()
export class PipelinesService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly audit: AuditService) {}

  static async provisionDefaults(m: EntityManager, orgId: string) {
    const pipeline = await m.save(Pipeline, { organizationId: orgId, name: 'Residential Solar Sales', type: 'sales', isDefault: true, isActive: true });
    await m.insert(
      PipelineStage,
      DEFAULT_SALES_STAGES.map((s, i) => ({
        organizationId: orgId, pipelineId: pipeline.id, key: s.key, name: s.name, color: s.color, position: i, probability: s.probability,
        semantic: s.semantic, isOutcome: !!s.isOutcome, isSystem: true, requirements: s.requirements ?? {},
      })),
    );
    await m.insert(
      ProjectStage,
      DEFAULT_PROJECT_STAGES.map((s, i) => ({ organizationId: orgId, key: s.key, name: s.name, semantic: s.semantic, color: s.color, position: i, isOptional: !!s.isOptional })),
    );
    return pipeline;
  }

  async list(ctx: RequestContext) {
    const pipelines = await this.ds.getRepository(Pipeline).find({ where: { organizationId: ctx.orgId }, relations: { stages: true }, order: { createdAt: 'ASC' } });
    for (const p of pipelines) p.stages = (p.stages ?? []).sort((a, b) => a.position - b.position);
    return pipelines;
  }

  async defaultPipeline(m: EntityManager, orgId: string) {
    const p = await m.findOne(Pipeline, { where: { organizationId: orgId, isDefault: true, isActive: true } });
    if (!p) throw new BadRequestException({ code: 'no_pipeline', message: 'No default pipeline configured' });
    return p;
  }

  async stageBySemantic(m: EntityManager, orgId: string, pipelineId: string, semantic: PipelineStage['semantic']) {
    const s = await m.findOne(PipelineStage, { where: { organizationId: orgId, pipelineId, semantic, isActive: true }, order: { position: 'ASC' } });
    if (!s) throw new BadRequestException({ code: 'stage_missing', message: `Pipeline has no active ${semantic} stage` });
    return s;
  }

  async stageByKey(m: EntityManager, orgId: string, pipelineId: string, key: string) {
    return m.findOne(PipelineStage, { where: { organizationId: orgId, pipelineId, key } });
  }

  async updateStage(ctx: RequestContext, stageId: string, input: { name?: string; color?: string; probability?: number; position?: number; isActive?: boolean; requirements?: StageRequirements }) {
    return runInTransaction(this.ds, async (m) => {
      const s = await m.findOne(PipelineStage, { where: { id: stageId, organizationId: ctx.orgId } });
      if (!s) throw new NotFoundException();
      const before = { ...s };
      if (input.isActive === false) {
        if (s.isSystem && s.semantic !== 'open') throw new BadRequestException({ code: 'stage_required', message: 'Outcome stages required by the platform cannot be deactivated' });
        const [{ n: inUse }] = await m.query(`SELECT count(*)::int AS n FROM deals WHERE stage_id = $1 AND organization_id = $2 AND deleted_at IS NULL`, [stageId, ctx.orgId]);
        if (inUse) throw new ConflictException({ code: 'stage_in_use', message: `${inUse} opportunities are in this stage; move them first` });
      }
      if (input.requirements?.requiresSignedContract === false && s.semantic === 'closed_won')
        throw new BadRequestException({ code: 'requirement_fixed', message: 'Closed Won always requires a signed contract' });
      Object.assign(s, {
        name: input.name ?? s.name,
        color: input.color ?? s.color,
        probability: input.probability ?? s.probability,
        isActive: input.isActive ?? s.isActive,
        requirements: input.requirements ? { ...s.requirements, ...input.requirements } : s.requirements,
      });
      if (input.position !== undefined && input.position !== s.position) {
        const stages = await m.find(PipelineStage, { where: { pipelineId: s.pipelineId, organizationId: ctx.orgId }, order: { position: 'ASC' } });
        const ordered = stages.filter((x) => x.id !== s.id);
        ordered.splice(Math.max(0, Math.min(input.position, ordered.length)), 0, s);
        for (const [i, x] of ordered.entries()) await m.update(PipelineStage, x.id, { position: i });
        s.position = ordered.indexOf(s);
      }
      await m.save(PipelineStage, s);
      await this.audit.log(m, ctx, 'pipeline.stage_updated', 'pipeline_stage', s.id, before, s);
      return s;
    });
  }

  async createStage(ctx: RequestContext, pipelineId: string, input: { name: string; color?: string; probability?: number; position?: number; requirements?: StageRequirements }) {
    return runInTransaction(this.ds, async (m) => {
      const p = await m.findOne(Pipeline, { where: { id: pipelineId, organizationId: ctx.orgId } });
      if (!p) throw new NotFoundException();
      let key = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50) || 'stage';
      if (await m.exists(PipelineStage, { where: { pipelineId, key } })) key = `${key}_${Date.now().toString(36)}`;
      const stages = await m.find(PipelineStage, { where: { pipelineId }, order: { position: 'ASC' } });
      const closedWonPos = stages.find((s) => s.semantic === 'closed_won')?.position ?? stages.length;
      const position = Math.min(input.position ?? closedWonPos, closedWonPos);
      for (const s of stages.filter((x) => x.position >= position)) await m.update(PipelineStage, s.id, { position: s.position + 1 });
      const stage = await m.save(PipelineStage, {
        organizationId: ctx.orgId, pipelineId, key, name: input.name, color: input.color ?? '#64748b', position, probability: input.probability ?? 50,
        semantic: 'open', isOutcome: false, isSystem: false, requirements: input.requirements ?? {},
      });
      await this.audit.log(m, ctx, 'pipeline.stage_created', 'pipeline_stage', stage.id, null, stage);
      return stage;
    });
  }

  projectStages(ctx: RequestContext) {
    return this.ds.getRepository(ProjectStage).find({ where: { organizationId: ctx.orgId }, order: { position: 'ASC' } });
  }
}
