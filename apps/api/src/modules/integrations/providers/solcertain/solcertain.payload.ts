import { EntityManager } from 'typeorm';
import { zip5 } from '@/common/normalize';

export type SolcertainStage = 'closed_won' | 'installed' | 'cancelled';

/** Exactly the nine fields of the Solcertain RevShare specification — nothing else is ever sent. */
export interface SolcertainPayload {
  deal_id: string;
  lead_id: string;
  stage: SolcertainStage;
  system_size_watts: number;
  contract_value_usd: number;
  closed_at: string;
  installed_at: string | null;
  customer_name: string;
  customer_zip: string;
}

export const SOLCERTAIN_FIELDS: Array<keyof SolcertainPayload> = [
  'deal_id', 'lead_id', 'stage', 'system_size_watts', 'contract_value_usd', 'closed_at', 'installed_at', 'customer_name', 'customer_zip',
];

export interface ValidationIssue {
  field: string;
  message: string;
}

/** ISO 8601 UTC without milliseconds, e.g. 2026-12-03T14:22:00Z (matches the specification example). */
export const isoSeconds = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

export interface SolcertainAttribution {
  /** deal is (or claims to be) Solcertain-sourced */
  isSolcertain: boolean;
  leadId: string | null;
  attributionRecordId: string | null;
  via: 'billable_attribution' | 'lead_provider' | null;
}

/**
 * Determines whether a deal is Solcertain-attributed and which original lead ID to use.
 * 1) the deal's current billable attribution record points at the Solcertain provider, or
 * 2) (purported) the deal's originating lead came from the Solcertain provider.
 * In case (2) or when the reference is missing, lead_id is null and the event is blocked for remediation.
 */
export async function resolveSolcertainAttribution(m: EntityManager, orgId: string, dealId: string, leadProviderId: string | null): Promise<SolcertainAttribution> {
  const [ar] = await m.query(
    `SELECT ar.id, elr.external_id, lp.key, lp.id AS provider_id
       FROM attribution_records ar
       JOIN lead_providers lp ON lp.id = ar.provider_id
       LEFT JOIN external_lead_references elr ON elr.id = ar.external_lead_reference_id
      WHERE ar.organization_id = $1 AND ar.deal_id = $2 AND ar.is_billable = true AND ar.superseded_at IS NULL
      ORDER BY ar.created_at DESC LIMIT 1`,
    [orgId, dealId],
  );
  const isOurs = (key: string, id: string) => key === 'solcertain' || (leadProviderId !== null && id === leadProviderId);
  if (ar) {
    if (!isOurs(ar.key, ar.provider_id)) return { isSolcertain: false, leadId: null, attributionRecordId: null, via: null };
    return { isSolcertain: true, leadId: ar.external_id ?? null, attributionRecordId: ar.id, via: 'billable_attribution' };
  }
  const [lead] = await m.query(
    `SELECT l.id, lp.key, lp.id AS provider_id,
            (SELECT elr.external_id FROM external_lead_references elr
              WHERE elr.lead_id = l.id AND elr.provider_id = l.provider_id ORDER BY elr.created_at LIMIT 1) AS external_id
       FROM deals d JOIN leads l ON l.id = d.lead_id JOIN lead_providers lp ON lp.id = l.provider_id
      WHERE d.organization_id = $1 AND d.id = $2`,
    [orgId, dealId],
  );
  if (lead && isOurs(lead.key, lead.provider_id)) return { isSolcertain: true, leadId: lead.external_id ?? null, attributionRecordId: null, via: 'lead_provider' };
  return { isSolcertain: false, leadId: null, attributionRecordId: null, via: null };
}

