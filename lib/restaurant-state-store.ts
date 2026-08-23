import { seedState } from "../app/seed";
import type { Employee, RestaurantState } from "../app/types";
import { ensureLocalDatabaseSchema, getDbBinding } from "../db";
import {
  FORWARDED_AUTH_MODE,
  LOCAL_AUTH_MODE,
  jsonByteLength,
  newKitchenTicketNumberingError,
  orderItemMatchesAvailableMenu,
  validateRestaurantState,
  type StateAuthUser,
} from "./state-validation.mjs";

const RESTAURANT_ID = "restaurant:primary";
const RECENT_AUDIT_WINDOW = 500;
const RECENT_CLOSED_ORDER_WINDOW = 300;
const RECENT_STOCK_TRANSACTION_WINDOW = 1_000;
const MAX_NEW_AUDIT_ENTRIES_PER_SAVE = 10;

const SELECT_STATE_SQL = `
  SELECT
    owner_user_id AS ownerUserId,
    owner_email AS ownerEmail,
    state_json AS stateJson,
    schema_version AS schemaVersion,
    revision,
    updated_at AS updatedAt
  FROM restaurant_states
  WHERE restaurant_id = ?
  LIMIT 1
`;

const INSERT_INITIAL_STATE_SQL = `
  INSERT INTO restaurant_states (
    restaurant_id,
    owner_user_id,
    owner_email,
    last_actor_user_id,
    last_actor_email,
    schema_version,
    state_json,
    state_bytes,
    revision
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  ON CONFLICT (restaurant_id) DO NOTHING
  RETURNING
    owner_user_id AS ownerUserId,
    owner_email AS ownerEmail,
    state_json AS stateJson,
    schema_version AS schemaVersion,
    revision,
    updated_at AS updatedAt
`;

const CLAIM_OWNERSHIP_SQL = `
  UPDATE restaurant_states
  SET
    owner_user_id = ?,
    owner_email = ?,
    last_actor_user_id = ?,
    last_actor_email = ?
  WHERE restaurant_id = ? AND owner_user_id IS NULL
  RETURNING
    owner_user_id AS ownerUserId,
    owner_email AS ownerEmail,
    state_json AS stateJson,
    schema_version AS schemaVersion,
    revision,
    updated_at AS updatedAt
`;

const UPDATE_STATE_SQL = `
  UPDATE restaurant_states
  SET
    last_actor_user_id = ?,
    last_actor_email = ?,
    schema_version = ?,
    state_json = ?,
    state_bytes = ?,
    revision = revision + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE restaurant_id = ? AND revision = ?
  RETURNING revision, updated_at AS updatedAt
`;

const ARCHIVE_ORDERS_SQL = `
  INSERT OR IGNORE INTO order_archives (
    restaurant_id,
    order_id,
    order_number,
    closed_at,
    order_json,
    tickets_json,
    archived_by_user_id,
    archived_by_email
  )
  SELECT
    ?,
    json_extract(archive.value, '$.order.id'),
    json_extract(archive.value, '$.order.number'),
    json_extract(archive.value, '$.order.closedAt'),
    json(json_extract(archive.value, '$.order')),
    json(json_extract(archive.value, '$.tickets')),
    ?,
    ?
  FROM json_each(?) AS archive
`;

const ARCHIVE_STOCK_TRANSACTIONS_SQL = `
  INSERT OR IGNORE INTO stock_transaction_archives (
    restaurant_id,
    transaction_id,
    inventory_id,
    transaction_json,
    archived_by_user_id,
    archived_by_email
  )
  SELECT
    ?,
    json_extract(archive.value, '$.id'),
    json_extract(archive.value, '$.inventoryId'),
    json(archive.value),
    ?,
    ?
  FROM json_each(?) AS archive
`;

const ARCHIVE_AUDIT_EVENTS_SQL = `
  INSERT INTO audit_events (
    restaurant_id,
    user_id,
    user_email,
    event_type,
    client_event_id,
    action,
    detail,
    schema_version,
    revision,
    state_bytes,
    occurred_at
  )
  SELECT
    ?,
    ?,
    ?,
    'operation_archived',
    json_extract(event.value, '$.id'),
    json_extract(event.value, '$.action'),
    json_extract(event.value, '$.actor') || ' · ' || json_extract(event.value, '$.detail'),
    ?,
    ?,
    ?,
    json_extract(event.value, '$.at')
  FROM json_each(?) AS event
  WHERE NOT EXISTS (
    SELECT 1
    FROM audit_events AS existing
    WHERE existing.restaurant_id = ?
      AND existing.client_event_id = json_extract(event.value, '$.id')
  )
`;

type StateRow = {
  ownerUserId: string | null;
  ownerEmail: string | null;
  stateJson: string;
  schemaVersion: number;
  revision: number;
  updatedAt: string;
};

export type StoredRestaurantState = {
  state: RestaurantState;
  revision: number;
  updatedAt: string;
  ownerUserId: string | null;
  ownerEmail: string | null;
};

export class StateConflictError extends Error {
  readonly currentRevision: number;

  constructor(currentRevision: number) {
    super("The restaurant state changed in another session.");
    this.name = "StateConflictError";
    this.currentRevision = currentRevision;
  }
}

export class InvalidStoredStateError extends Error {
  constructor() {
    super("The persisted restaurant state is invalid.");
    this.name = "InvalidStoredStateError";
  }
}

export class UnauthorizedActorError extends Error {
  constructor() {
    super("This authenticated user is not an active Restaurant employee.");
    this.name = "UnauthorizedActorError";
  }
}

export class ForbiddenStateChangeError extends Error {
  readonly sections: string[];

  constructor(message: string, sections: string[] = []) {
    super(message);
    this.name = "ForbiddenStateChangeError";
    this.sections = sections;
  }
}

export type ResolvedRestaurantActor = {
  userId: string;
  email: string;
  authMode: StateAuthUser["authMode"];
  displayName: string;
  employeeId: string | null;
  role: Employee["role"] | "Local development";
  permissions: string[];
  isOwner: boolean;
  isRecognizedEmployee: boolean;
};

function ownerEmployee(user: StateAuthUser): Employee {
  const emailName = user.email.split("@", 1)[0]?.replace(/[._-]+/gu, " ").trim();
  return {
    id: "owner-primary",
    name: emailName || "Restaurant Owner",
    employeeId: "OWNER-001",
    phone: "",
    email: user.email,
    role: "Owner",
    active: true,
    onShift: false,
    ordersHandled: 0,
    salesHandled: 0,
    permissions: ["all"],
  };
}

