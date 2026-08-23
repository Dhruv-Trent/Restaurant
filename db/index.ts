import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

export class DatabaseUnavailableError extends Error {
  constructor() {
    super(
      "Cloudflare D1 binding `DB` is unavailable. Configure the logical `DB` binding and apply the database migrations before serving requests.",
    );
    this.name = "DatabaseUnavailableError";
  }
}

export function getDbBinding() {
  if (!env.DB) {
    throw new DatabaseUnavailableError();
  }

  return env.DB;
}

export function getDb() {
  return drizzle(getDbBinding(), { schema });
}

let localSchemaInitialization: Promise<void> | null = null;

const LOCAL_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS audit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    restaurant_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_email TEXT NOT NULL,
    event_type TEXT NOT NULL,
    client_event_id TEXT,
    action TEXT,
    detail TEXT,
    schema_version INTEGER NOT NULL CHECK(schema_version > 0),
    revision INTEGER NOT NULL CHECK(revision > 0),
    state_bytes INTEGER NOT NULL CHECK(state_bytes >= 0),
    occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE INDEX IF NOT EXISTS audit_events_scope_time_idx ON audit_events (restaurant_id, occurred_at)`,
  `CREATE INDEX IF NOT EXISTS audit_events_user_time_idx ON audit_events (user_id, occurred_at)`,
  `CREATE INDEX IF NOT EXISTS audit_events_type_time_idx ON audit_events (event_type, occurred_at)`,
  `CREATE TABLE IF NOT EXISTS order_archives (
    restaurant_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    order_number TEXT NOT NULL,
    closed_at TEXT,
    order_json TEXT NOT NULL CHECK(json_valid(order_json)),
    tickets_json TEXT NOT NULL CHECK(json_valid(tickets_json)),
    archived_by_user_id TEXT NOT NULL,
    archived_by_email TEXT NOT NULL,
    archived_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (restaurant_id, order_id)
  )`,
  `CREATE INDEX IF NOT EXISTS order_archives_scope_closed_idx ON order_archives (restaurant_id, closed_at)`,
  `CREATE TABLE IF NOT EXISTS stock_transaction_archives (
    restaurant_id TEXT NOT NULL,
    transaction_id TEXT NOT NULL,
    inventory_id TEXT NOT NULL,
    transaction_json TEXT NOT NULL CHECK(json_valid(transaction_json)),
    archived_by_user_id TEXT NOT NULL,
    archived_by_email TEXT NOT NULL,
    archived_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (restaurant_id, transaction_id)
  )`,
  `CREATE INDEX IF NOT EXISTS stock_transaction_archives_scope_time_idx ON stock_transaction_archives (restaurant_id, archived_at)`,
  `CREATE TABLE IF NOT EXISTS restaurant_states (
    restaurant_id TEXT PRIMARY KEY NOT NULL,
    owner_user_id TEXT,
    owner_email TEXT,
    last_actor_user_id TEXT NOT NULL,
    last_actor_email TEXT NOT NULL,
    schema_version INTEGER NOT NULL CHECK(schema_version > 0),
    state_json TEXT NOT NULL CHECK(json_valid(state_json)),
    state_bytes INTEGER NOT NULL CHECK(state_bytes >= 0),
    revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE INDEX IF NOT EXISTS restaurant_states_actor_updated_idx ON restaurant_states (last_actor_user_id, updated_at)`,
  `CREATE INDEX IF NOT EXISTS restaurant_states_updated_idx ON restaurant_states (updated_at)`,
  `CREATE TRIGGER IF NOT EXISTS restaurant_states_audit_insert
    AFTER INSERT ON restaurant_states FOR EACH ROW BEGIN
      INSERT INTO audit_events (restaurant_id, user_id, user_email, event_type, schema_version, revision, state_bytes)
      VALUES (NEW.restaurant_id, NEW.last_actor_user_id, NEW.last_actor_email, 'state_initialized', NEW.schema_version, NEW.revision, NEW.state_bytes);
    END`,
  `CREATE TRIGGER IF NOT EXISTS restaurant_states_audit_update
    AFTER UPDATE OF schema_version, state_json, state_bytes ON restaurant_states FOR EACH ROW BEGIN
      INSERT INTO audit_events (restaurant_id, user_id, user_email, event_type, schema_version, revision, state_bytes)
      VALUES (NEW.restaurant_id, NEW.last_actor_user_id, NEW.last_actor_email, 'state_updated', NEW.schema_version, NEW.revision, NEW.state_bytes);
    END`,
  `CREATE TRIGGER IF NOT EXISTS restaurant_states_audit_owner_claim
    AFTER UPDATE OF owner_user_id, owner_email ON restaurant_states FOR EACH ROW
    WHEN OLD.owner_user_id IS NULL AND NEW.owner_user_id IS NOT NULL BEGIN
      INSERT INTO audit_events (restaurant_id, user_id, user_email, event_type, schema_version, revision, state_bytes)
      VALUES (NEW.restaurant_id, NEW.last_actor_user_id, NEW.last_actor_email, 'ownership_claimed', NEW.schema_version, NEW.revision, NEW.state_bytes);
    END`,
  `CREATE TRIGGER IF NOT EXISTS audit_events_prevent_update
    BEFORE UPDATE ON audit_events FOR EACH ROW BEGIN
      SELECT RAISE(ABORT, 'audit_events are immutable');
    END`,
  `CREATE TRIGGER IF NOT EXISTS audit_events_prevent_delete
    BEFORE DELETE ON audit_events FOR EACH ROW BEGIN
      SELECT RAISE(ABORT, 'audit_events are immutable');
    END`,
  `CREATE TRIGGER IF NOT EXISTS order_archives_prevent_update
    BEFORE UPDATE ON order_archives FOR EACH ROW BEGIN
      SELECT RAISE(ABORT, 'order archives are immutable');
    END`,
  `CREATE TRIGGER IF NOT EXISTS order_archives_prevent_delete
    BEFORE DELETE ON order_archives FOR EACH ROW BEGIN
      SELECT RAISE(ABORT, 'order archives are immutable');
    END`,
  `CREATE TRIGGER IF NOT EXISTS stock_transaction_archives_prevent_update
    BEFORE UPDATE ON stock_transaction_archives FOR EACH ROW BEGIN
      SELECT RAISE(ABORT, 'stock transaction archives are immutable');
    END`,
  `CREATE TRIGGER IF NOT EXISTS stock_transaction_archives_prevent_delete
    BEFORE DELETE ON stock_transaction_archives FOR EACH ROW BEGIN
      SELECT RAISE(ABORT, 'stock transaction archives are immutable');
    END`,
] as const;

const LOCAL_OPERATIONAL_AUDIT_TRIGGER = `CREATE TRIGGER IF NOT EXISTS restaurant_states_operational_audit_update
  AFTER UPDATE OF state_json ON restaurant_states FOR EACH ROW BEGIN
    INSERT INTO audit_events (
      restaurant_id, user_id, user_email, event_type, client_event_id,
      action, detail, schema_version, revision, state_bytes
    )
    SELECT
      NEW.restaurant_id, NEW.last_actor_user_id, NEW.last_actor_email, 'operation',
      json_extract(new_event.value, '$.id'), json_extract(new_event.value, '$.action'),
      json_extract(new_event.value, '$.detail'), NEW.schema_version, NEW.revision,
      NEW.state_bytes
    FROM json_each(json_extract(NEW.state_json, '$.audit')) AS new_event
    WHERE NOT EXISTS (
      SELECT 1 FROM json_each(json_extract(OLD.state_json, '$.audit')) AS old_event
      WHERE json_extract(old_event.value, '$.id') = json_extract(new_event.value, '$.id')
    );
  END`;

export function ensureLocalDatabaseSchema() {
  if (!localSchemaInitialization) {
    const binding = getDbBinding();
    localSchemaInitialization = (async () => {
      await binding.batch(LOCAL_SCHEMA_STATEMENTS.map((statement) => binding.prepare(statement)));
      const columns = await binding.prepare("PRAGMA table_info(audit_events)").all<{ name: string }>();
      const names = new Set(columns.results.map((column) => column.name));
      const missing = [
        ["client_event_id", "TEXT"],
        ["action", "TEXT"],
        ["detail", "TEXT"],
      ].filter(([name]) => !names.has(name));
      if (missing.length > 0) {
        await binding.batch(missing.map(([name, type]) => binding.prepare(`ALTER TABLE audit_events ADD COLUMN ${name} ${type}`)));
      }
      await binding.prepare("CREATE INDEX IF NOT EXISTS audit_events_client_event_idx ON audit_events (restaurant_id, client_event_id)").run();
      await binding.prepare(LOCAL_OPERATIONAL_AUDIT_TRIGGER).run();
    })()
      .catch((error) => {
        localSchemaInitialization = null;
        throw error;
      });
  }
  return localSchemaInitialization;
}