export async function buildSolcertainPayload(
  m: EntityManager,
  orgId: string,
  dealId: string,
  stage: SolcertainStage,
  leadId: string | null,
): Promise<{ payload: SolcertainPayload | null; errors: ValidationIssue[] }> {
  const [row] = await m.query(
    `SELECT d.reference, d.first_closed_won_at, c.first_name, c.last_name, p.zip,
            k.system_size_watts, k.contract_value::text AS contract_value, k.signed_at, sp.installed_at, sp.installed_system_watts
       FROM deals d
       JOIN contacts c ON c.id = d.contact_id
       LEFT JOIN properties p ON p.id = d.property_id
       LEFT JOIN LATERAL (
         SELECT system_size_watts, contract_value, signed_at FROM contracts
          WHERE deal_id = d.id AND is_primary = true AND signed_at IS NOT NULL AND status IN ('signed', 'cancelled')
          ORDER BY signed_at DESC LIMIT 1) k ON true
       LEFT JOIN solar_projects sp ON sp.deal_id = d.id
      WHERE d.organization_id = $1 AND d.id = $2`,
    [orgId, dealId],
  );
  const errors: ValidationIssue[] = [];
  if (!row) return { payload: null, errors: [{ field: 'deal_id', message: 'Deal not found' }] };
  if (!leadId?.trim()) errors.push({ field: 'lead_id', message: 'Original Solcertain lead ID is missing. Add the external lead reference to the originating lead.' });
  if (!row.first_closed_won_at) errors.push({ field: 'closed_at', message: 'Deal has no Closed Won timestamp' });
  if (!row.signed_at) errors.push({ field: 'contract', message: 'No signed primary contract' });
  // Solcertain bills on INSTALLED watts: once installed, events carry the as-built size
  const sizeSource = stage !== 'closed_won' && row.installed_at && row.installed_system_watts ? row.installed_system_watts : row.system_size_watts;
  const watts = sizeSource == null ? null : Number(sizeSource);
  if (!watts || !Number.isInteger(watts) || watts <= 0) errors.push({ field: 'system_size_watts', message: 'Contracted DC system size (watts) must be a positive integer' });
  const value = row.contract_value == null ? null : Number(row.contract_value);
  if (!value || !(value > 0)) errors.push({ field: 'contract_value_usd', message: 'Signed contract value must be greater than zero' });
  const first = (row.first_name ?? '').trim();
  const last = (row.last_name ?? '').trim();
  if (!first || !last) errors.push({ field: 'customer_name', message: 'Customer first and last name are required' });
  const zip = zip5(row.zip);
  if (!zip) errors.push({ field: 'customer_zip', message: 'Property ZIP code must be a 5-digit US ZIP' });
  let installedAt: string | null = null;
  if (stage === 'installed') {
    if (!row.installed_at) errors.push({ field: 'installed_at', message: 'Installation has not been confirmed' });
    else installedAt = isoSeconds(new Date(row.installed_at));
  } else if (stage === 'cancelled' && row.installed_at) {
    installedAt = isoSeconds(new Date(row.installed_at));
  }
  if (errors.length) return { payload: null, errors };
  return {
    errors,
    payload: {
      deal_id: row.reference,
      lead_id: leadId!.trim(),
      stage,
      system_size_watts: watts!,
      contract_value_usd: Math.round(value! * 100) / 100,
      closed_at: isoSeconds(new Date(row.first_closed_won_at)),
      installed_at: installedAt,
      customer_name: `${first} ${last}`,
      customer_zip: zip!,
    },
  };
}

export interface CancellationWindow {
  days: number;
  mode: 'elapsed' | 'calendar_days';
  timezone: string;
  /** What the window is measured from. Solcertain (Dec 2026): installation confirmed. */
  anchor?: 'closed_at' | 'installed_at';
}

/**
 * Whether a cancellation must be reported to the partner (clawback / credit window).
 * With anchor = installed_at, a deal cancelled before installation was never billable: it is still reported
 * (so the partner never bills it) but there is nothing to claw back.
 */
export function cancellationEligibility(w: CancellationWindow, closedAt: Date, installedAt: Date | null, cancelledAt: Date) {
  if ((w.anchor ?? 'closed_at') === 'installed_at') {
    if (!installedAt) return { eligible: true, billable: false, anchor: 'installed_at' as const };
    return { eligible: isWithinCancellationWindow(installedAt, cancelledAt, w), billable: true, anchor: 'installed_at' as const };
  }
  return { eligible: isWithinCancellationWindow(closedAt, cancelledAt, w), billable: true, anchor: 'closed_at' as const };
}

/** Cancellation eligibility for clawback. See docs/05-solcertain-integration.md — confirm boundary with Solcertain. */
export function isWithinCancellationWindow(closedAt: Date, cancelledAt: Date, w: CancellationWindow): boolean {
  if (cancelledAt < closedAt) return true;
  if (w.mode === 'elapsed') return cancelledAt.getTime() - closedAt.getTime() <= w.days * 86_400_000;
  const day = (d: Date) => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: w.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    return Date.parse(`${parts}T00:00:00Z`);
  };
  return (day(cancelledAt) - day(closedAt)) / 86_400_000 <= w.days;
}
