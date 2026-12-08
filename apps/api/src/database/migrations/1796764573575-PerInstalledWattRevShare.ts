import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Solcertain confirmed (Dec 2026): RevShare = rate ($/W, floor $0.10) × INSTALLED DC watts, billable at
 * Installation Confirmed, eligible 2,000–30,000 W, 90 calendar days measured from installation.
 * Adds as-built watts on projects, per-installed-watt terms on agreements, and billing detail on records.
 * (Hand-written: only adds columns; the IntegrityGuards constraints/indexes are intentionally untouched.)
 */
export class PerInstalledWattRevShare1796764573575 implements MigrationInterface {
  name = 'PerInstalledWattRevShare1796764573575';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "solar_projects" ADD "installed_system_watts" integer`);
    await q.query(`ALTER TABLE "solar_projects" ADD CONSTRAINT "chk_installed_watts_positive" CHECK (installed_system_watts IS NULL OR installed_system_watts > 0)`);
    await q.query(`ALTER TABLE "partner_agreements" ADD "min_rate" numeric(14,6)`);
    await q.query(`ALTER TABLE "partner_agreements" ADD "eligible_min_watts" integer`);
    await q.query(`ALTER TABLE "partner_agreements" ADD "eligible_max_watts" integer`);
    await q.query(`ALTER TABLE "revenue_share_records" ADD "installed_watts" integer`);
    await q.query(`ALTER TABLE "revenue_share_records" ADD "billable_at" TIMESTAMP WITH TIME ZONE`);
    await q.query(`ALTER TABLE "revenue_share_records" ADD "rate_applied" numeric(14,6)`);
    // Existing installed projects: as-built watts default to the signed contract size
    await q.query(`
      UPDATE solar_projects sp SET installed_system_watts = k.system_size_watts
        FROM (SELECT DISTINCT ON (deal_id) deal_id, system_size_watts FROM contracts
               WHERE is_primary AND signed_at IS NOT NULL ORDER BY deal_id, signed_at DESC) k
       WHERE k.deal_id = sp.deal_id AND sp.installed_at IS NOT NULL AND sp.installed_system_watts IS NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "revenue_share_records" DROP COLUMN "rate_applied"`);
    await q.query(`ALTER TABLE "revenue_share_records" DROP COLUMN "billable_at"`);
    await q.query(`ALTER TABLE "revenue_share_records" DROP COLUMN "installed_watts"`);
    await q.query(`ALTER TABLE "partner_agreements" DROP COLUMN "eligible_max_watts"`);
    await q.query(`ALTER TABLE "partner_agreements" DROP COLUMN "eligible_min_watts"`);
    await q.query(`ALTER TABLE "partner_agreements" DROP COLUMN "min_rate"`);
    await q.query(`ALTER TABLE "solar_projects" DROP CONSTRAINT "chk_installed_watts_positive"`);
    await q.query(`ALTER TABLE "solar_projects" DROP COLUMN "installed_system_watts"`);
  }
}