function initialStateFor(user: StateAuthUser): RestaurantState {
  const initial = JSON.parse(JSON.stringify(seedState)) as RestaurantState;
  if (user.authMode !== FORWARDED_AUTH_MODE) return initial;

  const matchingEmployee = initial.employees.find(
    (employee) => employee.email.toLowerCase() === user.email.toLowerCase(),
  );
  if (matchingEmployee) {
    matchingEmployee.role = "Owner";
    matchingEmployee.active = true;
    matchingEmployee.permissions = ["all"];
  } else {
    initial.employees.unshift(ownerEmployee(user));
  }

  return initial;
}

function decodeStateRow(row: StateRow): StoredRestaurantState {
  let value: unknown;
  try {
    value = JSON.parse(row.stateJson);
  } catch {
    throw new InvalidStoredStateError();
  }

  const validation = validateRestaurantState(value, seedState.version);
  if (!validation.ok || row.schemaVersion !== seedState.version) {
    throw new InvalidStoredStateError();
  }

  return {
    state: validation.value,
    revision: row.revision,
    updatedAt: row.updatedAt,
    ownerUserId: row.ownerUserId,
    ownerEmail: row.ownerEmail,
  };
}

export function resolveRestaurantActor(
  stored: StoredRestaurantState,
  user: StateAuthUser,
): ResolvedRestaurantActor {
  if (user.authMode === LOCAL_AUTH_MODE) {
    return {
      userId: user.userId,
      email: user.email,
      authMode: user.authMode,
      displayName: "Local operator",
      employeeId: null,
      role: "Local development",
      permissions: ["all"],
      isOwner: true,
      isRecognizedEmployee: true,
    };
  }

  const isOwner = stored.ownerUserId === user.userId;
  const employee = stored.state.employees.find(
    (candidate) => candidate.active && candidate.email.toLowerCase() === user.email.toLowerCase(),
  );
  if (!isOwner && !employee) throw new UnauthorizedActorError();

  const ownerName = user.email.split("@", 1)[0]?.replace(/[._-]+/gu, " ").trim() || "Restaurant Owner";
  return {
    userId: user.userId,
    email: user.email,
    authMode: user.authMode,
    displayName: employee?.name ?? ownerName,
    employeeId: employee?.employeeId ?? null,
    role: isOwner ? "Owner" : (employee?.role ?? "Owner"),
    permissions: isOwner ? ["all"] : (employee?.permissions ?? []),
    isOwner,
    isRecognizedEmployee: Boolean(employee) || isOwner,
  };
}

const ROLE_SECTIONS: Record<Exclude<ResolvedRestaurantActor["role"], "Local development">, readonly (keyof RestaurantState)[]> = {
  Owner: ["version", "settings", "categories", "menu", "tables", "orders", "tickets", "inventory", "stockTransactions", "employees", "customers", "suppliers", "reservations", "audit", "notifications"],
  Manager: ["version", "settings", "categories", "menu", "tables", "orders", "tickets", "inventory", "stockTransactions", "employees", "customers", "suppliers", "reservations", "audit", "notifications"],
  Supervisor: ["version", "settings", "categories", "menu", "tables", "orders", "tickets", "inventory", "stockTransactions", "employees", "customers", "suppliers", "reservations", "audit", "notifications"],
  Cashier: ["version", "tables", "orders", "tickets", "customers", "audit", "notifications"],
  Waiter: ["version", "tables", "orders", "tickets", "customers", "audit", "notifications"],
  "Kitchen Manager": ["version", "menu", "tables", "orders", "tickets", "inventory", "stockTransactions", "audit", "notifications"],
  Cook: ["version", "tables", "orders", "tickets", "audit", "notifications"],
  Bartender: ["version", "tables", "orders", "tickets", "audit", "notifications"],
};

function changedSections(current: RestaurantState, incoming: RestaurantState): (keyof RestaurantState)[] {
  return ([...new Set([...Object.keys(current), ...Object.keys(incoming)])] as (keyof RestaurantState)[]).filter(
    (section) => JSON.stringify(current[section]) !== JSON.stringify(incoming[section]),
  );
}

function hasFullManagementAccess(actor: ResolvedRestaurantActor) {
  return actor.role === "Local development" || actor.isOwner || ["Owner", "Manager", "Supervisor"].includes(actor.role);
}

function isKitchenActor(actor: ResolvedRestaurantActor) {
  return ["Kitchen Manager", "Cook", "Bartender"].includes(actor.role);
}

export function projectRestaurantStateForActor(
  state: RestaurantState,
  actor: ResolvedRestaurantActor,
): RestaurantState {
  if (hasFullManagementAccess(actor)) return state;
  const operationalOrders = state.orders.map((order) => ({
    ...order,
    customerId: undefined,
    customerName: undefined,
    customerPhone: undefined,
    address: undefined,
  }));
  return {
    ...state,
    orders: operationalOrders,
    inventory: [],
    stockTransactions: [],
    employees: [],
    customers: [],
    suppliers: [],
    reservations: [],
    audit: [],
  };
}

export function expandRestaurantStateSubmission(
  current: RestaurantState,
  actor: ResolvedRestaurantActor,
  submitted: unknown,
): unknown {
  if (!submitted || typeof submitted !== "object" || Array.isArray(submitted)) return submitted;
  const candidate = submitted as Partial<RestaurantState>;
  if (hasFullManagementAccess(actor)) {
    return { ...candidate, version: current.version + 1 };
  }
  const incomingAudit = candidate.audit;
  let mergedAudit: RestaurantState["audit"] | unknown = incomingAudit;
  if (Array.isArray(incomingAudit)) {
    const genuinelyNew = incomingAudit.filter((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry) || typeof (entry as { id?: unknown }).id !== "string") return true;
      const prior = current.audit.find((candidateEntry) => candidateEntry.id === (entry as { id: string }).id);
      if (!prior) return true;
      if (JSON.stringify(prior) !== JSON.stringify(entry)) {
        throw new ForbiddenStateChangeError("An existing audit identity cannot be reused with different details.", ["audit"]);
      }
      return false;
    });
    mergedAudit = [...genuinelyNew, ...current.audit];
  }
  const restoredOrders = Array.isArray(candidate.orders)
    ? candidate.orders.map((order) => {
        const prior = current.orders.find((entry) => entry.id === order.id);
        return prior ? {
          ...order,
          customerId: prior.customerId,
          customerName: prior.customerName,
          customerPhone: prior.customerPhone,
          address: prior.address,
        } : order;
      })
    : candidate.orders;
  return {
    ...current,
    ...candidate,
    version: current.version + 1,
    orders: restoredOrders,
    settings: current.settings,
    categories: current.categories,
    menu: current.menu,
    inventory: current.inventory,
    stockTransactions: current.stockTransactions,
    employees: current.employees,
    customers: current.customers,
    suppliers: current.suppliers,
    reservations: current.reservations,
    audit: mergedAudit,
  };
}

function isJsonPrefix<T>(prior: T[], next: T[]) {
  return next.length >= prior.length && JSON.stringify(next.slice(0, prior.length)) === JSON.stringify(prior);
}

