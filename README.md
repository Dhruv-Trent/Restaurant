# Restaurant

Restaurant is one connected operations system for a manager, front-of-house team, cashier, and kitchen. It is designed for desktop, tablet, mobile, touch POS, and always-on kitchen displays.

## Workspaces

- `/manager` - live dashboard, orders, tables, menu, inventory, suppliers, waste, guests, reservations, loyalty, team, reports, exports, settings, and opening/closing controls.
- `/pos` - touch-first table ordering, modifiers, notes, KOT routing, billing, discounts, split payments, receipts, and table cleaning.
- `/kitchen` - station-filtered New, Preparing, and Ready ticket lanes with timers, allergens, notes, and immediate status propagation.

The workspace buttons keep each role's main workflow a few taps away. All workspaces read and update the same restaurant state.

## Data and access

- Structured restaurant data persists in Cloudflare D1 through `/api/state`.
- A private Sites deployment supplies the authenticated user identity to the server.
- The first authenticated production user becomes the Restaurant owner; later authorized visitors are resolved against active employee email addresses.
- Each role receives only the data it needs, and the server enforces coupled order, payment, table, and kitchen-ticket transitions instead of trusting the browser.
- Updates use optimistic revisions, immutable database audit events, append-only financial history, app activity logs, and automatic retry.
- If the connection drops, pending changes are protected in employee-scoped local recovery until they can sync again.
- Completed orders and older inventory-ledger rows move into immutable D1 archives, keeping the live operations snapshot fast and below its safety limit without discarding history.
- Payment card details are never collected or stored.

## Local development

Requires Node.js 22.13 or newer.

```bash
npm install
npm run dev
```

Local requests use a clearly labeled localhost-only development identity. Production rejects missing authentication headers.

## Verification

```bash
npm run lint
npm test
```

`npm test` builds the production worker and checks the manager/POS/kitchen routes, product metadata, D1 state validation, authentication rules, and payload limits.

## Database changes

The source schema lives in `db/schema.ts`. Generate migrations with:

```bash
npm run db:generate
```

Sites and Drizzle both use the root `drizzle/` directory, so generated and deployed migrations cannot drift apart.
