import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { can, RequestContext } from '@/common/request-context';

export interface ReportFilters {
  from: string; // ISO, inclusive
  to: string; // ISO, exclusive
  teamId?: string;
  ownerId?: string;
  providerId?: string;
  sourceId?: string;
  territoryId?: string;
}

/**
 * KPI definitions (also documented in docs/06-kpi-definitions.md and returned to the UI):
 * every KPI states its numerator/denominator and population (cohort = leads acquired in period,
 * or events occurring in period). Signed contract value is never presented as revenue collected.
 */
export const KPI_DEFINITIONS: Record<string, { label: string; definition: string }> = {
  totalLeads: { label: 'Total leads', definition: 'Leads with acquired_at in the period.' },
  newLeadsToday: { label: 'New leads today', definition: 'Leads acquired since local midnight (organization timezone).' },
  unassignedLeads: { label: 'Unassigned leads', definition: 'Current open leads (not converted / disqualified / duplicate) with no owner. Snapshot, ignores the date range.' },
  awaitingContact: { label: 'Awaiting contact', definition: 'Current leads in New/Assigned with zero contact attempts. Snapshot.' },
  contactRate: { label: 'Contact rate', definition: 'Leads acquired in period that were contacted at least once ÷ leads acquired in period.' },
  qualifiedLeads: { label: 'Qualified leads', definition: 'Leads acquired in period that reached Qualified (qualified_at set).' },
  appointmentsScheduled: { label: 'Appointments scheduled', definition: 'Consultation appointments created in period.' },
  appointmentsCompleted: { label: 'Appointments completed', definition: 'Consultation appointments starting in period with status Completed.' },
  showRate: { label: 'Show rate', definition: 'Completed ÷ (Completed + No-show) for consultations starting in period.' },
  proposalsIssued: { label: 'Proposals issued', definition: 'Opportunities that entered Proposal Presented during the period (distinct).' },
  contractsSigned: { label: 'Contracts signed', definition: 'Contracts with signed_at in period (excludes void).' },
  closedWon: { label: 'Closed won', definition: 'Opportunities whose FIRST Closed Won occurred in period. Re-closes are not counted again.' },
  closedLost: { label: 'Closed lost', definition: 'Opportunities that entered Closed Lost during the period (distinct).' },
  contractedCapacityWatts: { label: 'Contracted capacity', definition: 'Σ signed DC watts of the primary contract for deals first closed in period (gross of later cancellations).' },
  contractedValue: { label: 'Signed contract value', definition: 'Σ signed contract value (before financing fees) for deals first closed in period. Not collected or recognized revenue.' },
  avgSystemSizeWatts: { label: 'Average system size', definition: 'Contracted capacity ÷ closed won.' },
  avgContractValue: { label: 'Average contract value', definition: 'Signed contract value ÷ closed won.' },
  pipelineValue: { label: 'Open pipeline value', definition: 'Σ estimated value of currently open opportunities (snapshot). Weighted = Σ value × stage probability.' },
  cancellationRate: { label: 'Cancellation rate', definition: 'Of deals first closed in period, the share cancelled since (cohort).' },
  installedValue: { label: 'Installed contract value', definition: 'Σ signed contract value for deals whose installation was confirmed in period.' },
  integrationFailures: { label: 'Integration issues', definition: 'Partner events currently blocked (data correction needed), dead-lettered, or retried 3+ times.' },
};

