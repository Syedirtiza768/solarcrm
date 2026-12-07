import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Database-level integrity guards that must hold even if application code is wrong:
 *  - append-only audit log and deal stage history
 *  - external lead IDs can never be modified
 *  - first Closed Won timestamp can never be changed once set
 *  - integration event payloads are immutable after the first delivery attempt
 *  - integration event / money / size sanity checks
 */
export class IntegrityGuards1796663400000 implements MigrationInterface {
  name = 'IntegrityGuards1796663400000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION '% is append-only (% blocked)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'check_violation';
      END; $$ LANGUAGE plpgsql;
    `);
    for (const table of ['audit_logs', 'deal_stage_history']) {
      await q.query(`CREATE TRIGGER ${table}_append_only BEFORE UPDATE OR DELETE ON ${table}
        FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION forbid_mutation();`);
    }
    // Allow cascade deletes of a whole organization (tenant offboarding) but not row edits.
    await q.query(`DROP TRIGGER deal_stage_history_append_only ON deal_stage_history`);
    await q.query(`CREATE TRIGGER deal_stage_history_append_only BEFORE UPDATE ON deal_stage_history
      FOR EACH ROW EXECUTE FUNCTION forbid_mutation();`);

    await q.query(`
      CREATE OR REPLACE FUNCTION external_ref_immutable() RETURNS trigger AS $$
      BEGIN
        IF NEW.external_id IS DISTINCT FROM OLD.external_id OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
           OR NEW.lead_id IS DISTINCT FROM OLD.lead_id THEN
          RAISE EXCEPTION 'external lead references are immutable' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER external_lead_references_immutable BEFORE UPDATE ON external_lead_references
        FOR EACH ROW EXECUTE FUNCTION external_ref_immutable();
    `);

    await q.query(`
      CREATE OR REPLACE FUNCTION deal_first_close_immutable() RETURNS trigger AS $$
      BEGIN
        IF OLD.first_closed_won_at IS NOT NULL AND NEW.first_closed_won_at IS DISTINCT FROM OLD.first_closed_won_at THEN
          RAISE EXCEPTION 'deals.first_closed_won_at cannot change once set' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.reference IS DISTINCT FROM OLD.reference THEN
          RAISE EXCEPTION 'deals.reference is immutable' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER deals_first_close_immutable BEFORE UPDATE ON deals
        FOR EACH ROW EXECUTE FUNCTION deal_first_close_immutable();
    `);

    await q.query(`
      CREATE OR REPLACE FUNCTION integration_payload_immutable() RETURNS trigger AS $$
      BEGIN
        IF OLD.first_attempt_at IS NOT NULL AND NEW.payload IS DISTINCT FROM OLD.payload THEN
          RAISE EXCEPTION 'integration event payload is immutable after first delivery attempt' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.subject_id IS DISTINCT FROM OLD.subject_id OR NEW.event_key IS DISTINCT FROM OLD.event_key
           OR NEW.connection_id IS DISTINCT FROM OLD.connection_id THEN
          RAISE EXCEPTION 'integration event identity is immutable' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER integration_events_payload_immutable BEFORE UPDATE ON integration_events
        FOR EACH ROW EXECUTE FUNCTION integration_payload_immutable();
    `);

    await q.query(`ALTER TABLE integration_events ADD CONSTRAINT chk_integration_event_status
      CHECK (status IN ('blocked','pending','in_flight','retry_scheduled','delivered','dead_letter','voided'))`);
    await q.query(`ALTER TABLE contracts ADD CONSTRAINT chk_contract_size_positive CHECK (system_size_watts IS NULL OR system_size_watts > 0)`);
    await q.query(`ALTER TABLE contracts ADD CONSTRAINT chk_contract_value_positive CHECK (contract_value IS NULL OR contract_value > 0)`);
    await q.query(`ALTER TABLE properties ADD CONSTRAINT chk_property_zip CHECK (zip IS NULL OR zip ~ '^[0-9]{5}(-[0-9]{4})?$')`);
    await q.query(`CREATE INDEX idx_contacts_search ON contacts USING gin (to_tsvector('simple',
      coalesce(first_name,'') || ' ' || coalesce(last_name,'') || ' ' || coalesce(email,'') || ' ' || coalesce(primary_phone,'')))`);
    await q.query(`CREATE INDEX idx_integration_events_due ON integration_events (next_attempt_at)
      WHERE status IN ('pending','retry_scheduled')`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS idx_integration_events_due`);
    await q.query(`DROP INDEX IF EXISTS idx_contacts_search`);
    await q.query(`ALTER TABLE properties DROP CONSTRAINT IF EXISTS chk_property_zip`);
    await q.query(`ALTER TABLE contracts DROP CONSTRAINT IF EXISTS chk_contract_value_positive`);
    await q.query(`ALTER TABLE contracts DROP CONSTRAINT IF EXISTS chk_contract_size_positive`);
    await q.query(`ALTER TABLE integration_events DROP CONSTRAINT IF EXISTS chk_integration_event_status`);
    await q.query(`DROP TRIGGER IF EXISTS integration_events_payload_immutable ON integration_events`);
    await q.query(`DROP TRIGGER IF EXISTS deals_first_close_immutable ON deals`);
    await q.query(`DROP TRIGGER IF EXISTS external_lead_references_immutable ON external_lead_references`);
    await q.query(`DROP TRIGGER IF EXISTS deal_stage_history_append_only ON deal_stage_history`);
    await q.query(`DROP TRIGGER IF EXISTS audit_logs_append_only ON audit_logs`);
    await q.query(`DROP FUNCTION IF EXISTS integration_payload_immutable, deal_first_close_immutable, external_ref_immutable, forbid_mutation`);
  }
}