function preservePrependOnly<T>(prior: T[], next: T[]) {
  const added = next.length - prior.length;
  return added >= 0 && JSON.stringify(next.slice(added)) === JSON.stringify(prior);
}

function withoutFields(value: object, omitted: readonly string[]) {
  return Object.fromEntries(Object.entries(value).filter(([field]) => !omitted.includes(field)));
}

function actorHasPermission(actor: ResolvedRestaurantActor, permission: string) {
  return actor.isOwner || actor.permissions.includes("all") || actor.permissions.includes(permission);
}

function orderTransitionAllowed(
  from: RestaurantState["orders"][number]["status"],
  to: RestaurantState["orders"][number]["status"],
  next: RestaurantState["orders"][number],
) {
  if (to === "Closed" && from !== "Paid") {
    return Boolean(next.cancelledAt && next.cancellationReason?.trim() && next.cancelledBy);
  }
  const transitions: Record<RestaurantState["orders"][number]["status"], RestaurantState["orders"][number]["status"][]> = {
    Created: ["Sent to Kitchen"],
    "Sent to Kitchen": ["Accepted"],
    Accepted: ["Preparing", "Sent to Kitchen"],
    Preparing: ["Ready", "Sent to Kitchen"],
    Ready: ["Served", "Sent to Kitchen"],
    Served: ["Bill Requested", "Sent to Kitchen"],
    "Bill Requested": ["Paid"],
    Paid: ["Closed"],
    Closed: [],
  };
  return transitions[from].includes(to);
}

function ticketTimestampsMatchTransition(
  prior: RestaurantState["tickets"][number],
  next: RestaurantState["tickets"][number],
  kitchen: boolean,
) {
  const startedUnchanged = next.startedAt === prior.startedAt;
  const readyUnchanged = next.readyAt === prior.readyAt;
  if (!kitchen || next.status === prior.status) return startedUnchanged && readyUnchanged;

  if (prior.status === "New" && next.status === "Preparing") {
    return prior.startedAt === undefined && Boolean(next.startedAt) && readyUnchanged;
  }
  if (prior.status === "New" && next.status === "Ready") {
    return prior.startedAt === undefined && Boolean(next.startedAt) &&
      prior.readyAt === undefined && Boolean(next.readyAt);
  }
  if (prior.status === "Preparing" && next.status === "Ready") {
    return startedUnchanged && Boolean(next.startedAt) &&
      prior.readyAt === undefined && Boolean(next.readyAt);
  }
  return startedUnchanged && readyUnchanged;
}

function itemTimestampsMatchTransition(
  prior: RestaurantState["orders"][number]["items"][number],
  next: RestaurantState["orders"][number]["items"][number],
  kitchen: boolean,
) {
  const sentUnchanged = next.sentAt === prior.sentAt;
  const startedUnchanged = next.startedAt === prior.startedAt;
  const completedUnchanged = next.completedAt === prior.completedAt;
  if (!kitchen) {
    if (prior.status === "Draft" && next.status === "New") {
      return prior.sentAt === undefined && Boolean(next.sentAt) && startedUnchanged && completedUnchanged;
    }
    return sentUnchanged && startedUnchanged && completedUnchanged;
  }
  if (next.status === prior.status) return sentUnchanged && startedUnchanged && completedUnchanged;

  if (prior.status === "New" && next.status === "Preparing") {
    return sentUnchanged && prior.startedAt === undefined && Boolean(next.startedAt) && completedUnchanged;
  }
  if (prior.status === "New" && next.status === "Ready") {
    return sentUnchanged && prior.startedAt === undefined && Boolean(next.startedAt) &&
      prior.completedAt === undefined && Boolean(next.completedAt);
  }
  if (prior.status === "Preparing" && next.status === "Ready") {
    return sentUnchanged && startedUnchanged && Boolean(next.startedAt) &&
      prior.completedAt === undefined && Boolean(next.completedAt);
  }
  return sentUnchanged && startedUnchanged && completedUnchanged;
}

function nextOrderNumberAt(state: RestaurantState, offset: number) {
  const highest = state.orders.reduce((maximum, order) => {
    const suffix = Number(order.number.match(/(\d+)$/u)?.[1] ?? 0);
    return Math.max(maximum, Number.isSafeInteger(suffix) ? suffix : 0);
  }, 0);
  return `${state.settings.orderPrefix}-${String(highest + offset + 1).padStart(6, "0")}`;
}

function validateOrderAndLedgerIntegrity(
  actor: ResolvedRestaurantActor,
  current: RestaurantState,
  incoming: RestaurantState,
) {
  for (const prior of current.orders) {
    const next = incoming.orders.find((order) => order.id === prior.id);
    if (!next) throw new ForbiddenStateChangeError("Existing orders cannot be deleted from operational history.", ["orders"]);
    if (!isJsonPrefix(prior.payments, next.payments)) {
      throw new ForbiddenStateChangeError("Payment history is append-only.", ["orders"]);
    }
    if (!isJsonPrefix(prior.history, next.history)) {
      throw new ForbiddenStateChangeError("Order status history is append-only.", ["orders"]);
    }
    const addedHistory = next.history.slice(prior.history.length);
    if (addedHistory.some((event) => event.by !== actor.displayName)) {
      throw new ForbiddenStateChangeError("New status history must use the authenticated operator identity.", ["orders"]);
    }
    let recordedStatus = prior.status;
    for (const event of addedHistory) {
      if (!orderTransitionAllowed(recordedStatus, event.status, next)) {
        throw new ForbiddenStateChangeError(`Invalid recorded order transition from ${recordedStatus} to ${event.status}.`, ["orders"]);
      }
      recordedStatus = event.status;
    }
    if (recordedStatus !== next.status) {
      throw new ForbiddenStateChangeError("Order status changes must exactly match the appended status history.", ["orders"]);
    }
    const addedPayments = next.payments.slice(prior.payments.length);
    const billWasRequested = prior.status === "Bill Requested" || addedHistory.some((event) => event.status === "Bill Requested");
    if (addedPayments.length > 0 && (!billWasRequested || !["Bill Requested", "Paid", "Closed"].includes(next.status))) {
      throw new ForbiddenStateChangeError("Payments can only be appended to a requested bill.", ["orders"]);
    }
    if (addedPayments.some((payment) => !["Cash", "Card", "UPI", "Gift card"].includes(payment.method))) {
      throw new ForbiddenStateChangeError("Unsupported payment method.", ["orders"]);
    }
    if (prior.status === "Closed" && JSON.stringify(next) !== JSON.stringify(prior)) {
      throw new ForbiddenStateChangeError("Closed orders are immutable operational history.", ["orders"]);
    }
    if (prior.status === "Paid") {
      const mutablePaidFields = ["status", "updatedAt", "closedAt", "history"] as const;
      if (next.payments.length !== prior.payments.length ||
        JSON.stringify(withoutFields(next, mutablePaidFields)) !== JSON.stringify(withoutFields(prior, mutablePaidFields))) {
        throw new ForbiddenStateChangeError("Paid order totals and payment history are immutable.", ["orders"]);
      }
    }
    if (prior.status === "Bill Requested") {
      const mutableBillingFields = ["status", "updatedAt", "payments", "history", "closedAt"] as const;
      if (JSON.stringify(withoutFields(next, mutableBillingFields)) !== JSON.stringify(withoutFields(prior, mutableBillingFields))) {
        throw new ForbiddenStateChangeError("A requested bill cannot be repriced or have its lines changed.", ["orders"]);
      }
    }
  }

  if (!preservePrependOnly(current.stockTransactions, incoming.stockTransactions)) {
    throw new ForbiddenStateChangeError("Inventory ledger history is append-only.", ["stockTransactions"]);
  }
  const addedStockCount = incoming.stockTransactions.length - current.stockTransactions.length;
  if (incoming.stockTransactions.slice(0, Math.max(0, addedStockCount)).some((entry) => entry.actor !== actor.displayName)) {
    throw new ForbiddenStateChangeError("New inventory entries must use the authenticated operator identity.", ["stockTransactions"]);
  }
}

