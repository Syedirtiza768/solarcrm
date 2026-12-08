import { cancellationEligibility } from '@/modules/integrations/providers/solcertain/solcertain.payload';
import { computeLiability } from './revenue-calc';

// Solcertain terms confirmed Dec 2026: rate × installed watts, $0.10/W floor, eligible 2,000–30,000 W
const solcertain = (rate: string | null) => ({
  pricing_model: 'per_installed_watt', rate, flat_fee: null, min_rate: '0.10', eligible_min_watts: 2000, eligible_max_watts: 30000,
});

describe('computeLiability — per installed watt', () => {
  it('is not billable until installation is confirmed', () => {
    expect(computeLiability(solcertain('0.12'), { contractWatts: 8000, contractValue: '28500.00', installedWatts: null })).toEqual({ amount: null, status: 'awaiting_installation', rateApplied: null });
  });
  it("matches Solcertain's example: 8,000 W × $0.10 = $800", () => {
    expect(computeLiability(solcertain('0.10'), { contractWatts: 8000, contractValue: null, installedWatts: 8000 }).amount).toBe('800.00');
  });
  it('uses installed (not contracted) watts and ignores contract value', () => {
    const l = computeLiability(solcertain('0.12'), { contractWatts: 9000, contractValue: '99999.00', installedWatts: 8400 });
    expect(l).toEqual({ amount: '1008.00', status: 'calculated', rateApplied: '0.120000' });
  });
  it('applies the $0.10 floor when the delivery rate is lower', () => {
    expect(computeLiability(solcertain('0.07'), { contractWatts: 8000, contractValue: null, installedWatts: 8000 }).amount).toBe('800.00');
  });
  it('reports the floor as a minimum when the delivery rate is not yet known', () => {
    expect(computeLiability(solcertain(null), { contractWatts: 8000, contractValue: null, installedWatts: 8000 })).toEqual({ amount: '800.00', status: 'floor_only', rateApplied: '0.100000' });
  });
  it('is not billable outside the eligible 2,000–30,000 W range (inclusive bounds billable)', () => {
    const at = (w: number) => computeLiability(solcertain('0.10'), { contractWatts: w, contractValue: null, installedWatts: w });
    expect(at(1999).status).toBe('out_of_range');
    expect(at(1999).amount).toBe('0.00');
    expect(at(2000).amount).toBe('200.00');
    expect(at(30000).amount).toBe('3000.00');
    expect(at(30001).status).toBe('out_of_range');
  });
  it('never assumes pricing that is not configured', () => {
    expect(computeLiability(undefined, { contractWatts: 8000, contractValue: '1', installedWatts: 8000 }).status).toBe('pricing_unconfigured');
    expect(computeLiability({ ...solcertain(null), min_rate: null }, { contractWatts: 8000, contractValue: null, installedWatts: 8000 }).status).toBe('pricing_unconfigured');
  });
});

describe('cancellationEligibility — window measured from installation (90 calendar days)', () => {
  const w = { days: 90, mode: 'calendar_days' as const, anchor: 'installed_at' as const, timezone: 'America/New_York' };
  const closed = new Date('2026-01-05T15:00:00Z');
  const installed = new Date('2026-03-02T15:00:00Z'); // Mar 2 ET
  it('reports a cancellation before installation (never billable, nothing to claw back)', () => {
    expect(cancellationEligibility(w, closed, null, new Date('2026-02-01T15:00:00Z'))).toEqual({ eligible: true, billable: false, anchor: 'installed_at' });
  });
  it('day 90 after installation is inside the window; day 91 is final', () => {
    expect(cancellationEligibility(w, closed, installed, new Date('2026-05-31T23:00:00Z')).eligible).toBe(true); // May 31 ET = day 90
    expect(cancellationEligibility(w, closed, installed, new Date('2026-06-01T16:00:00Z')).eligible).toBe(false); // Jun 1 ET = day 91
  });
  it('the original spec behaviour (from Closed Won) is unchanged when anchor is closed_at', () => {
    const fromClose = { ...w, anchor: 'closed_at' as const };
    expect(cancellationEligibility(fromClose, closed, installed, new Date('2026-05-31T23:00:00Z')).eligible).toBe(false);
  });
});
