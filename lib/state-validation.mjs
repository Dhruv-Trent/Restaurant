export const MAX_STATE_BYTES = 1_500_000;
export const LOCAL_AUTH_MODE = "local-development-fallback";
export const FORWARDED_AUTH_MODE = "forwarded-authenticated-user";

const REQUIRED_STATE_ARRAYS = Object.freeze([
  "categories",
  "menu",
  "tables",
  "orders",
  "tickets",
  "inventory",
  "stockTransactions",
  "employees",
  "customers",
  "suppliers",
  "reservations",
  "audit",
  "notifications",
]);

const ALLOWED_ENVELOPE_FIELDS = new Set(["state", "expectedRevision"]);
const ORDER_TYPES = new Set(["DINE IN", "TAKEAWAY", "DELIVERY"]);
const ORDER_STATUSES = new Set(["Created", "Sent to Kitchen", "Accepted", "Preparing", "Ready", "Served", "Bill Requested", "Paid", "Closed"]);
const ITEM_STATUSES = new Set(["Draft", "Held", "New", "Preparing", "Ready", "Served"]);
const TICKET_STATUSES = new Set(["New", "Preparing", "Ready", "Served"]);
const TABLE_STATUSES = new Set(["Available", "Occupied", "Ordered", "Food Preparing", "Food Ready", "Bill Requested", "Payment Pending", "Paid", "Needs Cleaning"]);
const TABLE_AREAS = new Set(["Restaurant Hall", "Window Area", "Outdoor"]);
const AVAILABILITY = new Set(["Available", "Sold Out", "Temporarily unavailable"]);
const DIETARY = new Set(["Veg", "Non-veg", "Vegan"]);
const EMPLOYEE_ROLES = new Set(["Owner", "Manager", "Supervisor", "Cashier", "Waiter", "Kitchen Manager", "Cook", "Bartender"]);
const STOCK_TYPES = new Set(["Received", "Damaged", "Expired", "Waste", "Staff meal", "Correction", "Sale"]);
const RESERVATION_STATUSES = new Set(["Reserved", "Arrived", "Seated", "Cancelled", "No-show"]);
const NOTIFICATION_TONES = new Set(["info", "success", "warning", "danger"]);
const STATE_FIELDS = new Set(["version", "settings", ...REQUIRED_STATE_ARRAYS]);
const SETTINGS_FIELDS = new Set(["name", "address", "phone", "email", "currency", "locale", "timezone", "taxName", "taxRate", "serviceChargeRate", "receiptFooter", "openingHours", "orderPrefix", "discountApprovalThreshold", "lateTicketMinutes", "businessDayOpen"]);
const MODIFIER_FIELDS = new Set(["id", "name", "price"]);
const MENU_FIELDS = new Set(["id", "name", "description", "category", "price", "taxRate", "prepMinutes", "availability", "dietary", "spicy", "allergens", "station", "modifiers", "popular"]);
const TABLE_FIELDS = new Set(["id", "name", "area", "seats", "status", "guests", "waiter", "orderId", "occupiedAt"]);
const ORDER_FIELDS = new Set(["id", "number", "type", "tableId", "customerId", "customerName", "customerPhone", "address", "waiter", "guestCount", "status", "items", "orderNote", "discount", "discountReason", "serviceChargeRate", "payments", "createdAt", "updatedAt", "closedAt", "cancelledAt", "cancellationReason", "cancelledBy", "history"]);
const ORDER_ITEM_FIELDS = new Set(["id", "menuItemId", "name", "originalPrice", "taxRate", "quantity", "modifiers", "notes", "allergens", "station", "status", "sentAt", "startedAt", "completedAt"]);
const PAYMENT_FIELDS = new Set(["id", "method", "amount", "timestamp"]);
const HISTORY_FIELDS = new Set(["status", "at", "by"]);
const TICKET_FIELDS = new Set(["id", "number", "orderId", "tableLabel", "orderType", "waiter", "station", "itemIds", "status", "sentAt", "startedAt", "readyAt"]);
const INVENTORY_FIELDS = new Set(["id", "name", "unit", "stock", "minimum", "cost", "supplier", "expiry", "lastUpdated"]);
const STOCK_TRANSACTION_FIELDS = new Set(["id", "inventoryId", "type", "quantity", "reason", "actor", "at"]);
const EMPLOYEE_FIELDS = new Set(["id", "name", "employeeId", "phone", "email", "role", "active", "onShift", "shiftStartedAt", "ordersHandled", "salesHandled", "permissions"]);
const CUSTOMER_FIELDS = new Set(["id", "name", "phone", "email", "visits", "totalSpend", "loyaltyPoints", "favorite", "notes"]);
const SUPPLIER_FIELDS = new Set(["id", "name", "contact", "products", "outstanding", "lastOrder"]);
const RESERVATION_FIELDS = new Set(["id", "customer", "phone", "date", "time", "guests", "tableId", "status", "notes"]);
const AUDIT_FIELDS = new Set(["id", "at", "actor", "action", "detail"]);
const NOTIFICATION_FIELDS = new Set(["id", "at", "title", "body", "tone", "read"]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasSafeText(value, maximumLength) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximumLength &&
    !Array.from(value).some((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint <= 31 || codePoint === 127;
    })
  );
}