function normalizeOperationalState(state: RestaurantState) {
  const linkedOrderIds = new Set(state.tables.flatMap((table) => table.orderId ? [table.orderId] : []));
  const retainedClosedIds = new Set(
    state.orders
      .filter((order) => order.status === "Closed")
      .sort((left, right) => Date.parse(right.closedAt ?? right.updatedAt) - Date.parse(left.closedAt ?? left.updatedAt))
      .slice(0, RECENT_CLOSED_ORDER_WINDOW)
      .map((order) => order.id),
  );
  const retainedOrderIds = new Set(
    state.orders
      .filter((order) => order.status !== "Closed" || linkedOrderIds.has(order.id) || retainedClosedIds.has(order.id))
      .map((order) => order.id),
  );
  const evictedOrders = state.orders.filter((order) => !retainedOrderIds.has(order.id));
  const evictedOrderIds = new Set(evictedOrders.map((order) => order.id));
  const evictedTickets = state.tickets.filter((ticket) => evictedOrderIds.has(ticket.orderId));
  const evictedStockTransactions = state.stockTransactions.slice(RECENT_STOCK_TRANSACTION_WINDOW);
  const evictedAudit = state.audit.slice(RECENT_AUDIT_WINDOW);
  const persistedState: RestaurantState = {
    ...state,
    orders: state.orders.filter((order) => retainedOrderIds.has(order.id)),
    tickets: state.tickets.filter((ticket) => retainedOrderIds.has(ticket.orderId)),
    stockTransactions: state.stockTransactions.slice(0, RECENT_STOCK_TRANSACTION_WINDOW),
    audit: state.audit.slice(0, RECENT_AUDIT_WINDOW),
    notifications: state.notifications.slice(0, 50),
  };
  return { persistedState, evictedOrders, evictedTickets, evictedStockTransactions, evictedAudit };
}