@Injectable()
export class ReportingService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** WHERE fragments for leads (l) / deals (d) honoring filters + record scope. */
  private filterSql(ctx: RequestContext, f: ReportFilters, params: unknown[], alias: 'l' | 'd') {
    const parts: string[] = [];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      parts.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (f.ownerId) add(`${alias}.owner_id = ?`, f.ownerId);
    if (f.teamId) add(`${alias}.owner_id IN (SELECT id FROM users WHERE team_id = ?)`, f.teamId);
    if (ctx.dataScope === 'own') add(`${alias}.owner_id = ?`, ctx.userId);
    if (ctx.dataScope === 'team' && ctx.teamId) add(`(${alias}.owner_id IS NULL OR ${alias}.owner_id IN (SELECT id FROM users WHERE team_id = ?))`, ctx.teamId);
    if (alias === 'l') {
      if (f.providerId) add('l.provider_id = ?', f.providerId);
      if (f.sourceId) add('l.source_id = ?', f.sourceId);
      if (f.territoryId) add('l.property_id IN (SELECT id FROM properties WHERE territory_id = ?)', f.territoryId);
    } else {
      if (f.providerId) add('EXISTS (SELECT 1 FROM attribution_records ar WHERE ar.deal_id = d.id AND ar.is_billable AND ar.superseded_at IS NULL AND ar.provider_id = ?)', f.providerId);
      if (f.sourceId) add('d.lead_id IN (SELECT id FROM leads WHERE source_id = ?)', f.sourceId);
      if (f.territoryId) add('d.property_id IN (SELECT id FROM properties WHERE territory_id = ?)', f.territoryId);
    }
    return parts.length ? ' AND ' + parts.join(' AND ') : '';
  }

  private async periodMetrics(ctx: RequestContext, f: ReportFilters) {
    const p: unknown[] = [ctx.orgId, f.from, f.to];
    const lf = this.filterSql(ctx, f, p, 'l');
    const df = this.filterSql(ctx, f, p, 'd');
    const [r] = await this.ds.query(
      `WITH lead_cohort AS (
         SELECT l.* FROM leads l WHERE l.organization_id = $1 AND l.deleted_at IS NULL AND l.acquired_at >= $2 AND l.acquired_at < $3 ${lf}
       ),
       deal_scope AS (SELECT d.* FROM deals d WHERE d.organization_id = $1 AND d.deleted_at IS NULL ${df}),
       closed AS (
         SELECT d.id, d.cancelled_at, k.system_size_watts, k.contract_value
           FROM deal_scope d
           LEFT JOIN LATERAL (SELECT system_size_watts, contract_value FROM contracts WHERE deal_id = d.id AND is_primary AND signed_at IS NOT NULL ORDER BY signed_at DESC LIMIT 1) k ON true
          WHERE d.first_closed_won_at >= $2 AND d.first_closed_won_at < $3
       ),
       appts AS (
         SELECT a.* FROM appointments a WHERE a.organization_id = $1 AND a.type IN ('consultation_in_home','consultation_virtual')
           AND (a.deal_id IS NULL OR a.deal_id IN (SELECT id FROM deal_scope))
       )
       SELECT
         (SELECT count(*) FROM lead_cohort)::int AS total_leads,
         (SELECT count(*) FROM lead_cohort WHERE first_contacted_at IS NOT NULL)::int AS contacted_leads,
         (SELECT count(*) FROM lead_cohort WHERE qualified_at IS NOT NULL)::int AS qualified_leads,
         (SELECT coalesce(sum(lead_cost), 0) FROM lead_cohort)::text AS lead_cost,
         (SELECT count(*) FROM appts WHERE created_at >= $2 AND created_at < $3)::int AS appointments_scheduled,
         (SELECT count(*) FROM appts WHERE starts_at >= $2 AND starts_at < $3 AND status = 'completed')::int AS appointments_completed,
         (SELECT count(*) FROM appts WHERE starts_at >= $2 AND starts_at < $3 AND status = 'no_show')::int AS appointments_no_show,
         (SELECT count(DISTINCT h.deal_id) FROM deal_stage_history h JOIN pipeline_stages s ON s.id = h.to_stage_id
           WHERE h.organization_id = $1 AND s.key = 'proposal_presented' AND h.changed_at >= $2 AND h.changed_at < $3
             AND h.deal_id IN (SELECT id FROM deal_scope))::int AS proposals_issued,
         (SELECT count(*) FROM contracts k WHERE k.organization_id = $1 AND k.signed_at >= $2 AND k.signed_at < $3 AND k.status <> 'void'
             AND k.deal_id IN (SELECT id FROM deal_scope))::int AS contracts_signed,
         (SELECT count(*) FROM closed)::int AS closed_won,
         (SELECT count(*) FROM closed WHERE cancelled_at IS NOT NULL)::int AS closed_won_cancelled,
         (SELECT count(DISTINCT h.deal_id) FROM deal_stage_history h WHERE h.organization_id = $1 AND h.to_semantic = 'closed_lost'
             AND h.changed_at >= $2 AND h.changed_at < $3 AND h.deal_id IN (SELECT id FROM deal_scope))::int AS closed_lost,
         (SELECT coalesce(sum(system_size_watts), 0) FROM closed)::bigint AS contracted_watts,
         (SELECT coalesce(sum(contract_value), 0) FROM closed)::text AS contracted_value,
         (SELECT coalesce(sum(k.contract_value), 0) FROM deal_scope d
            JOIN LATERAL (SELECT contract_value FROM contracts WHERE deal_id = d.id AND is_primary AND signed_at IS NOT NULL ORDER BY signed_at DESC LIMIT 1) k ON true
           WHERE d.installed_at >= $2 AND d.installed_at < $3)::text AS installed_value,
         (SELECT count(*) FROM deal_scope WHERE cancelled_at >= $2 AND cancelled_at < $3)::int AS cancellations_in_period`,
      p,
    );
    const n = (v: unknown) => Number(v ?? 0);
    const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
    return {
      totalLeads: n(r.total_leads),
      contactRate: ratio(n(r.contacted_leads), n(r.total_leads)),
      qualifiedLeads: n(r.qualified_leads),
      leadCost: r.lead_cost,
      appointmentsScheduled: n(r.appointments_scheduled),
      appointmentsCompleted: n(r.appointments_completed),
      showRate: ratio(n(r.appointments_completed), n(r.appointments_completed) + n(r.appointments_no_show)),
      proposalsIssued: n(r.proposals_issued),
      contractsSigned: n(r.contracts_signed),
      closedWon: n(r.closed_won),
      closedLost: n(r.closed_lost),
      contractedCapacityWatts: n(r.contracted_watts),
      contractedValue: r.contracted_value,
      avgSystemSizeWatts: n(r.closed_won) ? Math.round(n(r.contracted_watts) / n(r.closed_won)) : null,
      avgContractValue: n(r.closed_won) ? (n(r.contracted_value) / n(r.closed_won)).toFixed(2) : null,
      cancellationRate: ratio(n(r.closed_won_cancelled), n(r.closed_won)),
      cancellationsInPeriod: n(r.cancellations_in_period),
      installedValue: r.installed_value,
    };
  }

  async dashboard(ctx: RequestContext, f: ReportFilters) {
    const span = new Date(f.to).getTime() - new Date(f.from).getTime();
    const prev: ReportFilters = { ...f, from: new Date(new Date(f.from).getTime() - span).toISOString(), to: f.from };
    const [current, previous, snapshot] = await Promise.all([this.periodMetrics(ctx, f), this.periodMetrics(ctx, prev), this.snapshot(ctx, f)]);
    const financial = can(ctx, 'reports.financial');
    const mask = <T extends Record<string, unknown>>(m: T) =>
      financial ? m : { ...m, contractedValue: null, avgContractValue: null, leadCost: null, installedValue: null, pipelineValue: null, weightedPipelineValue: null };
    return {
      period: { from: f.from, to: f.to },
      previousPeriod: { from: prev.from, to: prev.to },
      current: mask({ ...current, ...snapshot }),
      previous: mask(previous),
      definitions: KPI_DEFINITIONS,
      financialVisible: financial,
    };
  }

  private async snapshot(ctx: RequestContext, f: ReportFilters) {
    const p: unknown[] = [ctx.orgId];
    const lf = this.filterSql(ctx, { ...f }, p, 'l');
    const df = this.filterSql(ctx, { ...f }, p, 'd');
    const [r] = await this.ds.query(
      `SELECT
         (SELECT count(*) FROM leads l JOIN organizations o ON o.id = l.organization_id
           WHERE l.organization_id = $1 AND l.deleted_at IS NULL
             AND l.acquired_at >= (date_trunc('day', now() AT TIME ZONE o.timezone) AT TIME ZONE o.timezone) ${lf})::int AS new_today,
         (SELECT count(*) FROM leads l WHERE l.organization_id = $1 AND l.deleted_at IS NULL AND l.owner_id IS NULL
             AND l.status NOT IN ('converted','not_qualified','duplicate') ${lf})::int AS unassigned,
         (SELECT count(*) FROM leads l WHERE l.organization_id = $1 AND l.deleted_at IS NULL AND l.status IN ('new','assigned') AND l.contact_attempts = 0 ${lf})::int AS awaiting,
         (SELECT coalesce(sum(d.estimated_value), 0) FROM deals d WHERE d.organization_id = $1 AND d.deleted_at IS NULL AND d.status = 'open' ${df})::text AS pipeline_value,
         (SELECT coalesce(sum(d.estimated_value * coalesce(d.probability_override, s.probability) / 100.0), 0)
            FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id WHERE d.organization_id = $1 AND d.deleted_at IS NULL AND d.status = 'open' ${df})::numeric(14,2)::text AS weighted,
         (SELECT count(*) FROM deals d WHERE d.organization_id = $1 AND d.deleted_at IS NULL AND d.status = 'open' ${df})::int AS open_deals,
         (SELECT count(*) FROM integration_events e WHERE e.organization_id = $1
             AND (e.status IN ('blocked','dead_letter') OR (e.status = 'retry_scheduled' AND e.attempt_count >= 3)))::int AS integration_failures`,
      p,
    );
    return {
      newLeadsToday: Number(r.new_today),
      unassignedLeads: Number(r.unassigned),
      awaitingContact: Number(r.awaiting),
      pipelineValue: r.pipeline_value,
      weightedPipelineValue: r.weighted,
      openDeals: Number(r.open_deals),
      integrationFailures: Number(r.integration_failures),
    };
  }

  /** Funnel + unit economics by provider/source (section 13: lead-source financial intelligence). */
  async leadSources(ctx: RequestContext, f: ReportFilters, groupBy: 'provider' | 'source' | 'campaign' = 'provider') {
    const p: unknown[] = [ctx.orgId, f.from, f.to];
    const lf = this.filterSql(ctx, f, p, 'l');
    const key =
      groupBy === 'source' ? `coalesce(ls.name, 'Unspecified')` : groupBy === 'campaign' ? `coalesce(nullif(l.campaign, ''), 'No campaign')` : `coalesce(lp.name, 'Direct / manual')`;
    const rows = await this.ds.query(
      `WITH cohort AS (
         SELECT l.*, ${key} AS grp, lp.key AS provider_key
           FROM leads l LEFT JOIN lead_providers lp ON lp.id = l.provider_id LEFT JOIN lead_sources ls ON ls.id = l.source_id
          WHERE l.organization_id = $1 AND l.deleted_at IS NULL AND l.acquired_at >= $2 AND l.acquired_at < $3 ${lf}
       ),
       deal_k AS (
         SELECT d.id, d.lead_id, d.first_closed_won_at, d.installed_at, d.cancelled_at, k.system_size_watts, k.contract_value
           FROM deals d LEFT JOIN LATERAL (SELECT system_size_watts, contract_value FROM contracts WHERE deal_id = d.id AND is_primary AND signed_at IS NOT NULL ORDER BY signed_at DESC LIMIT 1) k ON true
          WHERE d.organization_id = $1 AND d.deleted_at IS NULL
       )
       SELECT c.grp AS name, max(c.provider_key) AS provider_key,
              count(*)::int AS leads,
              count(*) FILTER (WHERE c.first_contacted_at IS NOT NULL)::int AS contacted,
              count(*) FILTER (WHERE c.qualified_at IS NOT NULL)::int AS qualified,
              count(DISTINCT a.lead_id)::int AS appointments,
              count(DISTINCT a.lead_id) FILTER (WHERE a.status = 'completed')::int AS appointments_completed,
              count(dk.id) FILTER (WHERE dk.first_closed_won_at IS NOT NULL)::int AS closed_won,
              count(dk.id) FILTER (WHERE dk.cancelled_at IS NOT NULL)::int AS cancelled,
              count(dk.id) FILTER (WHERE dk.installed_at IS NOT NULL AND dk.cancelled_at IS NULL)::int AS installed,
              coalesce(sum(dk.contract_value) FILTER (WHERE dk.first_closed_won_at IS NOT NULL), 0)::text AS contracted_value,
              coalesce(sum(dk.contract_value) FILTER (WHERE dk.installed_at IS NOT NULL AND dk.cancelled_at IS NULL), 0)::text AS installed_value,
              coalesce(sum(dk.system_size_watts) FILTER (WHERE dk.installed_at IS NOT NULL AND dk.cancelled_at IS NULL), 0)::bigint AS installed_watts,
              coalesce(sum(c.lead_cost), 0)::text AS lead_cost
         FROM cohort c
         LEFT JOIN LATERAL (SELECT ap.lead_id, ap.status FROM appointments ap
                             WHERE ap.organization_id = $1 AND (ap.lead_id = c.id OR ap.deal_id = c.deal_id)
                               AND ap.type IN ('consultation_in_home','consultation_virtual') ORDER BY ap.starts_at DESC LIMIT 1) a ON true
         LEFT JOIN deal_k dk ON dk.id = c.deal_id
        GROUP BY c.grp ORDER BY leads DESC`,
      p,
    );
    const financial = can(ctx, 'reports.financial');
    return rows.map((r: any) => {
      const cost = Number(r.lead_cost);
      const div = (a: number, b: number) => (b > 0 ? a / b : null);
      const money = (v: number | null) => (v == null ? null : v.toFixed(2));
      const base = {
        name: r.name,
        providerKey: r.provider_key,
        leads: r.leads,
        contacted: r.contacted,
        qualified: r.qualified,
        appointments: r.appointments,
        appointmentsCompleted: r.appointments_completed,
        closedWon: r.closed_won,
        cancelled: r.cancelled,
        installed: r.installed,
        installedWatts: Number(r.installed_watts),
        contactRate: div(r.contacted, r.leads),
        qualificationRate: div(r.qualified, r.leads),
        appointmentRate: div(r.appointments, r.leads),
        showRate: div(r.appointments_completed, r.appointments),
        closeRate: div(r.closed_won, r.leads),
        cancellationRate: div(r.cancelled, r.closed_won),
      };
      if (!financial) return base;
      return {
        ...base,
        leadCost: r.lead_cost,
        contractedValue: r.contracted_value,
        installedValue: r.installed_value,
        costPerLead: money(div(cost, r.leads)),
        costPerQualifiedLead: money(div(cost, r.qualified)),
        costPerAppointment: money(div(cost, r.appointments)),
        costPerClosedDeal: money(div(cost, r.closed_won)),
        costPerInstalledCustomer: money(div(cost, r.installed)),
        costPerInstalledWatt: div(cost, Number(r.installed_watts))?.toFixed(4) ?? null,
        returnOnSpend: cost > 0 ? Number(r.contracted_value) / cost : null,
      };
    });
  }

  async repPerformance(ctx: RequestContext, f: ReportFilters) {
    const p: unknown[] = [ctx.orgId, f.from, f.to];
    const df = this.filterSql(ctx, f, p, 'd');
    const uf: string[] = [];
    if (f.teamId) uf.push(`AND u.team_id = $${p.push(f.teamId)}`);
    if (ctx.dataScope === 'own') uf.push(`AND u.id = $${p.push(ctx.userId)}`);
    else if (ctx.dataScope === 'team' && ctx.teamId) uf.push(`AND u.team_id = $${p.push(ctx.teamId)}`);
    const userFilter = uf.join(' ');
    const rows = await this.ds.query(
      `SELECT u.id, concat(u.first_name, ' ', u.last_name) AS name, t.name AS team,
              (SELECT count(*) FROM leads l WHERE l.owner_id = u.id AND l.acquired_at >= $2 AND l.acquired_at < $3)::int AS leads_assigned,
              (SELECT count(*) FROM leads l WHERE l.owner_id = u.id AND l.acquired_at >= $2 AND l.acquired_at < $3 AND l.first_contacted_at IS NOT NULL)::int AS leads_contacted,
              (SELECT count(*) FROM appointments a WHERE a.assigned_to_id = u.id AND a.starts_at >= $2 AND a.starts_at < $3 AND a.status = 'completed')::int AS appointments_completed,
              (SELECT count(*) FROM deals d WHERE d.owner_id = u.id AND d.first_closed_won_at >= $2 AND d.first_closed_won_at < $3 AND d.deleted_at IS NULL ${df})::int AS closed_won,
              (SELECT coalesce(sum(k.contract_value), 0) FROM deals d JOIN LATERAL (SELECT contract_value FROM contracts WHERE deal_id = d.id AND is_primary AND signed_at IS NOT NULL ORDER BY signed_at DESC LIMIT 1) k ON true
                WHERE d.owner_id = u.id AND d.first_closed_won_at >= $2 AND d.first_closed_won_at < $3 AND d.deleted_at IS NULL ${df})::text AS contracted_value,
              (SELECT coalesce(sum(k.system_size_watts), 0) FROM deals d JOIN LATERAL (SELECT system_size_watts FROM contracts WHERE deal_id = d.id AND is_primary AND signed_at IS NOT NULL ORDER BY signed_at DESC LIMIT 1) k ON true
                WHERE d.owner_id = u.id AND d.first_closed_won_at >= $2 AND d.first_closed_won_at < $3 AND d.deleted_at IS NULL ${df})::bigint AS contracted_watts,
              (SELECT count(*) FROM deals d WHERE d.owner_id = u.id AND d.status = 'open' AND d.deleted_at IS NULL)::int AS open_deals
         FROM users u LEFT JOIN teams t ON t.id = u.team_id
        WHERE u.organization_id = $1 AND u.status = 'active'
          ${userFilter}
        ORDER BY closed_won DESC, leads_assigned DESC`,
      p,
    );
    const financial = can(ctx, 'reports.financial');
    return rows
      .filter((r: any) => r.leads_assigned || r.closed_won || r.open_deals || r.appointments_completed)
      .map((r: any) => ({
        ...r,
        contracted_watts: Number(r.contracted_watts),
        contracted_value: financial ? r.contracted_value : null,
        contact_rate: r.leads_assigned ? r.leads_contacted / r.leads_assigned : null,
      }));
  }

  /** Daily series for the overview chart. */
  async trend(ctx: RequestContext, f: ReportFilters) {
    const p: unknown[] = [ctx.orgId, f.from, f.to];
    const lf = this.filterSql(ctx, f, p, 'l');
    const df = this.filterSql(ctx, f, p, 'd');
    return this.ds.query(
      `WITH days AS (
         SELECT generate_series(date_trunc('day', $2::timestamptz AT TIME ZONE o.timezone), date_trunc('day', ($3::timestamptz - interval '1 second') AT TIME ZONE o.timezone), interval '1 day') AS day, o.timezone
           FROM organizations o WHERE o.id = $1
       )
       SELECT to_char(days.day, 'YYYY-MM-DD') AS date,
              (SELECT count(*) FROM leads l WHERE l.organization_id = $1 AND l.deleted_at IS NULL AND (l.acquired_at AT TIME ZONE days.timezone)::date = days.day::date ${lf})::int AS leads,
              (SELECT count(*) FROM deals d WHERE d.organization_id = $1 AND d.deleted_at IS NULL AND (d.first_closed_won_at AT TIME ZONE days.timezone)::date = days.day::date ${df})::int AS closed_won
         FROM days ORDER BY days.day`,
      p,
    );
  }
}