function hasSafeString(value, maximumLength, allowEmpty = true) {
  return (
    typeof value === "string" &&
    (allowEmpty || value.length > 0) &&
    value.length <= maximumLength &&
    !Array.from(value).some((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint <= 8 || (codePoint >= 11 && codePoint <= 31) || codePoint === 127;
    })
  );
}

function hasFiniteNumber(value, minimum = -Number.MAX_SAFE_INTEGER, maximum = Number.MAX_SAFE_INTEGER) {
  return typeof value === "number" && Number.isFinite(value) && value >= minimum && value <= maximum;
}

function hasInteger(value, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function hasOptionalText(value, maximumLength) {
  return value === undefined || hasSafeString(value, maximumLength);
}

function hasOptionalTimestamp(value) {
  return value === undefined || (hasSafeText(value, 100) && Number.isFinite(Date.parse(value)));
}

function addError(errors, condition, path, expectation) {
  if (!condition && errors.length < 100) errors.push(`${path} ${expectation}`);
}

function rejectUnknownFields(value, allowedFields, path, errors) {
  Object.keys(value).forEach((field) => addError(errors, allowedFields.has(field), `${path}.${field}`, "is not supported"));
}

function hasValidFormattingSettings(currency, locale, timezone) {
  if (typeof currency !== "string" || !/^[A-Z]{3}$/u.test(currency)) return false;
  try {
    Intl.getCanonicalLocales(locale);
    new Intl.NumberFormat(locale, { style: "currency", currency }).format(1);
    new Intl.DateTimeFormat(locale, { timeZone: timezone }).resolvedOptions();
    return true;
  } catch {
    return false;
  }
}

function validateModifier(value, path, errors) {
  addError(errors, isRecord(value), path, "must be an object");
  if (!isRecord(value)) return;
  rejectUnknownFields(value, MODIFIER_FIELDS, path, errors);
  addError(errors, hasSafeText(value.id, 200), `${path}.id`, "must be a non-empty string");
  addError(errors, hasSafeText(value.name, 200), `${path}.name`, "must be a non-empty string");
  addError(errors, hasFiniteNumber(value.price, 0, 10_000_000), `${path}.price`, "must be a non-negative number");
}

function validateUniqueModifierIds(modifiers, path, errors) {
  if (!Array.isArray(modifiers)) return;
  const ids = new Set();
  modifiers.forEach((modifier, index) => {
    if (!isRecord(modifier) || typeof modifier.id !== "string") return;
    addError(errors, !ids.has(modifier.id), `${path}[${index}].id`, "must be unique within its item");
    ids.add(modifier.id);
  });
}

export function orderItemMatchesAvailableMenu(item, menu) {
  if (!isRecord(item) || !Array.isArray(item.modifiers) || !Array.isArray(menu)) return false;
  const menuItem = menu.find((candidate) => isRecord(candidate) && candidate.id === item.menuItemId);
  if (!isRecord(menuItem) || menuItem.availability !== "Available" || !Array.isArray(menuItem.modifiers)) return false;
  const modifierIds = item.modifiers.map((modifier) => isRecord(modifier) ? modifier.id : undefined);
  return new Set(modifierIds).size === modifierIds.length &&
    item.name === menuItem.name && item.originalPrice === menuItem.price &&
    item.taxRate === menuItem.taxRate && item.station === menuItem.station &&
    JSON.stringify(item.allergens) === JSON.stringify(menuItem.allergens) &&
    item.modifiers.every((modifier) => menuItem.modifiers.some((candidate) =>
      JSON.stringify(candidate) === JSON.stringify(modifier)));
}

function kitchenTicketBatchKey(ticket) {
  return JSON.stringify([ticket.orderId, ticket.sentAt]);
}

function kitchenTicketBatchIntegrityError(tickets) {
  const batchesByNumber = new Map();
  const numbersByBatch = new Map();
  const stationsByNumber = new Map();

  for (const ticket of tickets) {
    const batchKey = kitchenTicketBatchKey(ticket);
    const recordedBatch = batchesByNumber.get(ticket.number);
    if (recordedBatch !== undefined && recordedBatch !== batchKey) {
      return "A KOT number cannot be reused across orders or send batches.";
    }
    batchesByNumber.set(ticket.number, batchKey);

    const recordedNumber = numbersByBatch.get(batchKey);
    if (recordedNumber !== undefined && recordedNumber !== ticket.number) {
      return "One KOT send batch cannot be split across multiple numbers.";
    }
    numbersByBatch.set(batchKey, ticket.number);

    const stations = stationsByNumber.get(ticket.number) ?? new Set();
    if (stations.has(ticket.station)) {
      return "A KOT number can contain only one ticket per station.";
    }
    stations.add(ticket.station);
    stationsByNumber.set(ticket.number, stations);
  }

  return null;
}

export function newKitchenTicketNumberingError(currentTickets, newTickets) {
  const batchError = kitchenTicketBatchIntegrityError(newTickets);
  if (batchError) return batchError;
  if (newTickets.length === 0) return null;

  const existingHighest = currentTickets.reduce(
    (highest, ticket) => Math.max(highest, ticket.number),
    0,
  );
  const numbers = [...new Set(newTickets.map((ticket) => ticket.number))]
    .sort((left, right) => left - right);
  return numbers.some((number, index) => number !== existingHighest + index + 1)
    ? "New KOT numbers must be allocated sequentially."
    : null;
}

function validateOrderItem(value, path, errors) {
  addError(errors, isRecord(value), path, "must be an object");
  if (!isRecord(value)) return;
  rejectUnknownFields(value, ORDER_ITEM_FIELDS, path, errors);
  for (const field of ["id", "menuItemId", "name", "station"]) {
    addError(errors, hasSafeText(value[field], 300), `${path}.${field}`, "must be a non-empty string");
  }
  addError(errors, hasFiniteNumber(value.originalPrice, 0, 10_000_000), `${path}.originalPrice`, "must be a non-negative number");
  addError(errors, value.taxRate === undefined || hasFiniteNumber(value.taxRate, 0, 100), `${path}.taxRate`, "must be a number from 0 to 100 when present");
  addError(errors, hasInteger(value.quantity, 1, 10_000), `${path}.quantity`, "must be a positive integer");
  addError(errors, Array.isArray(value.modifiers), `${path}.modifiers`, "must be an array");
  if (Array.isArray(value.modifiers)) {
    value.modifiers.forEach((entry, index) => validateModifier(entry, `${path}.modifiers[${index}]`, errors));
    validateUniqueModifierIds(value.modifiers, `${path}.modifiers`, errors);
  }
  addError(errors, hasSafeString(value.notes, 4_000), `${path}.notes`, "must be a string");
  addError(errors, Array.isArray(value.allergens) && value.allergens.every((entry) => hasSafeText(entry, 200)), `${path}.allergens`, "must contain non-empty strings");
  addError(errors, ITEM_STATUSES.has(value.status), `${path}.status`, "is invalid");
  for (const field of ["sentAt", "startedAt", "completedAt"]) addError(errors, hasOptionalTimestamp(value[field]), `${path}.${field}`, "must be an ISO timestamp when present");
}

function validateSettings(value, errors) {
  addError(errors, isRecord(value), "state.settings", "must be an object");
  if (!isRecord(value)) return;
  rejectUnknownFields(value, SETTINGS_FIELDS, "state.settings", errors);
  for (const field of ["name", "address", "phone", "email", "currency", "locale", "timezone", "taxName", "receiptFooter", "openingHours", "orderPrefix"]) {
    addError(errors, hasSafeString(value[field], field === "receiptFooter" ? 2_000 : 500, !["name", "currency", "locale", "timezone", "taxName", "orderPrefix"].includes(field)), `state.settings.${field}`, "must be a valid string");
  }
  for (const field of ["taxRate", "serviceChargeRate", "discountApprovalThreshold"]) addError(errors, hasFiniteNumber(value[field], 0, 100), `state.settings.${field}`, "must be a number from 0 to 100");
  addError(errors, hasInteger(value.lateTicketMinutes, 1, 1_440), "state.settings.lateTicketMinutes", "must be a positive integer");
  addError(errors, typeof value.businessDayOpen === "boolean", "state.settings.businessDayOpen", "must be a boolean");
  addError(errors, hasValidFormattingSettings(value.currency, value.locale, value.timezone), "state.settings", "must use a valid 3-letter currency, locale, and timezone");
}

function validateEntityIds(collection, path, errors) {
  if (!Array.isArray(collection)) return;
  const ids = new Set();
  collection.forEach((entry, index) => {
    const id = isRecord(entry) ? entry.id : undefined;
    addError(errors, hasSafeText(id, 200), `${path}[${index}].id`, "must be a non-empty string");
    if (typeof id === "string") {
      addError(errors, !ids.has(id), `${path}[${index}].id`, "must be unique");
      ids.add(id);
    }
  });
}

function validatedOrderTotal(order) {
  const subtotal = order.items.reduce((total, item) => total +
    (item.originalPrice + item.modifiers.reduce((sum, modifier) => sum + modifier.price, 0)) * item.quantity, 0);
  const tax = order.items.reduce((total, item) => total +
    (item.originalPrice + item.modifiers.reduce((sum, modifier) => sum + modifier.price, 0)) * item.quantity * item.taxRate / 100, 0);
  const service = subtotal * order.serviceChargeRate / 100;
  return Math.max(0, subtotal + tax + service - order.discount);
}

export function jsonByteLength(value) {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  return new TextEncoder().encode(serialized).byteLength;
}

export function validateRestaurantState(value, expectedVersion) {
  const errors = [];

  if (!isRecord(value)) {
    return { ok: false, errors: ["state must be a JSON object"] };
  }

  rejectUnknownFields(value, STATE_FIELDS, "state", errors);

  if (
    !Number.isSafeInteger(value.version) ||
    value.version < expectedVersion
  ) {
    errors.push(`state.version must be an integer of at least ${expectedVersion}`);
  }

  validateSettings(value.settings, errors);

  for (const field of REQUIRED_STATE_ARRAYS) {
    if (!Array.isArray(value[field])) {
      errors.push(`state.${field} must be an array`);
    } else if (value[field].length > 25_000) {
      errors.push(`state.${field} contains too many entries`);
    }
  }

  if (
    Array.isArray(value.categories) &&
    value.categories.some((category) => !hasSafeText(category, 200))
  ) {
    errors.push("state.categories must contain only non-empty strings");
  }

  for (const field of REQUIRED_STATE_ARRAYS.filter((entry) => entry !== "categories")) validateEntityIds(value[field], `state.${field}`, errors);

  if (Array.isArray(value.menu)) value.menu.forEach((item, index) => {
    const path = `state.menu[${index}]`;
    addError(errors, isRecord(item), path, "must be an object");
    if (!isRecord(item)) return;
    rejectUnknownFields(item, MENU_FIELDS, path, errors);
    for (const field of ["id", "name", "description", "category", "station"]) addError(errors, hasSafeText(item[field], field === "description" ? 2_000 : 300), `${path}.${field}`, "must be a non-empty string");
    addError(errors, hasFiniteNumber(item.price, 0, 10_000_000), `${path}.price`, "must be a non-negative number");
    addError(errors, hasFiniteNumber(item.taxRate, 0, 100), `${path}.taxRate`, "must be a number from 0 to 100");
    addError(errors, hasInteger(item.prepMinutes, 1, 1_440), `${path}.prepMinutes`, "must be a positive integer");
    addError(errors, AVAILABILITY.has(item.availability), `${path}.availability`, "is invalid");
    addError(errors, DIETARY.has(item.dietary), `${path}.dietary`, "is invalid");
    addError(errors, hasInteger(item.spicy, 0, 3), `${path}.spicy`, "must be an integer from 0 to 3");
    addError(errors, Array.isArray(item.allergens) && item.allergens.every((entry) => hasSafeText(entry, 200)), `${path}.allergens`, "must contain non-empty strings");
    addError(errors, Array.isArray(item.modifiers), `${path}.modifiers`, "must be an array");
    if (Array.isArray(item.modifiers)) {
      item.modifiers.forEach((entry, modifierIndex) => validateModifier(entry, `${path}.modifiers[${modifierIndex}]`, errors));
      validateUniqueModifierIds(item.modifiers, `${path}.modifiers`, errors);
    }
    addError(errors, item.popular === undefined || typeof item.popular === "boolean", `${path}.popular`, "must be a boolean when present");
  });

  if (Array.isArray(value.tables)) value.tables.forEach((table, index) => {
    const path = `state.tables[${index}]`;
    addError(errors, isRecord(table), path, "must be an object");
    if (!isRecord(table)) return;
    rejectUnknownFields(table, TABLE_FIELDS, path, errors);
    for (const field of ["id", "name"]) addError(errors, hasSafeText(table[field], 200), `${path}.${field}`, "must be a non-empty string");
    addError(errors, TABLE_AREAS.has(table.area), `${path}.area`, "is invalid");
    addError(errors, hasInteger(table.seats, 1, 1_000), `${path}.seats`, "must be a positive integer");
    addError(errors, TABLE_STATUSES.has(table.status), `${path}.status`, "is invalid");
    addError(errors, hasInteger(table.guests, 0, 1_000), `${path}.guests`, "must be a non-negative integer");
    addError(errors, hasInteger(table.guests, 0, table.seats), `${path}.guests`, "must not exceed the table capacity");
    addError(errors, hasSafeString(table.waiter, 300), `${path}.waiter`, "must be a string");
    addError(errors, hasOptionalText(table.orderId, 200), `${path}.orderId`, "must be a string when present");
    addError(errors, hasOptionalTimestamp(table.occupiedAt), `${path}.occupiedAt`, "must be an ISO timestamp when present");
  });

  if (Array.isArray(value.orders)) value.orders.forEach((order, index) => {
    const path = `state.orders[${index}]`;
    addError(errors, isRecord(order), path, "must be an object");
    if (!isRecord(order)) return;
    rejectUnknownFields(order, ORDER_FIELDS, path, errors);
    for (const field of ["id", "number", "waiter"]) addError(errors, hasSafeText(order[field], 300), `${path}.${field}`, "must be a non-empty string");
    addError(errors, ORDER_TYPES.has(order.type), `${path}.type`, "is invalid");
    for (const field of ["tableId", "customerId", "customerName", "customerPhone", "address", "discountReason", "cancellationReason", "cancelledBy"]) addError(errors, hasOptionalText(order[field], 2_000), `${path}.${field}`, "is invalid when present");
    for (const field of ["closedAt", "cancelledAt"]) addError(errors, hasOptionalTimestamp(order[field]), `${path}.${field}`, "must be an ISO timestamp when present");
    addError(errors, hasInteger(order.guestCount, 1, 10_000), `${path}.guestCount`, "must be a positive integer");
    addError(errors, ORDER_STATUSES.has(order.status), `${path}.status`, "is invalid");
    addError(errors, Array.isArray(order.items), `${path}.items`, "must be an array");
    if (Array.isArray(order.items)) {
      validateEntityIds(order.items, `${path}.items`, errors);
      order.items.forEach((entry, itemIndex) => validateOrderItem(entry, `${path}.items[${itemIndex}]`, errors));
    }
    addError(errors, hasSafeString(order.orderNote, 4_000), `${path}.orderNote`, "must be a string");
    addError(errors, hasFiniteNumber(order.discount, 0, 10_000_000), `${path}.discount`, "must be a non-negative number");
    addError(errors, hasFiniteNumber(order.serviceChargeRate, 0, 100), `${path}.serviceChargeRate`, "must be a number from 0 to 100");
    addError(errors, Array.isArray(order.payments), `${path}.payments`, "must be an array");
    if (Array.isArray(order.payments)) {
      validateEntityIds(order.payments, `${path}.payments`, errors);
      order.payments.forEach((payment, paymentIndex) => {
        const paymentPath = `${path}.payments[${paymentIndex}]`;
        addError(errors, isRecord(payment), paymentPath, "must be an object");
        if (!isRecord(payment)) return;
        rejectUnknownFields(payment, PAYMENT_FIELDS, paymentPath, errors);
        for (const field of ["id", "method"]) addError(errors, hasSafeText(payment[field], 300), `${paymentPath}.${field}`, "must be a non-empty string");
        addError(errors, hasFiniteNumber(payment.amount, 0.01, 100_000_000), `${paymentPath}.amount`, "must be a positive number");
        addError(errors, hasOptionalTimestamp(payment.timestamp) && payment.timestamp !== undefined, `${paymentPath}.timestamp`, "must be an ISO timestamp");
      });
    }
    for (const field of ["createdAt", "updatedAt"]) addError(errors, hasOptionalTimestamp(order[field]) && order[field] !== undefined, `${path}.${field}`, "must be an ISO timestamp");
    addError(errors, Array.isArray(order.history) && order.history.length > 0, `${path}.history`, "must be a non-empty array");
    if (Array.isArray(order.history)) order.history.forEach((entry, historyIndex) => {
      const historyPath = `${path}.history[${historyIndex}]`;
      addError(errors, isRecord(entry), historyPath, "must be an object");
      if (!isRecord(entry)) return;
      rejectUnknownFields(entry, HISTORY_FIELDS, historyPath, errors);
      addError(errors, ORDER_STATUSES.has(entry.status), `${historyPath}.status`, "is invalid");
      addError(errors, hasOptionalTimestamp(entry.at) && entry.at !== undefined, `${historyPath}.at`, "must be an ISO timestamp");
      addError(errors, hasSafeText(entry.by, 300), `${historyPath}.by`, "must be a non-empty string");
    });
  });

  if (Array.isArray(value.tickets)) value.tickets.forEach((ticket, index) => {
    const path = `state.tickets[${index}]`;
    addError(errors, isRecord(ticket), path, "must be an object");
    if (!isRecord(ticket)) return;
    rejectUnknownFields(ticket, TICKET_FIELDS, path, errors);
    for (const field of ["id", "orderId", "tableLabel", "waiter", "station"]) addError(errors, hasSafeText(ticket[field], 300), `${path}.${field}`, "must be a non-empty string");
    addError(errors, hasInteger(ticket.number, 1), `${path}.number`, "must be a positive integer");
    addError(errors, ORDER_TYPES.has(ticket.orderType), `${path}.orderType`, "is invalid");
    addError(errors, Array.isArray(ticket.itemIds) && ticket.itemIds.length > 0 && ticket.itemIds.every((id) => hasSafeText(id, 200)), `${path}.itemIds`, "must contain item IDs");
    addError(errors, TICKET_STATUSES.has(ticket.status), `${path}.status`, "is invalid");
    for (const field of ["sentAt", "startedAt", "readyAt"]) addError(errors, field === "sentAt" ? hasOptionalTimestamp(ticket[field]) && ticket[field] !== undefined : hasOptionalTimestamp(ticket[field]), `${path}.${field}`, "must be an ISO timestamp when present");
  });

  if (Array.isArray(value.inventory)) value.inventory.forEach((item, index) => {
    const path = `state.inventory[${index}]`;
    addError(errors, isRecord(item), path, "must be an object");
    if (!isRecord(item)) return;
    rejectUnknownFields(item, INVENTORY_FIELDS, path, errors);
    for (const field of ["id", "name", "unit", "supplier", "lastUpdated"]) addError(errors, hasSafeText(item[field], 500), `${path}.${field}`, "must be a non-empty string");
    for (const field of ["stock", "minimum", "cost"]) addError(errors, hasFiniteNumber(item[field], 0, 1_000_000_000), `${path}.${field}`, "must be a non-negative number");
    addError(errors, hasOptionalText(item.expiry, 100), `${path}.expiry`, "must be a string when present");
  });

  if (Array.isArray(value.stockTransactions)) value.stockTransactions.forEach((entry, index) => {
    const path = `state.stockTransactions[${index}]`;
    addError(errors, isRecord(entry), path, "must be an object");
    if (!isRecord(entry)) return;
    rejectUnknownFields(entry, STOCK_TRANSACTION_FIELDS, path, errors);
    for (const field of ["id", "inventoryId", "actor"]) addError(errors, hasSafeText(entry[field], 300), `${path}.${field}`, "must be a non-empty string");
    addError(errors, STOCK_TYPES.has(entry.type), `${path}.type`, "is invalid");
    addError(errors, hasFiniteNumber(entry.quantity, -1_000_000_000, 1_000_000_000) && entry.quantity !== 0, `${path}.quantity`, "must be a non-zero number");
    addError(errors, hasSafeString(entry.reason, 2_000), `${path}.reason`, "must be a string");
    addError(errors, hasOptionalTimestamp(entry.at) && entry.at !== undefined, `${path}.at`, "must be an ISO timestamp");
  });

  if (Array.isArray(value.employees)) value.employees.forEach((employee, index) => {
    const path = `state.employees[${index}]`;
    addError(errors, isRecord(employee), path, "must be an object");
    if (!isRecord(employee)) return;
    rejectUnknownFields(employee, EMPLOYEE_FIELDS, path, errors);
    for (const field of ["id", "name", "employeeId", "email"]) addError(errors, hasSafeText(employee[field], 320), `${path}.${field}`, "must be a non-empty string");
    addError(errors, hasSafeString(employee.phone, 100), `${path}.phone`, "must be a string");
    addError(errors, EMPLOYEE_ROLES.has(employee.role), `${path}.role`, "is invalid");
    addError(errors, typeof employee.active === "boolean" && typeof employee.onShift === "boolean", path, "must include boolean active and onShift fields");
    addError(errors, hasOptionalTimestamp(employee.shiftStartedAt), `${path}.shiftStartedAt`, "must be an ISO timestamp when present");
    addError(errors, hasInteger(employee.ordersHandled, 0), `${path}.ordersHandled`, "must be a non-negative integer");
    addError(errors, hasFiniteNumber(employee.salesHandled, 0), `${path}.salesHandled`, "must be a non-negative number");
    addError(errors, Array.isArray(employee.permissions) && employee.permissions.every((entry) => hasSafeText(entry, 200)), `${path}.permissions`, "must contain non-empty strings");
  });

  if (Array.isArray(value.customers)) value.customers.forEach((customer, index) => {
    const path = `state.customers[${index}]`;
    addError(errors, isRecord(customer), path, "must be an object");
    if (!isRecord(customer)) return;
    rejectUnknownFields(customer, CUSTOMER_FIELDS, path, errors);
    for (const field of ["id", "name", "phone"]) addError(errors, hasSafeText(customer[field], 320), `${path}.${field}`, "must be a non-empty string");
    for (const field of ["email", "favorite", "notes"]) addError(errors, hasSafeString(customer[field], field === "notes" ? 4_000 : 500), `${path}.${field}`, "must be a string");
    addError(errors, hasInteger(customer.visits, 0), `${path}.visits`, "must be a non-negative integer");
    addError(errors, hasFiniteNumber(customer.totalSpend, 0), `${path}.totalSpend`, "must be a non-negative number");
    addError(errors, hasInteger(customer.loyaltyPoints, 0), `${path}.loyaltyPoints`, "must be a non-negative integer");
  });

  if (Array.isArray(value.suppliers)) value.suppliers.forEach((supplier, index) => {
    const path = `state.suppliers[${index}]`;
    addError(errors, isRecord(supplier), path, "must be an object");
    if (!isRecord(supplier)) return;
    rejectUnknownFields(supplier, SUPPLIER_FIELDS, path, errors);
    for (const field of ["id", "name", "contact", "products", "lastOrder"]) addError(errors, hasSafeString(supplier[field], 1_000, field === "id" || field === "name"), `${path}.${field}`, "must be a valid string");
    addError(errors, hasFiniteNumber(supplier.outstanding, 0), `${path}.outstanding`, "must be a non-negative number");
  });

  if (Array.isArray(value.reservations)) value.reservations.forEach((reservation, index) => {
    const path = `state.reservations[${index}]`;
    addError(errors, isRecord(reservation), path, "must be an object");
    if (!isRecord(reservation)) return;
    rejectUnknownFields(reservation, RESERVATION_FIELDS, path, errors);
    for (const field of ["id", "customer", "phone", "date", "time"]) addError(errors, hasSafeText(reservation[field], 320), `${path}.${field}`, "must be a non-empty string");
    addError(errors, hasInteger(reservation.guests, 1, 10_000), `${path}.guests`, "must be a positive integer");
    addError(errors, hasOptionalText(reservation.tableId, 200), `${path}.tableId`, "must be a string when present");
    addError(errors, RESERVATION_STATUSES.has(reservation.status), `${path}.status`, "is invalid");
    addError(errors, hasSafeString(reservation.notes, 2_000), `${path}.notes`, "must be a string");
  });

  if (Array.isArray(value.audit)) value.audit.forEach((entry, index) => {
    const path = `state.audit[${index}]`;
    addError(errors, isRecord(entry), path, "must be an object");
    if (!isRecord(entry)) return;
    rejectUnknownFields(entry, AUDIT_FIELDS, path, errors);
    for (const field of ["id", "actor", "action", "detail"]) addError(errors, hasSafeText(entry[field], field === "detail" ? 4_000 : 500), `${path}.${field}`, "must be a non-empty string");
    addError(errors, hasOptionalTimestamp(entry.at) && entry.at !== undefined, `${path}.at`, "must be an ISO timestamp");
  });

  if (Array.isArray(value.notifications)) value.notifications.forEach((entry, index) => {
    const path = `state.notifications[${index}]`;
    addError(errors, isRecord(entry), path, "must be an object");
    if (!isRecord(entry)) return;
    rejectUnknownFields(entry, NOTIFICATION_FIELDS, path, errors);
    for (const field of ["id", "title", "body"]) addError(errors, hasSafeText(entry[field], field === "body" ? 2_000 : 500), `${path}.${field}`, "must be a non-empty string");
    addError(errors, hasOptionalTimestamp(entry.at) && entry.at !== undefined, `${path}.at`, "must be an ISO timestamp");
    addError(errors, NOTIFICATION_TONES.has(entry.tone), `${path}.tone`, "is invalid");
    addError(errors, typeof entry.read === "boolean", `${path}.read`, "must be a boolean");
  });

  if (errors.length === 0) {
    const menuTaxRates = new Map(value.menu.map((item) => [item.id, item.taxRate]));
    value.orders.forEach((order) => order.items.forEach((item) => {
      if (item.taxRate === undefined) item.taxRate = menuTaxRates.get(item.menuItemId) ?? value.settings.taxRate;
    }));

    const tableIds = new Set(value.tables.map((entry) => entry.id));
    const orderIds = new Set(value.orders.map((entry) => entry.id));
    const orderNumbers = new Set();
    const customerIds = new Set(value.customers.map((entry) => entry.id));
    const inventoryIds = new Set(value.inventory.map((entry) => entry.id));
    value.tables.forEach((table, index) => addError(errors, table.orderId === undefined || orderIds.has(table.orderId), `state.tables[${index}].orderId`, "must reference an existing order"));
    value.orders.forEach((order, index) => {
      addError(errors, !orderNumbers.has(order.number), `state.orders[${index}].number`, "must be unique");
      orderNumbers.add(order.number);
      addError(errors, order.tableId === undefined || tableIds.has(order.tableId), `state.orders[${index}].tableId`, "must reference an existing table");
      addError(errors, order.customerId === undefined || customerIds.has(order.customerId), `state.orders[${index}].customerId`, "must reference an existing customer");
      const paid = order.payments.reduce((sum, payment) => sum + payment.amount, 0);
      const total = validatedOrderTotal(order);
      const hasCancellation = order.cancelledAt !== undefined || order.cancellationReason !== undefined || order.cancelledBy !== undefined;
      const validCancellation = hasOptionalTimestamp(order.cancelledAt) && order.cancelledAt !== undefined &&
        hasSafeText(order.cancellationReason, 2_000) && hasSafeText(order.cancelledBy, 500);
      addError(errors, paid <= total + 0.01, `state.orders[${index}].payments`, "must not exceed the order total");
      addError(errors, !hasCancellation || (validCancellation && order.status === "Closed" && paid <= 0.01), `state.orders[${index}]`, "has an invalid cancellation record");
      if (order.status === "Bill Requested") addError(errors, paid + 0.01 < total, `state.orders[${index}].status`, "must retain a positive unpaid balance");
      if (order.status === "Paid") addError(errors, paid + 0.01 >= total, `state.orders[${index}].status`, "requires a settled balance");
      if (order.status === "Closed") {
        addError(errors, hasOptionalTimestamp(order.closedAt) && order.closedAt !== undefined, `state.orders[${index}].closedAt`, "is required for a closed order");
        addError(errors, paid + 0.01 >= total || validCancellation, `state.orders[${index}].status`, "requires settlement or a complete cancellation record");
      }
      if (["Bill Requested", "Paid"].includes(order.status) || (order.status === "Closed" && !validCancellation)) {
        addError(errors, order.items.length > 0 && order.items.every((item) => item.status === "Served"), `state.orders[${index}].items`, "must all be served before billing or settlement");
      }
      addError(errors, order.history.at(-1)?.status === order.status, `state.orders[${index}].history`, "must end with the current order status");
    });
    value.tables.forEach((table, index) => {
      if (table.status === "Available") addError(errors, table.orderId === undefined, `state.tables[${index}]`, "cannot be available while linked to an order");
      if (!table.orderId) return;
      const order = value.orders.find((entry) => entry.id === table.orderId);
      if (!order) return;
      const lifecycleTableStatuses = {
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
      addError(errors, order.tableId === table.id, `state.tables[${index}].orderId`, "must link back to the same table");
      addError(errors, table.guests === order.guestCount, `state.tables[${index}].guests`, "must match the linked order guest count");
      addError(errors, table.waiter === order.waiter, `state.tables[${index}].waiter`, "must match the linked order waiter");
      addError(errors, (lifecycleTableStatuses[order.status] ?? []).includes(table.status), `state.tables[${index}].status`, "must match the linked order lifecycle");
    });
    value.tickets.forEach((ticket, index) => {
      const order = value.orders.find((entry) => entry.id === ticket.orderId);
      addError(errors, Boolean(order), `state.tickets[${index}].orderId`, "must reference an existing order");
      const itemIds = new Set(order?.items.map((entry) => entry.id) ?? []);
      ticket.itemIds.forEach((itemId, itemIndex) => addError(errors, itemIds.has(itemId), `state.tickets[${index}].itemIds[${itemIndex}]`, "must reference an item on the ticket order"));
      if (order) {
        const ticketItems = order.items.filter((item) => ticket.itemIds.includes(item.id));
        addError(errors, ticket.tableLabel === order.tableId && ticket.orderType === order.type && ticket.waiter === order.waiter,
          `state.tickets[${index}]`, "must match its linked order identity");
        addError(errors, ticketItems.length === ticket.itemIds.length && ticketItems.every((item) => item.station === ticket.station),
          `state.tickets[${index}].station`, "must match every routed item");
        addError(errors, ticketItems.every((item) => item.status === ticket.status),
          `state.tickets[${index}].status`, "must match every routed item status");
      }
    });
    const ticketBatchError = kitchenTicketBatchIntegrityError(value.tickets);
    addError(errors, ticketBatchError === null, "state.tickets", ticketBatchError ?? "must use consistent KOT batches");
    const ticketedItems = new Set();
    value.tickets.forEach((ticket, ticketIndex) => ticket.itemIds.forEach((itemId, itemIndex) => {
      addError(errors, !ticketedItems.has(itemId), `state.tickets[${ticketIndex}].itemIds[${itemIndex}]`, "must not be routed to more than one ticket");
      ticketedItems.add(itemId);
    }));
    value.stockTransactions.forEach((entry, index) => addError(errors, inventoryIds.has(entry.inventoryId), `state.stockTransactions[${index}].inventoryId`, "must reference an inventory item"));
    value.reservations.forEach((entry, index) => addError(errors, entry.tableId === undefined || tableIds.has(entry.tableId), `state.reservations[${index}].tableId`, "must reference an existing table"));
  }

  return errors.length === 0 ? { ok: true, value } : { ok: false, errors };
}

export function validateStateEnvelope(value, expectedVersion) {
  if (!isRecord(value)) {
    return { ok: false, errors: ["request body must be a JSON object"] };
  }

  const unknownFields = Object.keys(value).filter(
    (field) => !ALLOWED_ENVELOPE_FIELDS.has(field),
  );
  const errors = unknownFields.map(
    (field) => `request body contains unsupported field: ${field}`,
  );

  let stateBytes;
  try {
    stateBytes = jsonByteLength(value.state);
  } catch {
    return { ok: false, errors: ["state must be JSON serializable"] };
  }
  if (stateBytes > MAX_STATE_BYTES) {
    return {
      ok: false,
      tooLarge: true,
      errors: [`state exceeds the ${MAX_STATE_BYTES} byte limit`],
    };
  }

  const stateResult = validateRestaurantState(value.state, expectedVersion);
  if (!stateResult.ok) errors.push(...stateResult.errors);

  if (!Number.isInteger(value.expectedRevision) || value.expectedRevision < 1) {
    errors.push("expectedRevision must be a positive integer");
  }

  if (errors.length > 0 || !stateResult.ok) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      state: stateResult.value,
      expectedRevision: value.expectedRevision,
      stateBytes,
    },
  };
}

export function isLocalDevelopmentRequest(request) {
  let hostname;
  try {
    hostname = new URL(request.url).hostname.toLowerCase();
  } catch {
    return false;
  }

  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "127.0.0.1" ||
    hostname === "::1"
  );
}

export function authenticateStateRequest(request) {
  const userId = request.headers
    .get("oai-authenticated-user-id")
    ?.trim();
  const email = request.headers
    .get("oai-authenticated-user-email")
    ?.trim();

  if (userId || email) {
    if (!hasSafeText(userId, 512) || !hasSafeText(email, 320) || !email.includes("@")) {
      return {
        ok: false,
        status: 401,
        error:
          "Both forwarded authenticated-user headers must be present and valid.",
      };
    }

    return {
      ok: true,
      user: { userId, email, authMode: FORWARDED_AUTH_MODE },
    };
  }

  if (isLocalDevelopmentRequest(request)) {
    return {
      ok: true,
      user: {
        userId: "local-development-user",
        email: "local-development@restaurant.invalid",
        authMode: LOCAL_AUTH_MODE,
      },
    };
  }

  return {
    ok: false,
    status: 401,
    error: "An authenticated ChatGPT user is required.",
  };
}