function validateScopedOperations(
  actor: ResolvedRestaurantActor,
  current: RestaurantState,
  incoming: RestaurantState,
) {
  if (hasFullManagementAccess(actor)) return;
  const kitchen = isKitchenActor(actor);
  const pos = ["Waiter", "Cashier"].includes(actor.role);
  const priorOrders = new Map(current.orders.map((order) => [order.id, order]));
  const incomingOrders = new Map(incoming.orders.map((order) => [order.id, order]));
  const operationsChanged = JSON.stringify(current.orders) !== JSON.stringify(incoming.orders) ||
    JSON.stringify(current.tables) !== JSON.stringify(incoming.tables) ||
    JSON.stringify(current.tickets) !== JSON.stringify(incoming.tickets);
  if (kitchen && operationsChanged && !actorHasPermission(actor, "kitchen:update")) {
    throw new ForbiddenStateChangeError("Kitchen updates require kitchen:update permission.", ["orders", "tables", "tickets"]);
  }
  if (pos && operationsChanged && !actorHasPermission(actor, "orders:edit")) {
    throw new ForbiddenStateChangeError("POS updates require orders:edit permission.", ["orders", "tables", "tickets"]);
  }
  if (!current.settings.businessDayOpen && operationsChanged) {
    const onlyCleaningRelease = JSON.stringify(current.orders) === JSON.stringify(incoming.orders) &&
      JSON.stringify(current.tickets) === JSON.stringify(incoming.tickets) &&
      current.tables.every((table) => {
        const next = incoming.tables.find((candidate) => candidate.id === table.id);
        return JSON.stringify(next) === JSON.stringify(table) ||
          (table.status === "Needs Cleaning" && next?.status === "Available" && next.orderId === undefined && next.guests === 0 && next.waiter === "" && next.occupiedAt === undefined);
      });
    if (!onlyCleaningRelease) {
      throw new ForbiddenStateChangeError("Operational service is locked while the business day is closed.", ["orders", "tables", "tickets"]);
    }
  }
  const newOrders = incoming.orders.filter((order) => !priorOrders.has(order.id));

  for (const table of current.tables) {
    const next = incoming.tables.find((candidate) => candidate.id === table.id);
    if (!next || next.name !== table.name || next.area !== table.area || next.seats !== table.seats) {
      throw new ForbiddenStateChangeError("Operational roles cannot add, remove, or redesign tables.", ["tables"]);
    }
    const changed = JSON.stringify(table) !== JSON.stringify(next);
    if (!changed) continue;
    if (kitchen && JSON.stringify(withoutFields(next, ["status"])) !== JSON.stringify(withoutFields(table, ["status"]))) {
      throw new ForbiddenStateChangeError("Kitchen roles can update only the preparation status of a linked table.", ["tables"]);
    }
    if (table.status === "Available") {
      const openedOrder = next.orderId ? incomingOrders.get(next.orderId) : undefined;
      const openingStatusValid = openedOrder?.status === "Created" ? next.status === "Occupied" :
        openedOrder?.status === "Sent to Kitchen" ? next.status === "Ordered" : false;
      if (!pos || !actorHasPermission(actor, "orders:create") || !openingStatusValid || !openedOrder ||
        openedOrder.tableId !== table.id || openedOrder.waiter !== actor.displayName ||
        next.guests !== openedOrder.guestCount || next.waiter !== actor.displayName || next.occupiedAt !== openedOrder.createdAt) {
        throw new ForbiddenStateChangeError("An available table can only be opened with a valid new order.", ["tables", "orders"]);
      }
      continue;
    }
    if (table.status === "Needs Cleaning" && next.status === "Available") {
      if (!pos || next.orderId !== undefined || next.guests !== 0 || next.waiter !== "" || next.occupiedAt !== undefined) {
        throw new ForbiddenStateChangeError("Only POS roles can complete the cleaning workflow and release a table.", ["tables"]);
      }
      continue;
    }
    if (next.orderId !== table.orderId || next.waiter !== table.waiter || next.occupiedAt !== table.occupiedAt) {
      throw new ForbiddenStateChangeError("Active table ownership and order links cannot be reassigned by operational roles.", ["tables"]);
    }
    const linkedOrder = next.orderId ? incomingOrders.get(next.orderId) : undefined;
    if (!linkedOrder || linkedOrder.tableId !== table.id || next.guests !== linkedOrder.guestCount) {
      throw new ForbiddenStateChangeError("Active table details must remain synchronized with their linked order.", ["tables", "orders"]);
    }
    const allowedTableStatuses: Record<string, string[]> = {
      Created: ["Occupied"],
      "Sent to Kitchen": ["Ordered"],
      Accepted: ["Food Preparing"],
      Preparing: ["Food Preparing"],
      Ready: ["Food Ready"],
      Served: ["Occupied"],
      "Bill Requested": ["Bill Requested", "Payment Pending"],
      Paid: ["Paid"],
      Closed: ["Needs Cleaning"],
    };
    if (!(allowedTableStatuses[linkedOrder.status] ?? []).includes(next.status)) {
      throw new ForbiddenStateChangeError("Table status must follow the linked order lifecycle.", ["tables", "orders"]);
    }
  }
  if (incoming.tables.length !== current.tables.length) {
    throw new ForbiddenStateChangeError("Operational roles cannot add or remove tables.", ["tables"]);
  }

  for (const order of incoming.orders) {
    const prior = priorOrders.get(order.id);
    if (!prior) {
      const table = current.tables.find((candidate) => candidate.id === order.tableId);
      const openingTable = incoming.tables.find((candidate) => candidate.id === order.tableId);
      const newOrderIndex = newOrders.findIndex((candidate) => candidate.id === order.id);
      let recordedStatus: RestaurantState["orders"][number]["status"] = "Created";
      const historyValid = order.history.length >= 1 && order.history[0]?.status === "Created" &&
        order.history[0]?.by === actor.displayName && order.history[0]?.at === order.createdAt &&
        order.history.slice(1).every((event) => {
          const valid = event.by === actor.displayName && orderTransitionAllowed(recordedStatus, event.status, order);
          recordedStatus = event.status;
          return valid;
        }) && recordedStatus === order.status;
      const itemsValid = order.items.every((item) => orderItemMatchesAvailableMenu(item, current.menu) &&
        ["Draft", "Held", "New"].includes(item.status) &&
        (item.status !== "New" || Boolean(item.sentAt)) && item.startedAt === undefined && item.completedAt === undefined);
      const cleanNewOrder = pos && actorHasPermission(actor, "orders:create") && order.type === "DINE IN" &&
        table?.status === "Available" && openingTable?.orderId === order.id && ["Created", "Sent to Kitchen"].includes(order.status) &&
        order.number === nextOrderNumberAt(current, newOrderIndex) && order.waiter === actor.displayName && itemsValid &&
        order.orderNote.length <= 4_000 && order.discount === 0 &&
        order.discountReason === undefined && order.serviceChargeRate === current.settings.serviceChargeRate &&
        order.payments.length === 0 && order.createdAt <= order.updatedAt && order.closedAt === undefined &&
        order.cancelledAt === undefined && order.cancellationReason === undefined && order.cancelledBy === undefined &&
        order.customerId === undefined && order.customerName === undefined && order.customerPhone === undefined &&
        order.address === undefined && order.guestCount >= 1 && order.guestCount <= (table?.seats ?? 0) &&
        historyValid && (order.status !== "Sent to Kitchen" || order.items.some((item) => item.status === "New"));
      if (!cleanNewOrder) {
        throw new ForbiddenStateChangeError("Only POS roles can create a valid order assigned to themselves.", ["orders"]);
      }
      continue;
    }

    for (const field of ["number", "type", "tableId", "waiter", "createdAt", "serviceChargeRate"] as const) {
      if (JSON.stringify(order[field]) !== JSON.stringify(prior[field])) {
        throw new ForbiddenStateChangeError(`Operational roles cannot change order.${field}.`, ["orders"]);
      }
    }

    const addedStatuses = order.history.slice(prior.history.length).map((event) => event.status);
    const roleStatuses = kitchen ? ["Accepted", "Preparing", "Ready"] : ["Sent to Kitchen", "Served", "Bill Requested", "Paid", "Closed"];
    if (addedStatuses.some((status) => !roleStatuses.includes(status))) {
      throw new ForbiddenStateChangeError(`${actor.role} cannot record one of the requested order transitions.`, ["orders"]);
    }
    if (addedStatuses.includes("Sent to Kitchen") && !actorHasPermission(actor, "kot:send")) {
      throw new ForbiddenStateChangeError("Sending an order to the kitchen requires kot:send permission.", ["orders", "tickets"]);
    }
    if (addedStatuses.includes("Paid") && !actorHasPermission(actor, "payments:accept")) {
      throw new ForbiddenStateChangeError("Completing payment requires payments:accept permission.", ["orders"]);
    }

    if (kitchen) {
      if (JSON.stringify(withoutFields(order, ["status", "items", "updatedAt", "history"])) !== JSON.stringify(withoutFields(prior, ["status", "items", "updatedAt", "history"]))) {
        throw new ForbiddenStateChangeError("Kitchen roles can update only preparation status and timestamps.", ["orders"]);
      }
      if (order.items.length !== prior.items.length) throw new ForbiddenStateChangeError("Kitchen roles cannot add or remove order items.", ["orders"]);
      for (const item of order.items) {
        const priorItem = prior.items.find((candidate) => candidate.id === item.id);
        if (!priorItem) throw new ForbiddenStateChangeError("Kitchen roles cannot add order items.", ["orders"]);
        if (JSON.stringify(withoutFields(item, ["status", "startedAt", "completedAt"])) !== JSON.stringify(withoutFields(priorItem, ["status", "startedAt", "completedAt"]))) {
          throw new ForbiddenStateChangeError("Kitchen roles cannot change item pricing or guest instructions.", ["orders"]);
        }
        const itemTransitions: Record<string, string[]> = { New: ["Preparing", "Ready"], Preparing: ["Ready"] };
        if (item.status !== priorItem.status && !(itemTransitions[priorItem.status] ?? []).includes(item.status)) {
          throw new ForbiddenStateChangeError("The requested kitchen item transition is invalid.", ["orders"]);
        }
        if (!itemTimestampsMatchTransition(priorItem, item, true)) {
          throw new ForbiddenStateChangeError("Kitchen item timestamps can change only during their matching preparation transition.", ["orders"]);
        }
      }
    } else {
      if (["Bill Requested", "Paid", "Closed"].includes(prior.status) &&
        (JSON.stringify(order.items) !== JSON.stringify(prior.items) || order.discount !== prior.discount || order.discountReason !== prior.discountReason)) {
        throw new ForbiddenStateChangeError("Billed and settled order lines are immutable.", ["orders"]);
      }
      const subtotal = order.items.reduce((sum, item) => sum + (item.originalPrice + item.modifiers.reduce((modifierTotal, modifier) => modifierTotal + modifier.price, 0)) * item.quantity, 0);
      const maximumDiscount = subtotal * current.settings.discountApprovalThreshold / 100;
      if (order.discount > maximumDiscount + 0.01) {
        throw new ForbiddenStateChangeError("This discount exceeds the signed-in role's approval limit.", ["orders"]);
      }
      for (const priorItem of prior.items) {
        const item = order.items.find((candidate) => candidate.id === priorItem.id);
        if (!item) {
          if (!["Draft", "Held"].includes(priorItem.status)) throw new ForbiddenStateChangeError("Sent order items cannot be deleted.", ["orders"]);
          continue;
        }
        if (!itemTimestampsMatchTransition(priorItem, item, false)) {
          throw new ForbiddenStateChangeError("POS roles cannot rewrite kitchen item timestamps.", ["orders"]);
        }
        if (!["Draft", "Held"].includes(priorItem.status)) {
          if (JSON.stringify(withoutFields(item, ["status", "startedAt", "completedAt"])) !== JSON.stringify(withoutFields(priorItem, ["status", "startedAt", "completedAt"]))) {
            throw new ForbiddenStateChangeError("Sent item details and prices are immutable.", ["orders"]);
          }
        } else {
          if (JSON.stringify(withoutFields(item, ["quantity", "modifiers", "notes", "status", "sentAt"])) !== JSON.stringify(withoutFields(priorItem, ["quantity", "modifiers", "notes", "status", "sentAt"]))) {
            throw new ForbiddenStateChangeError("Draft item identity, price, tax, and routing are immutable.", ["orders"]);
          }
          if (!orderItemMatchesAvailableMenu(item, current.menu)) {
            throw new ForbiddenStateChangeError("Draft items and modifiers must match an available menu item.", ["orders"]);
          }
        }
        const itemTransitions: Record<string, string[]> = { Draft: ["Held", "New"], Held: ["Draft"], Ready: ["Served"] };
        if (item.status !== priorItem.status && !(itemTransitions[priorItem.status] ?? []).includes(item.status)) {
          throw new ForbiddenStateChangeError("The requested POS item transition is invalid.", ["orders"]);
        }
      }
      for (const item of order.items.filter((candidate) => !prior.items.some((entry) => entry.id === candidate.id))) {
        if (!orderItemMatchesAvailableMenu(item, current.menu) || !["Draft", "Held", "New"].includes(item.status) ||
          (item.status === "New" && !item.sentAt) || item.startedAt !== undefined || item.completedAt !== undefined) {
          throw new ForbiddenStateChangeError("New POS items must match the current menu snapshot.", ["orders"]);
        }
      }
    }
  }

  const priorTickets = new Map(current.tickets.map((ticket) => [ticket.id, ticket]));
  for (const ticket of current.tickets) {
    const next = incoming.tickets.find((candidate) => candidate.id === ticket.id);
    if (!next) throw new ForbiddenStateChangeError("Kitchen tickets cannot be deleted.", ["tickets"]);
    if (JSON.stringify(withoutFields(next, ["status", "startedAt", "readyAt"])) !== JSON.stringify(withoutFields(ticket, ["status", "startedAt", "readyAt"]))) {
      throw new ForbiddenStateChangeError("Kitchen ticket identity and routing are immutable.", ["tickets"]);
    }
    if (!ticketTimestampsMatchTransition(ticket, next, kitchen)) {
      throw new ForbiddenStateChangeError("Kitchen ticket timestamps can change only during their matching status transition.", ["tickets"]);
    }
    const transitions: Record<string, string[]> = kitchen ? { New: ["Preparing", "Ready"], Preparing: ["Ready"] } : { Ready: ["Served"] };
    if (next.status !== ticket.status && !(transitions[ticket.status] ?? []).includes(next.status)) {
      throw new ForbiddenStateChangeError("The requested kitchen ticket transition is invalid for this role.", ["tickets"]);
    }
    if (next.status !== ticket.status) {
      const priorOrder = priorOrders.get(ticket.orderId);
      const nextOrder = incomingOrders.get(ticket.orderId);
      if (!priorOrder || !nextOrder) {
        throw new ForbiddenStateChangeError("A changed kitchen ticket must retain its linked order.", ["tickets", "orders"]);
      }
      if (kitchen) {
        const expectedItemStatus = next.status;
        const itemsCoupled = ticket.itemIds.every((itemId) => {
          const priorItem = priorOrder.items.find((item) => item.id === itemId);
          const item = nextOrder.items.find((candidate) => candidate.id === itemId);
          if (!priorItem || !item || item.status !== expectedItemStatus) return false;
          if (next.status === "Preparing") {
            return priorItem.status === "New" && Boolean(next.startedAt) && item.startedAt === next.startedAt;
          }
          return ["New", "Preparing"].includes(priorItem.status) && Boolean(next.readyAt) &&
            item.completedAt === next.readyAt && (priorItem.status !== "New" || item.startedAt === next.startedAt);
        });
        const activeItems = nextOrder.items.filter((item) => !["Draft", "Held"].includes(item.status));
        const expectedOrderStatus = next.status === "Preparing" ? "Preparing" :
          activeItems.length > 0 && activeItems.every((item) => ["Ready", "Served"].includes(item.status)) ? "Ready" : "Preparing";
        if (!itemsCoupled || nextOrder.status !== expectedOrderStatus) {
          throw new ForbiddenStateChangeError("Kitchen ticket, item, and order statuses must advance together.", ["tickets", "orders"]);
        }
      } else {
        const servedItemsCoupled = ticket.itemIds.every((itemId) => {
          const priorItem = priorOrder.items.find((item) => item.id === itemId);
          const item = nextOrder.items.find((candidate) => candidate.id === itemId);
          return priorItem?.status === "Ready" && item?.status === "Served";
        });
        if (!servedItemsCoupled || !["Served", "Bill Requested", "Paid", "Closed", "Sent to Kitchen"].includes(nextOrder.status)) {
          throw new ForbiddenStateChangeError("Serving a ticket must serve its linked order items in the same operation.", ["tickets", "orders"]);
        }
      }
    }
  }
  const newTickets = incoming.tickets.filter((candidate) => !priorTickets.has(candidate.id));
  const ticketNumberingError = newKitchenTicketNumberingError(current.tickets, newTickets);
  if (ticketNumberingError) {
    throw new ForbiddenStateChangeError(ticketNumberingError, ["tickets"]);
  }
  for (const ticket of newTickets) {
    const order = incomingOrders.get(ticket.orderId);
    const priorOrder = priorOrders.get(ticket.orderId);
    const ticketItems = order?.items.filter((item) => ticket.itemIds.includes(item.id)) ?? [];
    const validItems = ticket.itemIds.length > 0 && ticketItems.length === ticket.itemIds.length &&
      new Set(ticket.itemIds).size === ticket.itemIds.length && ticketItems.every((item) => {
        const priorItem = priorOrder?.items.find((candidate) => candidate.id === item.id);
        return (priorItem?.status === "Draft" || (!priorItem && orderItemMatchesAvailableMenu(item, current.menu))) &&
          item.status === "New" && item.station === ticket.station && item.sentAt === ticket.sentAt;
      });
    if (!pos || !actorHasPermission(actor, "kot:send") || ticket.status !== "New" ||
      ticket.startedAt !== undefined || ticket.readyAt !== undefined || !order ||
      ticket.tableLabel !== order.tableId || ticket.orderType !== order.type ||
      ticket.waiter !== order.waiter || !validItems) {
      throw new ForbiddenStateChangeError("New kitchen tickets must exactly match the items sent from a valid POS order.", ["tickets", "orders"]);
    }
  }
  const newlySentItemIds = incoming.orders.flatMap((order) => {
    const prior = priorOrders.get(order.id);
    return order.items.filter((item) => {
      const priorItem = prior?.items.find((candidate) => candidate.id === item.id);
      return item.status === "New" && (priorItem?.status === "Draft" || !priorItem);
    }).map((item) => item.id);
  });
  const newlyTicketedItemIds = newTickets.flatMap((ticket) => ticket.itemIds);
  if (newlySentItemIds.length !== newlyTicketedItemIds.length ||
    new Set(newlySentItemIds).size !== newlySentItemIds.length ||
    new Set(newlyTicketedItemIds).size !== newlyTicketedItemIds.length ||
    newlySentItemIds.some((itemId) => !newlyTicketedItemIds.includes(itemId))) {
    throw new ForbiddenStateChangeError("Every newly sent item must appear on exactly one matching kitchen ticket.", ["orders", "tickets"]);
  }
  const changedTickets = current.tickets.filter((ticket) => {
    const next = incoming.tickets.find((candidate) => candidate.id === ticket.id);
    return next && next.status !== ticket.status;
  });
  const changedTicketOrderIds = new Set(changedTickets.map((ticket) => ticket.orderId));
  const changedTicketItemIds = new Set(changedTickets.flatMap((ticket) => ticket.itemIds));
  if (kitchen) {
    const changedKitchenItemIds = new Set(current.orders.flatMap((order) => {
      const nextOrder = incomingOrders.get(order.id);
      return order.items.filter((item) => {
        const nextItem = nextOrder?.items.find((candidate) => candidate.id === item.id);
        return nextItem && JSON.stringify(nextItem) !== JSON.stringify(item);
      }).map((item) => item.id);
    }));
    if (changedKitchenItemIds.size !== changedTicketItemIds.size ||
      [...changedKitchenItemIds].some((itemId) => !changedTicketItemIds.has(itemId))) {
      throw new ForbiddenStateChangeError("Kitchen item changes must exactly match the items on changed tickets.", ["orders", "tickets"]);
    }
  }
  if (pos) {
    const servedItemIds = new Set(current.orders.flatMap((order) => {
      const nextOrder = incomingOrders.get(order.id);
      return order.items.filter((item) => item.status === "Ready" &&
        nextOrder?.items.find((candidate) => candidate.id === item.id)?.status === "Served").map((item) => item.id);
    }));
    const servedTicketItemIds = new Set(changedTickets.filter((ticket) => ticket.status === "Ready" &&
      incoming.tickets.find((candidate) => candidate.id === ticket.id)?.status === "Served").flatMap((ticket) => ticket.itemIds));
    if (servedItemIds.size !== servedTicketItemIds.size || [...servedItemIds].some((itemId) => !servedTicketItemIds.has(itemId))) {
      throw new ForbiddenStateChangeError("Served POS items must exactly match the ready tickets served in the same operation.", ["orders", "tickets"]);
    }
  }
  for (const order of incoming.orders) {
    const prior = priorOrders.get(order.id);
    if (!prior) continue;
    const addedStatuses = order.history.slice(prior.history.length).map((event) => event.status);
    if (kitchen && (JSON.stringify(order.items) !== JSON.stringify(prior.items) || order.status !== prior.status) && !changedTicketOrderIds.has(order.id)) {
      throw new ForbiddenStateChangeError("Kitchen order changes require a matching ticket transition.", ["orders", "tickets"]);
    }
    if (pos && addedStatuses.includes("Served")) {
      const existingReadyItemsServed = prior.items.filter((item) => item.status === "Ready").every((priorItem) =>
        order.items.find((item) => item.id === priorItem.id)?.status === "Served");
      const existingReadyTicketsServed = current.tickets.filter((ticket) => ticket.orderId === order.id && ticket.status === "Ready").every((ticket) =>
        incoming.tickets.find((candidate) => candidate.id === ticket.id)?.status === "Served");
      if (!existingReadyItemsServed || !existingReadyTicketsServed) {
        throw new ForbiddenStateChangeError("Serving an order must serve every ready line and ticket together.", ["orders", "tickets"]);
      }
    }
  }
}

