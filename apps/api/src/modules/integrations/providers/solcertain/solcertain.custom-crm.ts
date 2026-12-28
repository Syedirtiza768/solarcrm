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
 * Returns null for a cancellation: the contract defines no cancellation event, and the partner accepts
 * and ignores unknown events with a 200, which would look delivered while nothing was credited.
 */
export function toCustomCrmBody(p: SolcertainPayload, eventId: string): Record<string, unknown> | null {
  if (p.stage === 'cancelled') return null;
  const closedWon = p.stage === 'closed_won';
  return {
    event_type: closedWon ? 'deal.closed_won' : 'deal.installation_confirmed',
    event_id: eventId,
    occurred_at: closedWon ? p.closed_at : p.installed_at,
    deal: {
      partner_deal_id: p.deal_id,
      solcertain_lead_id: p.lead_id,
      // watts: contracted on closed_won, as-built once installed (see buildSolcertainPayload)
      billable_quantity: p.system_size_watts,
      deal_name: p.customer_name,
      closed_won_at: p.closed_at,
      // only on closed_won: any other label would land in the partner's unmapped-stage queue
      ...(closedWon ? { stage: 'Closed Won' } : {}),
    },
  };
}
