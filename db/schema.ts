import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const restaurantStates = sqliteTable(
  "restaurant_states",
  {
    restaurantId: text("restaurant_id").primaryKey(),
    ownerUserId: text("owner_user_id"),
    ownerEmail: text("owner_email"),
    lastActorUserId: text("last_actor_user_id").notNull(),
    lastActorEmail: text("last_actor_email").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    stateJson: text("state_json").notNull(),
    stateBytes: integer("state_bytes").notNull(),
    revision: integer("revision").notNull().default(1),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (table) => [
    index("restaurant_states_actor_updated_idx").on(
      table.lastActorUserId,
      table.updatedAt,
    ),
    index("restaurant_states_updated_idx").on(table.updatedAt),
    check("restaurant_states_version_positive", sql`${table.schemaVersion} > 0`),
    check("restaurant_states_revision_positive", sql`${table.revision} > 0`),
    check("restaurant_states_size_nonnegative", sql`${table.stateBytes} >= 0`),
    check("restaurant_states_json_valid", sql`json_valid(${table.stateJson})`),
  ],
);

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    restaurantId: text("restaurant_id").notNull(),
    userId: text("user_id").notNull(),
    userEmail: text("user_email").notNull(),
    eventType: text("event_type").notNull(),
    clientEventId: text("client_event_id"),
    action: text("action"),
    detail: text("detail"),
    schemaVersion: integer("schema_version").notNull(),
    revision: integer("revision").notNull(),
    stateBytes: integer("state_bytes").notNull(),
    occurredAt: text("occurred_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (table) => [
    index("audit_events_scope_time_idx").on(
      table.restaurantId,
      table.occurredAt,
    ),
    index("audit_events_user_time_idx").on(table.userId, table.occurredAt),
    index("audit_events_type_time_idx").on(table.eventType, table.occurredAt),
    index("audit_events_client_event_idx").on(table.restaurantId, table.clientEventId),
    check("audit_events_version_positive", sql`${table.schemaVersion} > 0`),
    check("audit_events_revision_positive", sql`${table.revision} > 0`),
    check("audit_events_size_nonnegative", sql`${table.stateBytes} >= 0`),
  ],
);

export const orderArchives = sqliteTable(
  "order_archives",
  {
    restaurantId: text("restaurant_id").notNull(),
    orderId: text("order_id").notNull(),
    orderNumber: text("order_number").notNull(),
    closedAt: text("closed_at"),
    orderJson: text("order_json").notNull(),
    ticketsJson: text("tickets_json").notNull(),
    archivedByUserId: text("archived_by_user_id").notNull(),
    archivedByEmail: text("archived_by_email").notNull(),
    archivedAt: text("archived_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (table) => [
    primaryKey({ columns: [table.restaurantId, table.orderId] }),
    index("order_archives_scope_closed_idx").on(table.restaurantId, table.closedAt),
    check("order_archives_order_json_valid", sql`json_valid(${table.orderJson})`),
    check("order_archives_tickets_json_valid", sql`json_valid(${table.ticketsJson})`),
  ],
);

export const stockTransactionArchives = sqliteTable(
  "stock_transaction_archives",
  {
    restaurantId: text("restaurant_id").notNull(),
    transactionId: text("transaction_id").notNull(),
    inventoryId: text("inventory_id").notNull(),
    transactionJson: text("transaction_json").notNull(),
    archivedByUserId: text("archived_by_user_id").notNull(),
    archivedByEmail: text("archived_by_email").notNull(),
    archivedAt: text("archived_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (table) => [
    primaryKey({ columns: [table.restaurantId, table.transactionId] }),
    index("stock_transaction_archives_scope_time_idx").on(table.restaurantId, table.archivedAt),
    check("stock_transaction_archives_json_valid", sql`json_valid(${table.transactionJson})`),
  ],
);