function validateAuthorizedChange(
  actor: ResolvedRestaurantActor,
  current: RestaurantState,
  incoming: RestaurantState,
) {
  const changed = changedSections(current, incoming);
  validateOrderAndLedgerIntegrity(actor, current, incoming);
  validateScopedOperations(actor, current, incoming);
  if (actor.role !== "Local development" && actor.role !== "Owner") {
    const allowed = new Set(ROLE_SECTIONS[actor.role]);
    const denied = changed.filter((section) => !allowed.has(section));
    if (denied.length > 0) {
      throw new ForbiddenStateChangeError(
        `${actor.role} access cannot change: ${denied.join(", ")}.`,
        denied,
      );
    }
  }

  if (actor.role !== "Local development" && actor.role !== "Owner" && changed.includes("employees")) {
    const currentById = new Map(current.employees.map((employee) => [employee.id, employee]));
    const ownerRecordsUnchanged = incoming.employees
      .filter((employee) => employee.role === "Owner" || currentById.get(employee.id)?.role === "Owner")
      .every((employee) => {
        const prior = currentById.get(employee.id);
        return prior?.role === "Owner" && JSON.stringify(prior) === JSON.stringify(employee);
      });
    const everyExistingOwnerRetained = current.employees
      .filter((employee) => employee.role === "Owner")
      .every((employee) => incoming.employees.some((candidate) => JSON.stringify(candidate) === JSON.stringify(employee)));
    if (!ownerRecordsUnchanged || !everyExistingOwnerRetained) {
      throw new ForbiddenStateChangeError("Only the site owner can create, modify, or remove an Owner account.", ["employees"]);
    }
  }

  const paymentHistoryChanged = current.orders.some((order) => {
    const nextOrder = incoming.orders.find((candidate) => candidate.id === order.id);
    return nextOrder && JSON.stringify(order.payments) !== JSON.stringify(nextOrder.payments);
  }) || incoming.orders.some((order) => !current.orders.some((candidate) => candidate.id === order.id) && order.payments.length > 0);
  const canAcceptPayment = actor.role === "Local development" || actor.isOwner ||
    ["Manager", "Supervisor", "Cashier"].includes(actor.role) || actor.permissions.includes("all") || actor.permissions.includes("payments:accept");
  if (paymentHistoryChanged && !canAcceptPayment) {
    throw new ForbiddenStateChangeError("This role is not permitted to accept or alter payments.", ["orders"]);
  }

  const priorAudit = current.audit;
  const nextAudit = incoming.audit;
  const addedCount = nextAudit.length - priorAudit.length;
  const preserved = addedCount >= 0 && JSON.stringify(nextAudit.slice(addedCount)) === JSON.stringify(priorAudit);
  if (!preserved) {
    throw new ForbiddenStateChangeError("Existing audit history is append-only.", ["audit"]);
  }

  const addedAudit = nextAudit.slice(0, addedCount);
  if (addedAudit.length > MAX_NEW_AUDIT_ENTRIES_PER_SAVE) {
    throw new ForbiddenStateChangeError(
      `A single save can add at most ${MAX_NEW_AUDIT_ENTRIES_PER_SAVE} audit entries.`,
      ["audit"],
    );
  }
  if (addedAudit.some((entry) => entry.actor !== actor.displayName)) {
    throw new ForbiddenStateChangeError("New audit entries must use the authenticated operator identity.", ["audit"]);
  }
  if (paymentHistoryChanged && addedAudit.length === 0) {
    throw new ForbiddenStateChangeError("Payment changes require an authenticated audit entry.", ["orders", "audit"]);
  }

}

