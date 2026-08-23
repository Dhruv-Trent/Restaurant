import assert from "node:assert/strict";
import test from "node:test";

import {
  FORWARDED_AUTH_MODE,
  LOCAL_AUTH_MODE,
  MAX_STATE_BYTES,
  authenticateStateRequest,
  newKitchenTicketNumberingError,
  orderItemMatchesAvailableMenu,
  validateStateEnvelope,
} from "../lib/state-validation.mjs";

function state(overrides = {}) {
  return {
    version: 1,
    settings: {
      name: "Restaurant",
      address: "42 Market Street",
      phone: "+91 79 4000 2026",
      email: "hello@restaurant.test",
      currency: "INR",
      locale: "en-IN",
      timezone: "Asia/Kolkata",
      taxName: "GST",
      taxRate: 5,
      serviceChargeRate: 5,
      receiptFooter: "Thank you",
      openingHours: "11:00 AM - 11:00 PM",
      orderPrefix: "ORD-2026",
      discountApprovalThreshold: 10,
      lateTicketMinutes: 15,
      businessDayOpen: true,
    },
    categories: [],
    menu: [],
    tables: [],
    orders: [],
    tickets: [],
    inventory: [],
    stockTransactions: [],
    employees: [],
    customers: [],
    suppliers: [],
    reservations: [],
    audit: [],
    notifications: [],
    ...overrides,
  };
}

test("accepts a correctly versioned restaurant state envelope", () => {
  const result = validateStateEnvelope(
    { state: state({ version: 42 }), expectedRevision: 3 },
    1,
  );

  assert.equal(result.ok, true);
  assert.equal(result.value.state.version, 42);
  assert.equal(result.value.expectedRevision, 3);
  assert.ok(result.value.stateBytes > 0);
});

test("rejects an invalid state version and malformed collections", () => {
  const result = validateStateEnvelope(
    { state: state({ version: 0, menu: {} }), expectedRevision: 1 },
    1,
  );

  assert.equal(result.ok, false);
  assert.match(result.errors.join("\n"), /state\.version must be an integer/);
  assert.match(result.errors.join("\n"), /state\.menu must be an array/);
});

test("rejects unsupported envelope fields and oversized state", () => {
  const unsupported = validateStateEnvelope(
    { state: state(), expectedRevision: 1, overwriteEverything: true },
    1,
  );
  const oversized = validateStateEnvelope(
    {
      state: state({
        audit: [{ id: "large-audit", detail: "x".repeat(MAX_STATE_BYTES) }],
      }),
      expectedRevision: 1,
    },
    1,
  );

  assert.equal(unsupported.ok, false);
  assert.match(unsupported.errors.join("\n"), /unsupported field/);
  assert.equal(oversized.ok, false);
  assert.equal(oversized.tooLarge, true);
});

test("rejects unknown persisted state and nested entity fields", () => {
  const topLevel = validateStateEnvelope(
    { state: state({ junk: "x" }), expectedRevision: 1 },
    1,
  );
  const nested = validateStateEnvelope(
    {
      state: state({
        menu: [{
          id: "m1", name: "Tea", description: "Hot tea", category: "Drinks", price: 50,
          taxRate: 5, prepMinutes: 2, availability: "Available", dietary: "Vegan", spicy: 0,
          allergens: [], station: "Bar", modifiers: [], junk: "x",
        }],
      }),
      expectedRevision: 1,
    },
    1,
  );

  assert.equal(topLevel.ok, false);
  assert.match(topLevel.errors.join("\n"), /state\.junk is not supported/);
  assert.equal(nested.ok, false);
  assert.match(nested.errors.join("\n"), /state\.menu\[0\]\.junk is not supported/);
});

test("requires unique modifier IDs in menu definitions and order lines", () => {
  const modifier = { id: "extra", name: "Extra", price: 20 };
  const menuItem = {
    id: "m1", name: "Tea", description: "Hot tea", category: "Drinks", price: 50,
    taxRate: 5, prepMinutes: 2, availability: "Available", dietary: "Vegan", spicy: 0,
    allergens: [], station: "Bar", modifiers: [modifier],
  };
  const duplicateMenuModifier = validateStateEnvelope(
    { state: state({ menu: [{ ...menuItem, modifiers: [modifier, modifier] }] }), expectedRevision: 1 },
    1,
  );
  const duplicateOrderModifier = validateStateEnvelope(
    {
      state: state({
        menu: [menuItem],
        orders: [{
          id: "o1", number: "ORD-000001", type: "DINE IN", waiter: "Ravi Mehta",
          guestCount: 1, status: "Created", orderNote: "", discount: 0, serviceChargeRate: 5,
          payments: [], createdAt: "2026-08-22T12:00:00.000Z", updatedAt: "2026-08-22T12:00:00.000Z",
          history: [{ status: "Created", at: "2026-08-22T12:00:00.000Z", by: "Ravi Mehta" }],
          items: [{
            id: "i1", menuItemId: "m1", name: "Tea", originalPrice: 50, taxRate: 5,
            quantity: 1, modifiers: [modifier, modifier], notes: "", allergens: [], station: "Bar", status: "Draft",
          }],
        }],
      }),
      expectedRevision: 1,
    },
    1,
  );

  assert.equal(duplicateMenuModifier.ok, false);
  assert.match(duplicateMenuModifier.errors.join("\n"), /state\.menu\[0\]\.modifiers\[1\]\.id must be unique/);
  assert.equal(duplicateOrderModifier.ok, false);
  assert.match(duplicateOrderModifier.errors.join("\n"), /state\.orders\[0\]\.items\[0\]\.modifiers\[1\]\.id must be unique/);
});

