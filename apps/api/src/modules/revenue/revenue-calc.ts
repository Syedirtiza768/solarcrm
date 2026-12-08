import { EntityManager } from 'typeorm';

export interface AgreementTerms {
  id?: string;
  pricing_model: string;
  rate: string | null;
  flat_fee: string | null;
  min_rate?: string | null;
  eligible_min_watts?: number | null;
  eligible_max_watts?: number | null;
}

export interface DealMeasures {
  contractWatts: number | null;
  contractValue: string | null;
  /** As-built watts; null until installation is confirmed */
  installedWatts: number | null;
}

export type LiabilityStatus = 'pricing_unconfigured' | 'calculated' | 'awaiting_installation' | 'floor_only' | 'out_of_range';

export interface Liability {
  amount: string | null;
  status: LiabilityStatus;
  rateApplied: string | null;
}

/**
 * Expected partner liability. Never assumes pricing that isn't configured.
 *
 * per_installed_watt (Solcertain, confirmed Dec 2026): max(rate, minRate) × installed DC watts, only once
 * installation is confirmed and only within the eligible size range. If only the floor is known (rate empty),
 * the amount is the contractual minimum and is labelled `floor_only`.
 */
export function computeLiability(a: AgreementTerms | undefined | null, d: DealMeasures): Liability {
  const none = (status: LiabilityStatus): Liability => ({ amount: null, status, rateApplied: null });
  if (!a || a.pricing_model === 'unconfigured') return none('pricing_unconfigured');
  const n = (v: string | null | undefined) => (v == null || v === '' ? null : Number(v));
  switch (a.pricing_model) {
    case 'per_installed_watt': {
      if (d.installedWatts == null) return none('awaiting_installation');
      const min = a.eligible_min_watts ?? null;
      const max = a.eligible_max_watts ?? null;
      if ((min != null && d.installedWatts < min) || (max != null && d.installedWatts > max)) return { amount: '0.00', status: 'out_of_range', rateApplied: null };
      const rate = n(a.rate);
      const floor = n(a.min_rate);
      if (rate == null && floor == null) return none('pricing_unconfigured');
      const applied = Math.max(rate ?? 0, floor ?? 0);
      return { amount: (applied * d.installedWatts).toFixed(2), status: rate == null ? 'floor_only' : 'calculated', rateApplied: applied.toFixed(6) };
    }
    case 'per_watt': {
      const rate = n(a.rate);
      if (rate == null || !d.contractWatts) return none('pricing_unconfigured');
      return { amount: (rate * d.contractWatts).toFixed(2), status: 'calculated', rateApplied: rate.toFixed(6) };
    }
    case 'percent_of_contract': {
      const rate = n(a.rate);
      if (rate == null || !d.contractValue) return none('pricing_unconfigured');
      return { amount: (rate * Number(d.contractValue)).toFixed(2), status: 'calculated', rateApplied: rate.toFixed(6) };
    }
    case 'flat_fee':
      return a.flat_fee ? { amount: Number(a.flat_fee).toFixed(2), status: 'calculated', rateApplied: null } : none('pricing_unconfigured');
    default:
      return none('pricing_unconfigured');
  }
}

/**
 * Recalculate one deal's revenue-share record from current data (installed watts, agreement terms).
 * Pre-invoice changes simply update the expectation; a change after an invoice is flagged for adjustment.
 */
export async function recomputeRevenueRecord(m: EntityManager, orgId: string, dealId: string) {
  const [r] = await m.query(
    `SELECT rs.id, rs.provider_id, rs.closed_at, rs.system_size_watts, rs.contract_value::text AS contract_value,
            rs.expected_liability::text AS old_liability, rs.clawback_status, rs.reconciliation_flags,
            sp.installed_at, sp.installed_system_watts, d.cancelled_at,
            (SELECT rc.invoiced_amount::text FROM reconciliation_records rc WHERE rc.revenue_share_record_id = rs.id) AS invoiced_amount
       FROM revenue_share_records rs
       JOIN deals d ON d.id = rs.deal_id
       LEFT JOIN solar_projects sp ON sp.deal_id = rs.deal_id
      WHERE rs.organization_id = $1 AND rs.deal_id = $2`,
    [orgId, dealId],
  );
  if (!r) return null;
  // the agreement in force on the billing date (installation for per-installed-watt, otherwise close)
  const [agreement] = await m.query(
    `SELECT id, pricing_model, rate::text AS rate, flat_fee::text AS flat_fee, min_rate::text AS min_rate, eligible_min_watts, eligible_max_watts
       FROM partner_agreements
      WHERE organization_id = $1 AND provider_id = $2
        AND (effective_from IS NULL OR effective_from <= $3::date) AND (effective_to IS NULL OR effective_to >= $3::date)
      ORDER BY effective_from DESC NULLS LAST LIMIT 1`,
    [orgId, r.provider_id, r.installed_at ?? r.closed_at],
  );
  const installedWatts = r.installed_at ? (r.installed_system_watts ?? r.system_size_watts) : null;
  const l = computeLiability(agreement, { contractWatts: r.system_size_watts, contractValue: r.contract_value, installedWatts });
  const billableAt = agreement?.pricing_model === 'per_installed_watt' ? r.installed_at ?? null : r.closed_at;
  const flags: string[] = r.reconciliation_flags ?? [];
  if (r.invoiced_amount != null && r.old_liability !== l.amount && !flags.includes('adjusted_after_invoice')) flags.push('adjusted_after_invoice');
  // a deal cancelled before it was ever billable has nothing to claw back
  const clawback = r.cancelled_at && billableAt == null && r.clawback_status === 'expected' ? 'none' : r.clawback_status;
  await m.query(
    `UPDATE revenue_share_records
        SET agreement_id = $2::uuid, expected_liability = $3::numeric, liability_status = $4::varchar, rate_applied = $5::numeric,
            installed_watts = $6::int, billable_at = $7::timestamptz, clawback_status = $8::varchar,
            expected_clawback_amount = CASE WHEN $8::varchar IN ('expected', 'confirmed') THEN $3::numeric ELSE NULL END,
            reconciliation_flags = $9::text[], updated_at = now()
      WHERE id = $1`,
    [r.id, agreement?.id ?? null, l.amount, l.status, l.rateApplied, installedWatts, billableAt, clawback, flags],
  );
  return l;
}