async function claimOwnerIfNeeded(
  row: StateRow,
  user: StateAuthUser,
): Promise<StateRow> {
  if (row.ownerUserId || user.authMode !== FORWARDED_AUTH_MODE) return row;

  const database = getDbBinding();
  const claimed = await database
    .prepare(CLAIM_OWNERSHIP_SQL)
    .bind(
      user.userId,
      user.email,
      user.userId,
      user.email,
      RESTAURANT_ID,
    )
    .first<StateRow>();

  if (claimed) return claimed;

  const latest = await database
    .prepare(SELECT_STATE_SQL)
    .bind(RESTAURANT_ID)
    .first<StateRow>();

  if (!latest) throw new Error("The restaurant owner could not be resolved.");
  return latest;
}

export async function loadOrInitializeRestaurantState(
  user: StateAuthUser,
): Promise<StoredRestaurantState> {
  if (user.authMode === LOCAL_AUTH_MODE) await ensureLocalDatabaseSchema();
  const database = getDbBinding();
  const initialState = initialStateFor(user);
  const initialJson = JSON.stringify(initialState);
  const productionOwner = user.authMode === FORWARDED_AUTH_MODE ? user : null;

  const inserted = await database
    .prepare(INSERT_INITIAL_STATE_SQL)
    .bind(
      RESTAURANT_ID,
      productionOwner?.userId ?? null,
      productionOwner?.email ?? null,
      user.userId,
      user.email,
      initialState.version,
      initialJson,
      jsonByteLength(initialJson),
    )
    .first<StateRow>();

  if (inserted) {
    const stored = decodeStateRow(inserted);
    resolveRestaurantActor(stored, user);
    return stored;
  }

  const existing = await database
    .prepare(SELECT_STATE_SQL)
    .bind(RESTAURANT_ID)
    .first<StateRow>();

  if (!existing) {
    throw new Error("The restaurant state could not be initialized.");
  }

  const stored = decodeStateRow(await claimOwnerIfNeeded(existing, user));
  resolveRestaurantActor(stored, user);
  return stored;
}