test("accepts order snapshots only for available menu items with valid unique modifiers", () => {
  const modifier = { id: "oat", name: "Oat milk", price: 30 };
  const menuItem = {
    id: "m1", name: "Coffee", description: "Fresh coffee", category: "Drinks", price: 120,
    taxRate: 5, prepMinutes: 3, availability: "Available", dietary: "Vegan", spicy: 0,
    allergens: [], station: "Bar", modifiers: [modifier],
  };
  const orderItem = {
    id: "i1", menuItemId: "m1", name: "Coffee", originalPrice: 120, taxRate: 5,
    quantity: 1, modifiers: [modifier], notes: "", allergens: [], station: "Bar", status: "Draft",
  };

  assert.equal(orderItemMatchesAvailableMenu(orderItem, [menuItem]), true);
  assert.equal(orderItemMatchesAvailableMenu(orderItem, [{ ...menuItem, availability: "Sold Out" }]), false);
  assert.equal(orderItemMatchesAvailableMenu({ ...orderItem, modifiers: [modifier, modifier] }, [menuItem]), false);
  assert.equal(orderItemMatchesAvailableMenu({ ...orderItem, modifiers: [{ ...modifier, price: 1 }] }, [menuItem]), false);
});

test("allocates coalesced KOT batches sequentially without number reuse or batch splitting", () => {
  const ticket = (overrides = {}) => ({
    id: "ticket", number: 148, orderId: "o1", tableLabel: "T01", orderType: "DINE IN",
    waiter: "Ravi Mehta", station: "Bar", itemIds: ["i1"], status: "New",
    sentAt: "2026-08-22T12:00:00.000Z", ...overrides,
  });
  const current = [ticket({ id: "prior", number: 147, sentAt: "2026-08-22T11:00:00.000Z" })];
  const legitimateCoalesced = [
    ticket({ id: "148-bar" }),
    ticket({ id: "148-grill", station: "Grill", itemIds: ["i2"] }),
    ticket({ id: "149-bar", number: 149, orderId: "o2", tableLabel: "T02", itemIds: ["i3"], sentAt: "2026-08-22T12:01:00.000Z" }),
  ];

  assert.equal(newKitchenTicketNumberingError(current, legitimateCoalesced), null);
  assert.match(newKitchenTicketNumberingError(current, [
    ticket({ id: "reuse-1" }),
    ticket({ id: "reuse-2", orderId: "o2", tableLabel: "T02", itemIds: ["i2"] }),
  ]), /cannot be reused/);
  assert.match(newKitchenTicketNumberingError(current, [
    ticket({ id: "split-1" }),
    ticket({ id: "split-2", number: 149, station: "Grill", itemIds: ["i2"] }),
  ]), /cannot be split/);
  assert.match(newKitchenTicketNumberingError(current, [
    ticket({ id: "station-1" }),
    ticket({ id: "station-2", itemIds: ["i2"] }),
  ]), /one ticket per station/);
  assert.match(newKitchenTicketNumberingError(current, [ticket({ number: 149 })]), /sequentially/);
});

test("rejects duplicate payment identities within an order", () => {
  const createdAt = "2026-08-22T18:00:00+05:30";
  const result = validateStateEnvelope({
    expectedRevision: 1,
    state: state({
      tables: [{
        id: "T01", name: "Table 1", area: "Restaurant Hall", seats: 4,
        status: "Payment Pending", guests: 2, waiter: "Asha Shah", orderId: "order-1", occupiedAt: createdAt,
      }],
      orders: [{
        id: "order-1", number: "ORD-000001", type: "DINE IN", tableId: "T01", waiter: "Asha Shah",
        guestCount: 2, status: "Bill Requested", orderNote: "", discount: 0, serviceChargeRate: 0,
        items: [{
          id: "item-1", menuItemId: "menu-1", name: "Dinner", originalPrice: 100, taxRate: 0,
          quantity: 1, modifiers: [], notes: "", allergens: [], station: "Main Kitchen", status: "Served",
        }],
        payments: [
          { id: "payment-1", method: "Card", amount: 10, timestamp: createdAt },
          { id: "payment-1", method: "Cash", amount: 10, timestamp: createdAt },
        ],
        createdAt, updatedAt: createdAt,
        history: [
          { status: "Created", at: createdAt, by: "Asha Shah" },
          { status: "Bill Requested", at: createdAt, by: "Asha Shah" },
        ],
      }],
    }),
  }, 1);

  assert.equal(result.ok, false);
  assert.match(result.errors.join("\n"), /state\.orders\[0\]\.payments\[1\]\.id must be unique/);
});

test("uses forwarded user identity when both authentication headers exist", () => {
  const request = new Request("https://restaurant.example/api/state", {
    headers: {
      "oai-authenticated-user-id": "user-123",
      "oai-authenticated-user-email": "chef@example.com",
    },
  });

  const result = authenticateStateRequest(request);
  assert.equal(result.ok, true);
  assert.equal(result.user.userId, "user-123");
  assert.equal(result.user.authMode, FORWARDED_AUTH_MODE);
});

test("allows a clearly marked auth fallback only on local development hosts", () => {
  const local = authenticateStateRequest(
    new Request("http://localhost:3000/api/state"),
  );
  const deployed = authenticateStateRequest(
    new Request("https://restaurant.example/api/state"),
  );

  assert.equal(local.ok, true);
  assert.equal(local.user.authMode, LOCAL_AUTH_MODE);
  assert.equal(deployed.ok, false);
  assert.equal(deployed.status, 401);
});

test("rejects partial forwarded authentication even on localhost", () => {
  const result = authenticateStateRequest(
    new Request("http://localhost:3000/api/state", {
      headers: { "oai-authenticated-user-id": "user-123" },
    }),
  );

  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
});
