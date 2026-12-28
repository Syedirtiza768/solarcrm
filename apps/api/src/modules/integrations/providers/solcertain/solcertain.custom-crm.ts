import type { SolcertainPayload } from './solcertain.payload';

/**
 * Body shape sent on the wire.
 * - revshare: the flat nine-field RevShare specification (default)
 * - vs_custom_crm: Verified Submission's "Custom-CRM postback contract" (received Dec 2026)
 */
export const PAYLOAD_FORMATS = ['revshare', 'vs_custom_crm'] as const;
export type PayloadFormat = (typeof PAYLOAD_FORMATS)[number];

/**
 * Maps a stored event payload onto the custom-CRM contract. The result depends only on its inputs, so a
 * retry sends identical bytes (the partner deduplicates on a hash of the raw body).
 *
 * Billing is per installed watt, but the contract creates the billable row (and freezes the amount) on
 * deal.closed_won. So our closed_won is sent as deal.created (a shell record, no quantity) and our
 * installed as deal.closed_won with the installed watts.
 *
 * Returns null for a cancellation: the contract defines no cancellation event, and the partner accepts
 * and ignores unknown events with a 200, which would look delivered while nothing was credited.
 */
export function toCustomCrmBody(p: SolcertainPayload, eventId: string): Record<string, unknown> | null {
  if (p.stage === 'cancelled') return null;
  const installed = p.stage === 'installed';
  return {
    event_type: installed ? 'deal.closed_won' : 'deal.created',
    event_id: eventId,
    occurred_at: installed ? p.installed_at : p.closed_at,
    deal: {
      partner_deal_id: p.deal_id,
      solcertain_lead_id: p.lead_id,
      deal_name: p.customer_name,
      ...(installed ? { billable_quantity: p.system_size_watts, stage: 'Closed Won', closed_won_at: p.closed_at } : {}),
    },
  };
}