export async function saveRestaurantState(
  user: StateAuthUser,
  state: RestaurantState,
  expectedRevision: number,
): Promise<StoredRestaurantState> {
  const current = await loadOrInitializeRestaurantState(user);
  const actor = resolveRestaurantActor(current, user);
  validateAuthorizedChange(actor, current.state, state);
  const { persistedState, evictedOrders, evictedTickets, evictedStockTransactions, evictedAudit } = normalizeOperationalState(state);

  if (expectedRevision !== current.revision) {
    throw new StateConflictError(current.revision);
  }

  const database = getDbBinding();
  const stateJson = JSON.stringify(persistedState);
  const stateBytes = jsonByteLength(stateJson);
  const statements: D1PreparedStatement[] = [];
  if (evictedOrders.length > 0) {
    const archivePayload = evictedOrders.map((order) => ({
      order,
      tickets: evictedTickets.filter((ticket) => ticket.orderId === order.id),
    }));
    statements.push(database.prepare(ARCHIVE_ORDERS_SQL).bind(
      RESTAURANT_ID,
      user.userId,
      user.email,
      JSON.stringify(archivePayload),
    ));
  }
  if (evictedStockTransactions.length > 0) {
    statements.push(database.prepare(ARCHIVE_STOCK_TRANSACTIONS_SQL).bind(
      RESTAURANT_ID,
      user.userId,
      user.email,
      JSON.stringify(evictedStockTransactions),
    ));
  }
  if (evictedAudit.length > 0) {
    statements.push(database.prepare(ARCHIVE_AUDIT_EVENTS_SQL).bind(
      RESTAURANT_ID,
      user.userId,
      user.email,
      seedState.version,
      current.revision,
      jsonByteLength(JSON.stringify(current.state)),
      JSON.stringify(evictedAudit),
      RESTAURANT_ID,
    ));
  }
  const updateResultIndex = statements.length;
  statements.push(database.prepare(UPDATE_STATE_SQL).bind(
      user.userId,
      user.email,
      seedState.version,
      stateJson,
      stateBytes,
      RESTAURANT_ID,
      current.revision,
    ));
  const results = await database.batch<{ revision: number; updatedAt: string }>(statements);
  const updated = results[updateResultIndex]?.results[0];

  if (!updated) {
    const latest = await database
      .prepare(SELECT_STATE_SQL)
      .bind(RESTAURANT_ID)
      .first<StateRow>();
    throw new StateConflictError(latest?.revision ?? current.revision);
  }

  return {
    state: persistedState,
    revision: updated.revision,
    updatedAt: updated.updatedAt,
    ownerUserId: current.ownerUserId,
    ownerEmail: current.ownerEmail,
  };
}
