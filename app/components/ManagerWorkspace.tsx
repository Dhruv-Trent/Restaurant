"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type {
  Availability,
  Employee,
  MenuItem,
  OrderStatus,
  Reservation,
  RestaurantState,
  RestaurantTable,
  StockTransaction,
  WorkspaceProps,
} from "../types";
import {
  elapsedMinutes,
  formatCurrency,
  makeId,
  nowIso,
  orderSubtotal,
  orderTotal,
} from "../utils";
import styles from "./ManagerWorkspace.module.css";

type Section =
  | "overview"
  | "orders"
  | "tables"
  | "menu"
  | "inventory"
  | "customers"
  | "team"
  | "reports"
  | "settings";

type ConfirmState = {
  title: string;
  body: string;
  actionLabel: string;
  danger?: boolean;
  onConfirm: () => void;
};

const NAV: { id: Section; label: string; icon: string; hint: string }[] = [
  { id: "overview", label: "Overview", icon: "⌂", hint: "Live service" },
  { id: "orders", label: "Orders", icon: "▤", hint: "Tickets & payment" },
  { id: "tables", label: "Tables", icon: "▦", hint: "Floor plan" },
  { id: "menu", label: "Menu", icon: "◫", hint: "Items & pricing" },
  { id: "inventory", label: "Inventory", icon: "◇", hint: "Stock & supply" },
  { id: "customers", label: "Guests", icon: "◎", hint: "CRM & bookings" },
  { id: "team", label: "Team", icon: "◉", hint: "People & shifts" },
  { id: "reports", label: "Reports", icon: "↗", hint: "Performance" },
  { id: "settings", label: "Settings", icon: "⚙", hint: "Restaurant setup" },
];

const MANAGER_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  Created: [],
  "Sent to Kitchen": [],
  Accepted: [],
  Preparing: [],
  Ready: ["Served"],
  Served: ["Bill Requested"],
  "Bill Requested": ["Paid"],
  Paid: ["Closed"],
  Closed: [],
};

const EMPLOYEE_ROLES: Employee["role"][] = [
  "Owner",
  "Manager",
  "Supervisor",
  "Cashier",
  "Waiter",
  "Kitchen Manager",
  "Cook",
  "Bartender",
];

const DEFAULT_ROLE_PERMISSIONS: Record<Employee["role"], string[]> = {
  Owner: ["all"],
  Manager: ["all"],
  Supervisor: ["operations:manage"],
  Cashier: ["orders:create", "orders:edit", "kot:send", "payments:accept", "receipt:print"],
  Waiter: ["orders:create", "orders:edit", "kot:send"],
  "Kitchen Manager": ["kitchen:update", "menu:availability", "waste:create"],
  Cook: ["kitchen:update"],
  Bartender: ["kitchen:update"],
};

const AVAILABILITY: Availability[] = [
  "Available",
  "Sold Out",
  "Temporarily unavailable",
];

function zonedDateParts(timestamp: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(timestamp);
  const values = Object.fromEntries(parts.map((part) => [part.type, Number(part.value)]));
  return { year: values.year, month: values.month, day: values.day, hour: values.hour, minute: values.minute, second: values.second };
}

function reportCalendarCutoff(days: number, timeZone: string, currentTimestamp: number) {
  const current = zonedDateParts(currentTimestamp, timeZone);
  const calendarDay = new Date(Date.UTC(current.year, current.month - 1, current.day - Math.max(0, days - 1)));
  const targetWallClock = Date.UTC(calendarDay.getUTCFullYear(), calendarDay.getUTCMonth(), calendarDay.getUTCDate());
  let utcGuess = targetWallClock;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const represented = zonedDateParts(utcGuess, timeZone);
    const representedWallClock = Date.UTC(
      represented.year,
      represented.month - 1,
      represented.day,
      represented.hour,
      represented.minute,
      represented.second,
    );
    utcGuess = targetWallClock - (representedWallClock - utcGuess);
  }
  return utcGuess;
}

const TABLE_TONES: Record<string, string> = {
  Available: "positive",
  Occupied: "info",
  Ordered: "info",
  "Food Preparing": "warning",
  "Food Ready": "positive",
  "Bill Requested": "purple",
  "Payment Pending": "purple",
  Paid: "positive",
  "Needs Cleaning": "danger",
};

const STATUS_TONES: Record<string, string> = {
  Created: "neutral",
  "Sent to Kitchen": "info",
  Accepted: "info",
  Preparing: "warning",
  Ready: "positive",
  Served: "positive",
  "Bill Requested": "purple",
  Paid: "positive",
  Closed: "neutral",
  Reserved: "info",
  Arrived: "warning",
  Seated: "positive",
  Cancelled: "danger",
  "No-show": "danger",
};

function initials(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function shortTime(iso?: string) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function shortDate(iso?: string) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

function appendAudit(
  state: RestaurantState,
  actor: string,
  action: string,
  detail: string,
) {
  return {
    ...state,
    audit: [
      { id: makeId("audit"), at: nowIso(), actor, action, detail },
      ...state.audit,
    ],
  };
}

function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className={`${styles.badge} ${styles[`tone_${tone}`] ?? ""}`}>{children}</span>;
}

function EmptyState({ icon, title, text }: { icon: string; title: string; text: string }) {
  return (
    <div className={styles.emptyState}>
      <span aria-hidden="true">{icon}</span>
      <strong>{title}</strong>
      <p>{text}</p>
    </div>
  );
}

function Modal({
  title,
  eyebrow,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  eyebrow?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const dialog = dialogRef.current;

    if (!dialog) return;

    const getFocusableElements = () => Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((element) => element.getAttribute("aria-hidden") !== "true");

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab") return;

      const focusableElements = getFocusableElements();
      if (focusableElements.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      const activeElement = document.activeElement;

      if (event.shiftKey && (activeElement === firstElement || !dialog.contains(activeElement))) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && (activeElement === lastElement || !dialog.contains(activeElement))) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    closeButtonRef.current?.focus();
    document.addEventListener("keydown", handleKeyDown, true);

    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, []);

  return (
    <div className={styles.modalBackdrop} role="presentation">
      <section
        ref={dialogRef}
        className={`${styles.modal} ${wide ? styles.modalWide : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className={styles.modalHeader}>
          <div>
            {eyebrow ? <p className={styles.eyebrow}>{eyebrow}</p> : null}
            <h2 id={titleId}>{title}</h2>
          </div>
          <button ref={closeButtonRef} className={styles.closeButton} type="button" onClick={onClose} aria-label="Close dialog">
            ×
          </button>
        </header>
        <div className={styles.modalBody}>{children}</div>
      </section>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
  full = false,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  full?: boolean;
}) {
  return (
    <label className={`${styles.field} ${full ? styles.fieldFull : ""}`}>
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

function KpiCard({
  label,
  value,
  note,
  icon,
  tone,
}: {
  label: string;
  value: string;
  note: string;
  icon: string;
  tone: string;
}) {
  return (
    <article className={styles.kpiCard}>
      <div className={`${styles.kpiIcon} ${styles[`toneBg_${tone}`] ?? ""}`} aria-hidden="true">
        {icon}
      </div>
      <div className={styles.kpiCopy}>
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{note}</small>
      </div>
    </article>
  );
}

export default function ManagerWorkspace({
  state,
  actor: authenticatedActor,
  updateState,
  switchWorkspace,
  notify,
}: WorkspaceProps) {
  const [section, setSection] = useState<Section>("overview");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [orderSearch, setOrderSearch] = useState("");
  const [orderFilter, setOrderFilter] = useState("Active");
  const [selectedOrder, setSelectedOrder] = useState<string | null>(null);
  const [cancelOrderId, setCancelOrderId] = useState<string | null>(null);
  const [tableArea, setTableArea] = useState("All areas");
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [menuSearch, setMenuSearch] = useState("");
  const [menuCategory, setMenuCategory] = useState("All categories");
  const [menuEditor, setMenuEditor] = useState<string | "new" | null>(null);
  const [inventoryView, setInventoryView] = useState<"stock" | "suppliers" | "waste">("stock");
  const [inventorySearch, setInventorySearch] = useState("");
  const [stockEditor, setStockEditor] = useState<string | null>(null);
  const [supplierEditor, setSupplierEditor] = useState<string | "new" | null>(null);
  const [guestView, setGuestView] = useState<"customers" | "reservations">("customers");
  const [guestSearch, setGuestSearch] = useState("");
  const [loyaltyEditor, setLoyaltyEditor] = useState<string | null>(null);
  const [reservationEditor, setReservationEditor] = useState<string | "new" | null>(null);
  const [teamSearch, setTeamSearch] = useState("");
  const [employeeEditor, setEmployeeEditor] = useState<"new" | null>(null);
  const [reportRange, setReportRange] = useState("all");
  const [reportCutoff, setReportCutoff] = useState<number | null>(null);

  const actor = authenticatedActor.displayName;

  const currentSection = NAV.find((item) => item.id === section) ?? NAV[0];
  const unreadCount = state.notifications.filter((item) => !item.read).length;
  const activeOrders = state.orders.filter((order) => !["Paid", "Closed"].includes(order.status));
  const occupiedTables = state.tables.filter((table) => table.status !== "Available").length;
  const lowStock = state.inventory.filter((item) => item.stock <= item.minimum);
  const grossSales = state.orders.reduce((sum, order) => sum + orderTotal(order, state), 0);
  const collected = state.orders.reduce(
    (sum, order) => sum + order.payments.reduce((paid, payment) => paid + payment.amount, 0),
    0,
  );
  const avgTicket = state.orders.length ? grossSales / state.orders.length : 0;

  const filteredOrders = useMemo(() => {
    const query = orderSearch.trim().toLowerCase();
    return state.orders.filter((order) => {
      const matchesSearch = [
        order.number,
        order.customerName,
        order.waiter,
        order.tableId,
        order.type,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
      const matchesFilter =
        orderFilter === "All" ||
        (orderFilter === "Active" && !["Paid", "Closed"].includes(order.status)) ||
        (orderFilter === "Kitchen" && ["Sent to Kitchen", "Accepted", "Preparing", "Ready"].includes(order.status)) ||
        (orderFilter === "Payment" && ["Served", "Bill Requested"].includes(order.status)) ||
        (orderFilter === "Closed" && ["Paid", "Closed"].includes(order.status));
      return matchesSearch && matchesFilter;
    });
  }, [state.orders, orderSearch, orderFilter]);

  const filteredMenu = useMemo(() => {
    const query = menuSearch.trim().toLowerCase();
    return state.menu.filter(
      (item) =>
        (menuCategory === "All categories" || item.category === menuCategory) &&
        [item.name, item.description, item.category, item.station].some((value) =>
          value.toLowerCase().includes(query),
        ),
    );
  }, [state.menu, menuSearch, menuCategory]);

  const reportOrders = useMemo(() => {
    const settled = state.orders.filter((order) => {
      const paid = order.payments.reduce((sum, payment) => sum + payment.amount, 0);
      return ["Paid", "Closed"].includes(order.status) && paid + 0.01 >= orderTotal(order, state);
    });
    if (reportRange === "all" || reportCutoff === null) return settled;
    return settled.filter((order) => new Date(order.createdAt).getTime() >= reportCutoff);
  }, [state, reportRange, reportCutoff]);

  const chooseReportRange = (range: string) => {
    setReportRange(range);
    setReportCutoff(range === "all" ? null : reportCalendarCutoff(Number(range), state.settings.timezone, Date.parse(nowIso())));
  };

  const managerTransitionsFor = (order: RestaurantState["orders"][number]) => {
    const transitions = MANAGER_ORDER_TRANSITIONS[order.status];
    if (order.status === "Ready") {
      const allReady = order.items.length > 0 && order.items.every((item) => item.status === "Ready" || item.status === "Served");
      return allReady ? transitions : [];
    }
    if (order.status === "Served") {
      const allServed = order.items.length > 0 && order.items.every((item) => item.status === "Served");
      return allServed ? transitions : [];
    }
    if (order.status === "Bill Requested") {
      const paid = order.payments.reduce((sum, payment) => sum + payment.amount, 0);
      return paid + 0.01 >= orderTotal(order, state) ? transitions : [];
    }
    return transitions;
  };

  const renderOrderStatusControl = (
    order: RestaurantState["orders"][number],
    className: string,
  ) => {
    const transitions = managerTransitionsFor(order);
    const lockedHint = order.status === "Bill Requested"
      ? "Settle the remaining balance in POS before marking this order paid."
      : ["Created", "Sent to Kitchen", "Accepted", "Preparing"].includes(order.status)
        ? "This stage is controlled by POS or Kitchen."
        : "No further manager transition is available.";
    return (
      <select
        className={className}
        value={order.status}
        disabled={!transitions.length}
        title={transitions.length ? "Move to the next valid stage" : lockedHint}
        onChange={(event) => updateOrderStatus(order.id, event.target.value as OrderStatus)}
        aria-label={`Status for ${order.number}`}
      >
        <option value={order.status}>{order.status}</option>
        {transitions.map((status) => <option key={status} value={status}>Move to {status}</option>)}
      </select>
    );
  };

  const canCancelOrder = (order: RestaurantState["orders"][number]) =>
    !["Paid", "Closed"].includes(order.status) &&
    order.payments.reduce((sum, payment) => sum + payment.amount, 0) <= 0.01;

  const updateOrderStatus = (orderId: string, status: OrderStatus) => {
    const order = state.orders.find((item) => item.id === orderId);
    if (!order || order.status === status) return;
    if (!managerTransitionsFor(order).includes(status)) {
      notify(`${order.number} cannot move from ${order.status} to ${status}.`, "warning");
      return;
    }
    const paid = order.payments.reduce((sum, payment) => sum + payment.amount, 0);
    if (status === "Paid" && paid + 0.01 < orderTotal(order, state)) {
      notify(`${order.number} still has an unpaid balance.`, "warning");
      return;
    }
    if (status === "Closed" && order.status !== "Paid") {
      notify(`${order.number} must be paid before it can close.`, "warning");
      return;
    }
    updateState(
      (current) => {
        const liveOrder = current.orders.find((item) => item.id === orderId);
        if (!liveOrder || !MANAGER_ORDER_TRANSITIONS[liveOrder.status].includes(status)) return current;
        if (status === "Served" && (liveOrder.items.length === 0 || liveOrder.items.some((item) => item.status !== "Ready" && item.status !== "Served"))) return current;
        if (status === "Bill Requested" && (liveOrder.items.length === 0 || liveOrder.items.some((item) => item.status !== "Served"))) return current;
        const livePaid = liveOrder.payments.reduce((sum, payment) => sum + payment.amount, 0);
        if (status === "Paid" && livePaid + 0.01 < orderTotal(liveOrder, current)) return current;
        if (status === "Closed" && liveOrder.status !== "Paid") return current;
        const now = nowIso();
        let tables = current.tables;
        if (liveOrder.tableId) {
          tables = current.tables.map((table) => {
            if (table.id !== liveOrder.tableId || table.orderId !== liveOrder.id) return table;
            if (status === "Served") return { ...table, status: "Occupied" };
            if (status === "Bill Requested") return { ...table, status: "Bill Requested" };
            if (status === "Paid") return { ...table, status: "Paid" };
            if (status === "Closed") return { ...table, status: "Needs Cleaning" };
            return table;
          });
        }
        const next = {
          ...current,
          tables,
          tickets: status === "Served"
            ? current.tickets.map((ticket) => ticket.orderId === orderId && ticket.status === "Ready" ? { ...ticket, status: "Served" as const } : ticket)
            : current.tickets,
          orders: current.orders.map((item) =>
            item.id === orderId
              ? {
                  ...item,
                  status,
                  items: status === "Served"
                    ? item.items.map((orderItem) => orderItem.status === "Ready" ? { ...orderItem, status: "Served" as const } : orderItem)
                    : item.items,
                  updatedAt: now,
                  closedAt: status === "Closed" ? now : item.closedAt,
                  history: [...item.history, { status, at: now, by: actor }],
                }
              : item,
          ),
        };
        return appendAudit(next, actor, "Order status changed", `${liveOrder.number} · ${liveOrder.status} → ${status}`);
      },
      `${order.number} is now ${status.toLowerCase()}.`,
    );
    notify(`${order.number} moved to ${status}.`, "success");
  };

  const saveTable = (event: FormEvent<HTMLFormElement>, table: RestaurantTable) => {
    event.preventDefault();
    if (table.orderId) {
      notify(`${table.name} is controlled by its linked order.`, "warning");
      return;
    }
    const form = new FormData(event.currentTarget);
    const status = String(form.get("status")) as RestaurantTable["status"];
    const guests = Math.max(0, Number(form.get("guests")) || 0);
    const waiter = String(form.get("waiter"));
    updateState(
      (current) => {
        const liveTable = current.tables.find((item) => item.id === table.id);
        if (!liveTable || liveTable.orderId) return current;
        const next = {
          ...current,
          tables: current.tables.map((item) =>
            item.id === table.id
              ? {
                  ...item,
                  status,
                  guests: status === "Available" ? 0 : guests,
                  waiter: status === "Available" ? "" : waiter,
                  occupiedAt:
                    status === "Available"
                      ? undefined
                      : item.occupiedAt ?? nowIso(),
                  orderId: status === "Available" ? undefined : item.orderId,
                }
              : item,
          ),
        };
        return appendAudit(next, actor, "Table updated", `${table.name} · ${status} · ${guests} guests`);
      },
      `${table.name} updated.`,
    );
    notify(`${table.name} updated.`, "success");
    setSelectedTable(null);
  };

  const cancelUnpaidOrder = (event: FormEvent<HTMLFormElement>, orderId: string) => {
    event.preventDefault();
    const order = state.orders.find((item) => item.id === orderId);
    if (!order) return;
    const reason = String(new FormData(event.currentTarget).get("reason")).trim();
    const paid = order.payments.reduce((sum, payment) => sum + payment.amount, 0);
    if (!reason) {
      notify("A cancellation reason is required.", "warning");
      return;
    }
    if (paid > 0.01 || order.status === "Paid" || order.status === "Closed") {
      notify(`${order.number} cannot be voided because it is paid or already closed.`, "warning");
      return;
    }

    const now = nowIso();
    updateState((current) => {
      const liveOrder = current.orders.find((item) => item.id === orderId);
      if (!liveOrder) return current;
      const livePaid = liveOrder.payments.reduce((sum, payment) => sum + payment.amount, 0);
      if (livePaid > 0.01 || liveOrder.status === "Paid" || liveOrder.status === "Closed") return current;
      const next = {
        ...current,
        orders: current.orders.map((item) => item.id === orderId
          ? {
              ...item,
              status: "Closed" as const,
              updatedAt: now,
              closedAt: now,
              cancelledAt: now,
              cancellationReason: reason,
              cancelledBy: actor,
              history: [...item.history, { status: "Closed" as const, at: now, by: actor }],
            }
          : item),
        tickets: current.tickets.map((ticket) => ticket.orderId === orderId && ticket.status !== "Served"
          ? { ...ticket, status: "Served" as const }
          : ticket),
        tables: liveOrder.tableId
          ? current.tables.map((table) => table.id === liveOrder.tableId && table.orderId === liveOrder.id
            ? { ...table, status: "Needs Cleaning" as const }
            : table)
          : current.tables,
      };
      return appendAudit(next, actor, "Order cancelled / voided", `${liveOrder.number} · ${reason} · order history retained`);
    }, `${order.number} cancelled and retained in history.`);
    notify(`${order.number} was cancelled by ${actor}.`, "warning");
    setCancelOrderId(null);
  };

  const saveMenuItem = (event: FormEvent<HTMLFormElement>, existing?: MenuItem) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const category = String(form.get("category")).trim();
    const item: MenuItem = {
      id: existing?.id ?? makeId("menu"),
      name: String(form.get("name")).trim(),
      description: String(form.get("description")).trim(),
      category,
      price: Math.max(0, Number(form.get("price")) || 0),
      taxRate: Math.max(0, Number(form.get("taxRate")) || 0),
      prepMinutes: Math.max(1, Number(form.get("prepMinutes")) || 1),
      availability: String(form.get("availability")) as Availability,
      dietary: String(form.get("dietary")) as MenuItem["dietary"],
      spicy: Number(form.get("spicy")) as MenuItem["spicy"],
      allergens: String(form.get("allergens"))
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
      station: String(form.get("station")).trim(),
      modifiers: existing?.modifiers ?? [],
      popular: form.get("popular") === "on",
    };
    updateState(
      (current) => {
        const next = {
          ...current,
          categories: current.categories.includes(category)
            ? current.categories
            : [...current.categories, category],
          menu: existing
            ? current.menu.map((menuItem) => (menuItem.id === existing.id ? item : menuItem))
            : [item, ...current.menu],
        };
        return appendAudit(
          next,
          actor,
          existing ? "Menu item edited" : "Menu item created",
          `${item.name} · ${formatCurrency(item.price, current)}`,
        );
      },
      `${item.name} saved.`,
    );
    notify(`${item.name} saved to the menu.`, "success");
    setMenuEditor(null);
  };

  const setMenuAvailability = (item: MenuItem, availability: Availability) => {
    if (item.availability === availability) return;
    updateState(
      (current) =>
        appendAudit(
          {
            ...current,
            menu: current.menu.map((menuItem) =>
              menuItem.id === item.id ? { ...menuItem, availability } : menuItem,
            ),
          },
          actor,
          "Availability changed",
          `${item.name} · ${availability}`,
        ),
      `${item.name} is ${availability.toLowerCase()}.`,
    );
    notify(`${item.name}: ${availability}.`, availability === "Available" ? "success" : "warning");
  };

  const adjustPrice = (item: MenuItem, value: string) => {
    const price = Math.max(0, Number(value));
    if (!Number.isFinite(price) || price === item.price) return;
    updateState((current) =>
      appendAudit(
        {
          ...current,
          menu: current.menu.map((menuItem) =>
            menuItem.id === item.id ? { ...menuItem, price } : menuItem,
          ),
        },
        actor,
        "Menu price changed",
        `${item.name} · ${formatCurrency(item.price, current)} → ${formatCurrency(price, current)}`,
      ),
    );
    notify(`${item.name} price updated.`, "success");
  };

  const adjustStock = (event: FormEvent<HTMLFormElement>, inventoryId: string) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const selectedInventoryId = String(form.get("inventoryId") || inventoryId);
    const inventoryItem = state.inventory.find((item) => item.id === selectedInventoryId);
    if (!inventoryItem) return;
    const type = String(form.get("type")) as StockTransaction["type"];
    const quantity = Math.max(0.01, Number(form.get("quantity")) || 0.01);
    const direction = String(form.get("direction"));
    const reason = String(form.get("reason")).trim();
    const positive = type === "Received" || (type === "Correction" && direction === "add");
    const delta = positive ? quantity : -quantity;
    updateState(
      (current) => {
        const liveInventoryItem = current.inventory.find((item) => item.id === selectedInventoryId);
        if (!liveInventoryItem) return current;
        const appliedDelta = delta < 0 ? -Math.min(quantity, liveInventoryItem.stock) : delta;
        if (appliedDelta === 0) return current;
        const transaction: StockTransaction = {
          id: makeId("stock"),
          inventoryId: selectedInventoryId,
          type,
          quantity: appliedDelta,
          reason,
          actor,
          at: nowIso(),
        };
        const next = {
          ...current,
          inventory: current.inventory.map((item) =>
            item.id === selectedInventoryId
              ? { ...item, stock: item.stock + appliedDelta, lastUpdated: nowIso() }
              : item,
          ),
          stockTransactions: [transaction, ...current.stockTransactions],
        };
        return appendAudit(
          next,
          actor,
          "Stock adjusted",
          `${inventoryItem.name} · ${appliedDelta > 0 ? "+" : ""}${appliedDelta} ${inventoryItem.unit} · ${type}`,
        );
      },
      `${inventoryItem.name} stock adjusted.`,
    );
    notify(`${inventoryItem.name} stock adjusted.`, positive ? "success" : "warning");
    setStockEditor(null);
  };

  const saveSupplier = (event: FormEvent<HTMLFormElement>, supplierId?: string) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const supplier = {
      id: supplierId ?? makeId("supplier"),
      name: String(form.get("name")).trim(),
      contact: String(form.get("contact")).trim(),
      products: String(form.get("products")).trim(),
      outstanding: Math.max(0, Number(form.get("outstanding")) || 0),
      lastOrder: String(form.get("lastOrder")).trim() || "No orders yet",
    };
    updateState(
      (current) =>
        appendAudit(
          {
            ...current,
            suppliers: supplierId
              ? current.suppliers.map((item) => (item.id === supplierId ? supplier : item))
              : [supplier, ...current.suppliers],
          },
          actor,
          supplierId ? "Supplier edited" : "Supplier added",
          supplier.name,
        ),
      `${supplier.name} saved.`,
    );
    notify(`${supplier.name} saved.`, "success");
    setSupplierEditor(null);
  };

  const adjustLoyalty = (event: FormEvent<HTMLFormElement>, customerId: string) => {
    event.preventDefault();
    const customer = state.customers.find((item) => item.id === customerId);
    if (!customer) return;
    const form = new FormData(event.currentTarget);
    const points = Number(form.get("points")) || 0;
    const reason = String(form.get("reason")).trim();
    updateState(
      (current) =>
        appendAudit(
          {
            ...current,
            customers: current.customers.map((item) =>
              item.id === customerId
                ? { ...item, loyaltyPoints: Math.max(0, item.loyaltyPoints + points) }
                : item,
            ),
          },
          actor,
          "Loyalty adjusted",
          `${customer.name} · ${points > 0 ? "+" : ""}${points} points · ${reason}`,
        ),
      `${customer.name}'s loyalty balance updated.`,
    );
    notify(`${customer.name}'s points updated.`, "success");
    setLoyaltyEditor(null);
  };

  const saveReservation = (event: FormEvent<HTMLFormElement>, existing?: Reservation) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reservation: Reservation = {
      id: existing?.id ?? makeId("reservation"),
      customer: String(form.get("customer")).trim(),
      phone: String(form.get("phone")).trim(),
      date: String(form.get("date")),
      time: String(form.get("time")),
      guests: Math.max(1, Number(form.get("guests")) || 1),
      tableId: String(form.get("tableId")) || undefined,
      status: String(form.get("status")) as Reservation["status"],
      notes: String(form.get("notes")).trim(),
    };
    updateState(
      (current) =>
        appendAudit(
          {
            ...current,
            reservations: existing
              ? current.reservations.map((item) => (item.id === existing.id ? reservation : item))
              : [reservation, ...current.reservations],
          },
          actor,
          existing ? "Reservation edited" : "Reservation created",
          `${reservation.customer} · ${reservation.date} ${reservation.time} · ${reservation.guests} guests`,
        ),
      `Reservation for ${reservation.customer} saved.`,
    );
    notify(`Reservation for ${reservation.customer} saved.`, "success");
    setReservationEditor(null);
  };

  const changeReservationStatus = (reservation: Reservation, status: Reservation["status"]) => {
    if (status === reservation.status) return;
    const apply = () => {
      updateState((current) =>
        appendAudit(
          {
            ...current,
            reservations: current.reservations.map((item) =>
              item.id === reservation.id ? { ...item, status } : item,
            ),
          },
          actor,
          "Reservation status changed",
          `${reservation.customer} · ${reservation.status} → ${status}`,
        ),
      );
      notify(`${reservation.customer} is now ${status.toLowerCase()}.`, status === "Cancelled" ? "warning" : "success");
      setConfirm(null);
    };
    if (status === "Cancelled" || status === "No-show") {
      setConfirm({
        title: `Mark as ${status}?`,
        body: `This will update ${reservation.customer}'s booking and record the change in the audit log.`,
        actionLabel: `Mark ${status}`,
        danger: true,
        onConfirm: apply,
      });
    } else {
      apply();
    }
  };

  const toggleShift = (employee: Employee) => {
    updateState(
      (current) =>
        appendAudit(
          {
            ...current,
            employees: current.employees.map((item) =>
              item.id === employee.id
                ? {
                    ...item,
                    onShift: !item.onShift,
                    shiftStartedAt: item.onShift ? undefined : nowIso(),
                  }
                : item,
            ),
          },
          actor,
          employee.onShift ? "Shift ended" : "Shift started",
          employee.name,
        ),
      `${employee.name} ${employee.onShift ? "clocked out" : "clocked in"}.`,
    );
    notify(`${employee.name} ${employee.onShift ? "clocked out" : "clocked in"}.`, "success");
  };

  const changeRole = (employee: Employee, role: Employee["role"]) => {
    if (role === employee.role) return;
    updateState((current) =>
      appendAudit(
        {
          ...current,
          employees: current.employees.map((item) =>
            item.id === employee.id ? { ...item, role, permissions: [...DEFAULT_ROLE_PERMISSIONS[role]] } : item,
          ),
        },
        actor,
        "Team role changed",
        `${employee.name} · ${employee.role} → ${role}`,
      ),
    );
    notify(`${employee.name} is now ${role}.`, "success");
  };

  const addEmployee = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const employee: Employee = {
      id: makeId("employee"),
      name: String(form.get("name")).trim(),
      employeeId: String(form.get("employeeId")).trim(),
      phone: String(form.get("phone")).trim(),
      email: String(form.get("email")).trim(),
      role: String(form.get("role")) as Employee["role"],
      active: true,
      onShift: false,
      ordersHandled: 0,
      salesHandled: 0,
      permissions: [],
    };
    employee.permissions = [...DEFAULT_ROLE_PERMISSIONS[employee.role]];
    updateState(
      (current) =>
        appendAudit(
          { ...current, employees: [employee, ...current.employees] },
          actor,
          "Team member added",
          `${employee.name} · ${employee.role}`,
        ),
      `${employee.name} added to the team.`,
    );
    notify(`${employee.name} added to the team.`, "success");
    setEmployeeEditor(null);
  };

  const downloadCsv = (name: string, rows: (string | number)[][]) => {
    const csv = rows
      .map((row) =>
        row
          .map((cell) => `"${String(cell).replaceAll('"', '""')}"`)
          .join(","),
      )
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    notify(`${name} export downloaded.`, "success");
  };

  const renderOverview = () => {
    const recentOrders = [...state.orders]
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 5);
    const kitchenTickets = [...state.tickets]
      .filter((ticket) => ticket.status !== "Served")
      .sort((a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime())
      .slice(0, 4);
    const salesByType = (["DINE IN", "TAKEAWAY", "DELIVERY"] as const).map((type) => ({
      type,
      total: state.orders
        .filter((order) => order.type === type)
        .reduce((sum, order) => sum + orderTotal(order, state), 0),
    }));
    const maxTypeSales = Math.max(1, ...salesByType.map((item) => item.total));

    return (
      <>
        <section className={styles.kpiGrid} aria-label="Live business metrics">
          <KpiCard label="Gross order value" value={formatCurrency(grossSales, state)} note={`${formatCurrency(collected, state)} collected`} icon="₹" tone="green" />
          <KpiCard label="Active orders" value={String(activeOrders.length)} note={`${state.orders.filter((order) => order.status === "Ready").length} ready to serve`} icon="▤" tone="amber" />
          <KpiCard label="Table occupancy" value={`${Math.round((occupiedTables / Math.max(1, state.tables.length)) * 100)}%`} note={`${occupiedTables} of ${state.tables.length} tables engaged`} icon="▦" tone="blue" />
          <KpiCard label="Average ticket" value={formatCurrency(avgTicket, state)} note={`${state.orders.reduce((sum, order) => sum + order.guestCount, 0)} covers recorded`} icon="↗" tone="purple" />
        </section>

        {(lowStock.length > 0 || state.orders.some((order) => order.status === "Ready")) && (
          <section className={styles.serviceAlert} aria-label="Service alerts">
            <span className={styles.alertIcon} aria-hidden="true">!</span>
            <div>
              <strong>Service needs your attention</strong>
              <p>
                {state.orders.filter((order) => order.status === "Ready").length} orders are ready and {lowStock.length} ingredients are at or below par.
              </p>
            </div>
            <button className={styles.textButton} type="button" onClick={() => setSection(lowStock.length ? "inventory" : "orders")}>
              Review now <span aria-hidden="true">→</span>
            </button>
          </section>
        )}

        <div className={styles.overviewGrid}>
          <section className={`${styles.panel} ${styles.floorPanel}`}>
            <header className={styles.panelHeader}>
              <div>
                <p className={styles.eyebrow}>Live floor</p>
                <h2>Dining room pulse</h2>
              </div>
              <button className={styles.secondaryButton} type="button" onClick={() => setSection("tables")}>View floor</button>
            </header>
            <div className={styles.miniFloor}>
              {state.tables.slice(0, 8).map((table) => {
                const order = state.orders.find((item) => item.id === table.orderId);
                return (
                  <button key={table.id} type="button" className={`${styles.miniTable} ${styles[`table_${TABLE_TONES[table.status]}`] ?? ""}`} onClick={() => { setSelectedTable(table.id); setSection("tables"); }}>
                    <span><strong>{table.id}</strong><i aria-hidden="true" /></span>
                    <small>{table.guests ? `${table.guests} guests` : `${table.seats} seats`}</small>
                    <b>{order ? formatCurrency(orderTotal(order, state), state) : table.status}</b>
                    <em>{table.status}</em>
                  </button>
                );
              })}
            </div>
          </section>

          <section className={`${styles.panel} ${styles.kitchenPulse}`}>
            <header className={styles.panelHeader}>
              <div>
                <p className={styles.eyebrow}>Kitchen pulse</p>
                <h2>Live tickets</h2>
              </div>
              <Badge tone="danger">LIVE</Badge>
            </header>
            <div className={styles.pulseList}>
              {kitchenTickets.length ? kitchenTickets.map((ticket) => {
                const age = elapsedMinutes(ticket.sentAt);
                const late = age >= state.settings.lateTicketMinutes;
                return (
                  <article key={ticket.id}>
                    <span className={`${styles.ticketClock} ${late ? styles.ticketLate : ""}`}>{age}m</span>
                    <div><strong>KOT #{ticket.number} · {ticket.tableLabel}</strong><small>{ticket.itemIds.length} items · {ticket.station}</small></div>
                    <Badge tone={late ? "danger" : ticket.status === "Ready" ? "positive" : "warning"}>{late ? "Late" : ticket.status}</Badge>
                  </article>
                );
              }) : <EmptyState icon="✓" title="Kitchen is clear" text="No active tickets right now." />}
            </div>
            <button className={styles.darkButton} type="button" onClick={() => switchWorkspace("kitchen")}>Open kitchen display <span aria-hidden="true">→</span></button>
          </section>

          <section className={`${styles.panel} ${styles.orderActivity}`}>
            <header className={styles.panelHeader}>
              <div><p className={styles.eyebrow}>Order activity</p><h2>Recent tickets</h2></div>
              <button className={styles.secondaryButton} type="button" onClick={() => setSection("orders")}>All orders</button>
            </header>
            <div className={styles.compactList}>
              {recentOrders.map((order) => (
                <button key={order.id} type="button" onClick={() => { setSelectedOrder(order.id); setSection("orders"); }}>
                  <span className={styles.orderGlyph} aria-hidden="true">{order.type === "DINE IN" ? "▦" : order.type === "TAKEAWAY" ? "□" : "→"}</span>
                  <span><strong>{order.number}</strong><small>{order.tableId ?? order.type} · {order.items.reduce((sum, item) => sum + item.quantity, 0)} items</small></span>
                  <Badge tone={STATUS_TONES[order.status]}>{order.status}</Badge>
                  <b>{formatCurrency(orderTotal(order, state), state)}</b>
                </button>
              ))}
            </div>
          </section>

          <section className={`${styles.panel} ${styles.salesMix}`}>
            <header className={styles.panelHeader}>
              <div><p className={styles.eyebrow}>Sales mix</p><h2>Order channels</h2></div>
              <span className={styles.mutedLabel}>Current data</span>
            </header>
            <div className={styles.barList}>
              {salesByType.map((item) => (
                <div key={item.type}>
                  <span><strong>{item.type.replace("DINE IN", "Dine in").toLowerCase()}</strong><b>{formatCurrency(item.total, state)}</b></span>
                  <i><em style={{ width: `${(item.total / maxTypeSales) * 100}%` }} /></i>
                </div>
              ))}
            </div>
          </section>
        </div>
      </>
    );
  };

  const renderOrders = () => (
    <section className={styles.panel}>
      <header className={styles.contentHeader}>
        <div><p className={styles.eyebrow}>Service ledger</p><h2>Orders</h2><span>{filteredOrders.length} matching orders</span></div>
        <button className={styles.primaryButton} type="button" onClick={() => switchWorkspace("pos")}><span aria-hidden="true">＋</span> New order in POS</button>
      </header>
      <div className={styles.toolbar}>
        <label className={styles.searchBox}><span aria-hidden="true">⌕</span><span className={styles.srOnly}>Search orders</span><input value={orderSearch} onChange={(event) => setOrderSearch(event.target.value)} placeholder="Search order, table, guest or waiter" /></label>
        <div className={styles.segmented} role="group" aria-label="Filter orders">
          {["Active", "Kitchen", "Payment", "Closed", "All"].map((filter) => <button key={filter} type="button" className={orderFilter === filter ? styles.segmentActive : ""} onClick={() => setOrderFilter(filter)}>{filter}</button>)}
        </div>
      </div>
      {filteredOrders.length ? (
        <div className={styles.tableScroll}>
          <table className={styles.dataTable}>
            <thead><tr><th>Order</th><th>Guest / table</th><th>Owner</th><th>Age</th><th>Status</th><th>Total</th><th><span className={styles.srOnly}>Actions</span></th></tr></thead>
            <tbody>
              {filteredOrders.map((order) => (
                <tr key={order.id}>
                  <td><button className={styles.linkButton} type="button" onClick={() => setSelectedOrder(order.id)}>{order.number}</button><small>{order.type} · {order.items.reduce((sum, item) => sum + item.quantity, 0)} items</small></td>
                  <td><strong>{order.customerName || order.tableId || "Walk-in"}</strong><small>{order.guestCount} {order.guestCount === 1 ? "guest" : "guests"}</small></td>
                  <td>{order.waiter}</td>
                  <td>{elapsedMinutes(order.createdAt)} min</td>
                  <td>{renderOrderStatusControl(order, styles.statusSelect)}</td>
                  <td><strong>{formatCurrency(orderTotal(order, state), state)}</strong><small>{formatCurrency(order.payments.reduce((sum, payment) => sum + payment.amount, 0), state)} paid</small></td>
                  <td><button className={styles.iconButton} type="button" onClick={() => setSelectedOrder(order.id)} aria-label={`View ${order.number}`}>→</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <EmptyState icon="⌕" title="No orders found" text="Try another search or filter." />}
    </section>
  );

  const renderTables = () => {
    const areas = ["All areas", ...Array.from(new Set(state.tables.map((table) => table.area)))];
    const visibleTables = state.tables.filter((table) => tableArea === "All areas" || table.area === tableArea);
    return (
      <>
        <section className={styles.floorSummary}>
          <div><span>Available</span><strong>{state.tables.filter((table) => table.status === "Available").length}</strong></div>
          <div><span>Dining</span><strong>{state.tables.filter((table) => !["Available", "Needs Cleaning"].includes(table.status)).length}</strong></div>
          <div><span>Needs action</span><strong>{state.tables.filter((table) => ["Food Ready", "Bill Requested", "Payment Pending", "Needs Cleaning"].includes(table.status)).length}</strong></div>
          <div><span>Total covers</span><strong>{state.tables.reduce((sum, table) => sum + table.guests, 0)}</strong></div>
        </section>
        <section className={styles.panel}>
          <header className={styles.contentHeader}>
            <div><p className={styles.eyebrow}>Floor control</p><h2>Tables & seating</h2><span>Tap a table to update its live service state.</span></div>
            <div className={styles.segmented} role="group" aria-label="Floor area">{areas.map((area) => <button key={area} type="button" className={tableArea === area ? styles.segmentActive : ""} onClick={() => setTableArea(area)}>{area.replace(" Area", "")}</button>)}</div>
          </header>
          <div className={styles.floorGrid}>
            {visibleTables.map((table) => {
              const order = state.orders.find((item) => item.id === table.orderId);
              return (
                <button type="button" key={table.id} className={`${styles.floorTable} ${styles[`table_${TABLE_TONES[table.status]}`] ?? ""}`} onClick={() => setSelectedTable(table.id)}>
                  <span className={styles.floorTableTop}><strong>{table.name}</strong><i aria-hidden="true" /></span>
                  <span className={styles.seatDots} aria-label={`${table.seats} seats`}>{Array.from({ length: table.seats }).map((_, index) => <i key={index} />)}</span>
                  <span className={styles.floorTableMeta}>{table.guests ? `${table.guests} guests · ${table.waiter.split(" ")[0]}` : `${table.seats} seats · ${table.area}`}</span>
                  <b>{order ? formatCurrency(orderTotal(order, state), state) : table.status}</b>
                  <Badge tone={TABLE_TONES[table.status]}>{table.status}</Badge>
                </button>
              );
            })}
          </div>
          <div className={styles.legend}>{["Available", "Food Preparing", "Food Ready", "Bill Requested", "Needs Cleaning"].map((status) => <span key={status}><i className={styles[`legend_${TABLE_TONES[status]}`]} />{status}</span>)}</div>
        </section>
      </>
    );
  };

  const renderMenu = () => (
    <section className={styles.panel}>
      <header className={styles.contentHeader}>
        <div><p className={styles.eyebrow}>Catalog control</p><h2>Menu management</h2><span>{state.menu.filter((item) => item.availability === "Available").length} of {state.menu.length} items selling</span></div>
        <button className={styles.primaryButton} type="button" onClick={() => setMenuEditor("new")}><span aria-hidden="true">＋</span> Add menu item</button>
      </header>
      <div className={styles.toolbar}>
        <label className={styles.searchBox}><span aria-hidden="true">⌕</span><span className={styles.srOnly}>Search menu</span><input value={menuSearch} onChange={(event) => setMenuSearch(event.target.value)} placeholder="Search dishes or stations" /></label>
        <select className={styles.selectControl} value={menuCategory} onChange={(event) => setMenuCategory(event.target.value)} aria-label="Menu category"><option>All categories</option>{state.categories.map((category) => <option key={category}>{category}</option>)}</select>
      </div>
      {filteredMenu.length ? (
        <div className={styles.menuGrid}>
          {filteredMenu.map((item) => (
            <article className={styles.menuCard} key={item.id}>
              <div className={styles.menuCardTop}>
                <span className={`${styles.dietaryMark} ${item.dietary === "Non-veg" ? styles.nonVeg : item.dietary === "Vegan" ? styles.vegan : ""}`} aria-label={item.dietary}><i /></span>
                <div className={styles.cardActions}><button className={styles.iconButton} type="button" onClick={() => setMenuEditor(item.id)} aria-label={`Edit ${item.name}`}>✎</button><button className={`${styles.iconButton} ${styles.dangerIcon}`} type="button" onClick={() => setConfirm({ title: `Delete ${item.name}?`, body: "This removes the item from the catalog. Existing orders will keep their item history.", actionLabel: "Delete item", danger: true, onConfirm: () => { updateState((current) => appendAudit({ ...current, menu: current.menu.filter((menuItem) => menuItem.id !== item.id) }, actor, "Menu item deleted", item.name), `${item.name} deleted.`); notify(`${item.name} deleted.`, "warning"); setConfirm(null); } })} aria-label={`Delete ${item.name}`}>×</button></div>
              </div>
              <div className={styles.menuCardCopy}><span>{item.category}</span><h3>{item.name}</h3><p>{item.description}</p></div>
              <div className={styles.menuMeta}><span>{item.station} · {item.prepMinutes} min</span><span>{item.spicy ? `${"●".repeat(item.spicy)} spicy` : "Mild"}</span></div>
              <div className={styles.menuCardFooter}>
                <label className={styles.priceInput}><span>{state.settings.currency}</span><input type="number" min="0" step="1" defaultValue={item.price} onBlur={(event) => adjustPrice(item, event.target.value)} aria-label={`Price for ${item.name}`} /></label>
                <select className={`${styles.availabilitySelect} ${item.availability !== "Available" ? styles.availabilityOff : ""}`} value={item.availability} onChange={(event) => setMenuAvailability(item, event.target.value as Availability)} aria-label={`Availability for ${item.name}`}>{AVAILABILITY.map((option) => <option key={option}>{option}</option>)}</select>
              </div>
            </article>
          ))}
        </div>
      ) : <EmptyState icon="◫" title="No dishes found" text="Change your search or add a new menu item." />}
    </section>
  );

  const renderInventory = () => {
    const visibleInventory = state.inventory.filter((item) => [item.name, item.supplier, item.unit].some((value) => value.toLowerCase().includes(inventorySearch.toLowerCase())));
    const wasteTransactions = state.stockTransactions.filter((transaction) => ["Waste", "Damaged", "Expired", "Staff meal"].includes(transaction.type));
    const inventoryValue = state.inventory.reduce((sum, item) => sum + item.stock * item.cost, 0);
    return (
      <>
        <section className={styles.kpiGridThree}>
          <KpiCard label="Inventory value" value={formatCurrency(inventoryValue, state)} note={`${state.inventory.length} tracked ingredients`} icon="◇" tone="green" />
          <KpiCard label="Below par" value={String(lowStock.length)} note={lowStock.length ? lowStock.map((item) => item.name).join(", ") : "All stock healthy"} icon="!" tone="amber" />
          <KpiCard label="Supplier balance" value={formatCurrency(state.suppliers.reduce((sum, supplier) => sum + supplier.outstanding, 0), state)} note={`${state.suppliers.length} active suppliers`} icon="₹" tone="purple" />
        </section>
        <section className={styles.panel}>
          <header className={styles.contentHeader}>
            <div><p className={styles.eyebrow}>Back of house</p><h2>Inventory & supply</h2><span>Stock, waste and supplier controls in one ledger.</span></div>
            {inventoryView === "stock" ? <button className={styles.primaryButton} type="button" onClick={() => setStockEditor(state.inventory[0]?.id ?? null)}>Adjust stock</button> : inventoryView === "suppliers" ? <button className={styles.primaryButton} type="button" onClick={() => setSupplierEditor("new")}>Add supplier</button> : <button className={styles.primaryButton} type="button" onClick={() => setStockEditor(state.inventory[0]?.id ?? null)}>Record waste</button>}
          </header>
          <div className={styles.toolbar}>
            <div className={styles.segmented} role="group" aria-label="Inventory view">{(["stock", "suppliers", "waste"] as const).map((view) => <button key={view} type="button" className={inventoryView === view ? styles.segmentActive : ""} onClick={() => setInventoryView(view)}>{view[0].toUpperCase() + view.slice(1)}</button>)}</div>
            {inventoryView === "stock" ? <label className={styles.searchBox}><span aria-hidden="true">⌕</span><span className={styles.srOnly}>Search inventory</span><input value={inventorySearch} onChange={(event) => setInventorySearch(event.target.value)} placeholder="Search stock or supplier" /></label> : null}
          </div>
          {inventoryView === "stock" ? (
            <div className={styles.tableScroll}><table className={styles.dataTable}><thead><tr><th>Ingredient</th><th>Stock level</th><th>Par</th><th>Value</th><th>Supplier</th><th>Updated</th><th><span className={styles.srOnly}>Action</span></th></tr></thead><tbody>{visibleInventory.map((item) => { const low = item.stock <= item.minimum; const percentage = Math.min(100, (item.stock / Math.max(1, item.minimum * 2)) * 100); return <tr key={item.id}><td><strong>{item.name}</strong><small>{item.expiry ? `Expires ${shortDate(item.expiry)}` : "Shelf stable"}</small></td><td><strong className={low ? styles.dangerText : ""}>{item.stock} {item.unit}</strong><span className={styles.stockBar}><i className={low ? styles.stockLow : ""} style={{ width: `${percentage}%` }} /></span></td><td>{item.minimum} {item.unit}</td><td>{formatCurrency(item.stock * item.cost, state)}</td><td>{item.supplier}</td><td>{shortDate(item.lastUpdated)}</td><td><button className={styles.secondaryButton} type="button" onClick={() => setStockEditor(item.id)}>Adjust</button></td></tr>; })}</tbody></table></div>
          ) : inventoryView === "suppliers" ? (
            <div className={styles.supplierGrid}>{state.suppliers.map((supplier) => <article className={styles.supplierCard} key={supplier.id}><div><span className={styles.avatar}>{initials(supplier.name)}</span><button className={styles.iconButton} type="button" onClick={() => setSupplierEditor(supplier.id)} aria-label={`Edit ${supplier.name}`}>✎</button></div><h3>{supplier.name}</h3><p>{supplier.products}</p><dl><div><dt>Contact</dt><dd>{supplier.contact}</dd></div><div><dt>Last order</dt><dd>{supplier.lastOrder}</dd></div><div><dt>Outstanding</dt><dd className={supplier.outstanding ? styles.dangerText : ""}>{formatCurrency(supplier.outstanding, state)}</dd></div></dl>{supplier.outstanding > 0 ? <button className={styles.secondaryButton} type="button" onClick={() => setConfirm({ title: `Clear ${supplier.name}'s balance?`, body: `This records the ${formatCurrency(supplier.outstanding, state)} outstanding balance as settled.`, actionLabel: "Record settlement", onConfirm: () => { updateState((current) => appendAudit({ ...current, suppliers: current.suppliers.map((item) => item.id === supplier.id ? { ...item, outstanding: 0 } : item) }, actor, "Supplier balance settled", `${supplier.name} · ${formatCurrency(supplier.outstanding, current)}`)); notify(`${supplier.name}'s balance settled.`, "success"); setConfirm(null); } })}>Record settlement</button> : <Badge tone="positive">Paid up</Badge>}</article>)}</div>
          ) : wasteTransactions.length ? (
            <div className={styles.tableScroll}><table className={styles.dataTable}><thead><tr><th>When</th><th>Ingredient</th><th>Type</th><th>Quantity</th><th>Reason</th><th>Recorded by</th></tr></thead><tbody>{wasteTransactions.map((transaction) => { const item = state.inventory.find((inventoryItem) => inventoryItem.id === transaction.inventoryId); return <tr key={transaction.id}><td>{shortDate(transaction.at)}<small>{shortTime(transaction.at)}</small></td><td><strong>{item?.name ?? "Unknown item"}</strong></td><td><Badge tone="danger">{transaction.type}</Badge></td><td>{Math.abs(transaction.quantity)} {item?.unit}</td><td>{transaction.reason || "—"}</td><td>{transaction.actor}</td></tr>; })}</tbody></table></div>
          ) : <EmptyState icon="✓" title="No waste recorded" text="Waste, damage and expiry adjustments will appear here." />}
        </section>
      </>
    );
  };

  const renderCustomers = () => {
    const query = guestSearch.toLowerCase();
    const guests = state.customers.filter((customer) => [customer.name, customer.phone, customer.email, customer.favorite].some((value) => value.toLowerCase().includes(query)));
    return (
      <section className={styles.panel}>
        <header className={styles.contentHeader}>
          <div><p className={styles.eyebrow}>Guest experience</p><h2>Customers & reservations</h2><span>{state.customers.length} guest profiles · {state.reservations.length} bookings</span></div>
          {guestView === "reservations" ? <button className={styles.primaryButton} type="button" onClick={() => setReservationEditor("new")}><span aria-hidden="true">＋</span> New reservation</button> : null}
        </header>
        <div className={styles.toolbar}>
          <div className={styles.segmented} role="group" aria-label="Guest view"><button type="button" className={guestView === "customers" ? styles.segmentActive : ""} onClick={() => setGuestView("customers")}>Guest directory</button><button type="button" className={guestView === "reservations" ? styles.segmentActive : ""} onClick={() => setGuestView("reservations")}>Reservations</button></div>
          {guestView === "customers" ? <label className={styles.searchBox}><span aria-hidden="true">⌕</span><span className={styles.srOnly}>Search guests</span><input value={guestSearch} onChange={(event) => setGuestSearch(event.target.value)} placeholder="Search guest, phone or favorite" /></label> : null}
        </div>
        {guestView === "customers" ? (
          guests.length ? <div className={styles.customerGrid}>{guests.map((customer) => <article className={styles.customerCard} key={customer.id}><header><span className={styles.avatar}>{initials(customer.name)}</span><div><h3>{customer.name}</h3><p>{customer.phone}</p></div><button className={styles.iconButton} type="button" onClick={() => setLoyaltyEditor(customer.id)} aria-label={`Adjust loyalty for ${customer.name}`}>＋</button></header><div className={styles.customerStats}><div><strong>{customer.visits}</strong><span>Visits</span></div><div><strong>{formatCurrency(customer.totalSpend, state)}</strong><span>Lifetime spend</span></div><div><strong>{customer.loyaltyPoints}</strong><span>Points</span></div></div><dl><div><dt>Favorite</dt><dd>{customer.favorite}</dd></div><div><dt>Guest note</dt><dd>{customer.notes || "No notes"}</dd></div></dl><footer><span>{customer.email}</span><button className={styles.textButton} type="button" onClick={() => setLoyaltyEditor(customer.id)}>Adjust points →</button></footer></article>)}</div> : <EmptyState icon="◎" title="No guests found" text="Try a different name, phone number or dish." />
        ) : state.reservations.length ? (
          <div className={styles.reservationTimeline}>{[...state.reservations].sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)).map((reservation) => <article key={reservation.id}><div className={styles.reservationTime}><strong>{reservation.time}</strong><span>{shortDate(reservation.date)}</span></div><span className={styles.avatar}>{initials(reservation.customer)}</span><div className={styles.reservationGuest}><strong>{reservation.customer}</strong><small>{reservation.guests} guests · {reservation.tableId ?? "Table unassigned"} · {reservation.phone}</small>{reservation.notes ? <p>{reservation.notes}</p> : null}</div><select className={styles.statusSelect} value={reservation.status} onChange={(event) => changeReservationStatus(reservation, event.target.value as Reservation["status"])} aria-label={`Status for ${reservation.customer}`}>{["Reserved", "Arrived", "Seated", "Cancelled", "No-show"].map((status) => <option key={status}>{status}</option>)}</select><button className={styles.iconButton} type="button" onClick={() => setReservationEditor(reservation.id)} aria-label={`Edit reservation for ${reservation.customer}`}>✎</button></article>)}</div>
        ) : <EmptyState icon="◷" title="No reservations" text="Create a booking to start the service timeline." />}
      </section>
    );
  };

  const renderTeam = () => {
    const query = teamSearch.toLowerCase();
    const employees = state.employees.filter((employee) => [employee.name, employee.employeeId, employee.role, employee.email].some((value) => value.toLowerCase().includes(query)));
    return (
      <>
        <section className={styles.teamPulse}>
          <div><span className={styles.pulseDot} /><strong>{state.employees.filter((employee) => employee.onShift).length} on shift</strong><small>{state.employees.filter((employee) => employee.active).length} active team members</small></div>
          <div>{state.employees.filter((employee) => employee.onShift).slice(0, 6).map((employee) => <span className={styles.avatar} title={employee.name} key={employee.id}>{initials(employee.name)}</span>)}</div>
        </section>
        <section className={styles.panel}>
          <header className={styles.contentHeader}><div><p className={styles.eyebrow}>People operations</p><h2>Team & shifts</h2><span>Roles, availability and live shift controls.</span></div><button className={styles.primaryButton} type="button" onClick={() => setEmployeeEditor("new")}><span aria-hidden="true">＋</span> Add team member</button></header>
          <div className={styles.toolbar}><label className={styles.searchBox}><span aria-hidden="true">⌕</span><span className={styles.srOnly}>Search team</span><input value={teamSearch} onChange={(event) => setTeamSearch(event.target.value)} placeholder="Search name, ID or role" /></label><span className={styles.mutedLabel}>Role changes are audit logged</span></div>
          <div className={styles.tableScroll}><table className={styles.dataTable}><thead><tr><th>Team member</th><th>Role</th><th>Shift</th><th>Performance</th><th>Status</th><th><span className={styles.srOnly}>Actions</span></th></tr></thead><tbody>{employees.map((employee) => <tr key={employee.id}><td><div className={styles.personCell}><span className={styles.avatar}>{initials(employee.name)}</span><span><strong>{employee.name}</strong><small>{employee.employeeId} · {employee.phone}</small></span></div></td><td><select className={styles.selectControl} value={employee.role} onChange={(event) => changeRole(employee, event.target.value as Employee["role"])} aria-label={`Role for ${employee.name}`}>{EMPLOYEE_ROLES.map((role) => <option key={role}>{role}</option>)}</select></td><td>{employee.onShift ? <><Badge tone="positive">On shift</Badge><small>Since {shortTime(employee.shiftStartedAt)}</small></> : <Badge>Off shift</Badge>}</td><td><strong>{employee.ordersHandled} orders</strong><small>{formatCurrency(employee.salesHandled, state)} handled</small></td><td><Badge tone={employee.active ? "positive" : "danger"}>{employee.active ? "Active" : "Inactive"}</Badge></td><td><div className={styles.rowActions}><button className={styles.secondaryButton} type="button" disabled={!employee.active} onClick={() => toggleShift(employee)}>{employee.onShift ? "Clock out" : "Clock in"}</button><button className={styles.iconButton} type="button" onClick={() => setConfirm({ title: `${employee.active ? "Deactivate" : "Reactivate"} ${employee.name}?`, body: employee.active ? "They will be unable to start shifts. Existing order history remains unchanged." : "This restores the team member to the active roster.", actionLabel: employee.active ? "Deactivate" : "Reactivate", danger: employee.active, onConfirm: () => { updateState((current) => appendAudit({ ...current, employees: current.employees.map((item) => item.id === employee.id ? { ...item, active: !item.active, onShift: item.active ? false : item.onShift, shiftStartedAt: item.active ? undefined : item.shiftStartedAt } : item) }, actor, employee.active ? "Team member deactivated" : "Team member reactivated", employee.name)); notify(`${employee.name} ${employee.active ? "deactivated" : "reactivated"}.`, employee.active ? "warning" : "success"); setConfirm(null); } })} aria-label={`${employee.active ? "Deactivate" : "Reactivate"} ${employee.name}`}>{employee.active ? "−" : "+"}</button></div></td></tr>)}</tbody></table></div>
        </section>
      </>
    );
  };

  const renderReports = () => {
    const reportSales = reportOrders.reduce((sum, order) => sum + orderTotal(order, state), 0);
    const reportGuests = reportOrders.reduce((sum, order) => sum + order.guestCount, 0);
    const reportDiscounts = reportOrders.reduce((sum, order) => sum + order.discount, 0);
    const itemSales = new Map<string, { name: string; quantity: number; sales: number }>();
    reportOrders.forEach((order) => order.items.forEach((item) => {
      const current = itemSales.get(item.menuItemId) ?? { name: item.name, quantity: 0, sales: 0 };
      current.quantity += item.quantity;
      current.sales += (item.originalPrice + item.modifiers.reduce((sum, modifier) => sum + modifier.price, 0)) * item.quantity;
      itemSales.set(item.menuItemId, current);
    }));
    const topItems = [...itemSales.values()].sort((a, b) => b.sales - a.sales).slice(0, 5);
    const maxItemSales = Math.max(1, ...topItems.map((item) => item.sales));
    const waiterSales = state.employees.filter((employee) => employee.salesHandled > 0).sort((a, b) => b.salesHandled - a.salesHandled).slice(0, 5);
    return (
      <>
        <div className={styles.reportHeader}>
          <div className={styles.segmented} role="group" aria-label="Report date range">{[{ value: "1", label: "Today" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "all", label: "All data" }].map((option) => <button key={option.value} type="button" className={reportRange === option.value ? styles.segmentActive : ""} onClick={() => chooseReportRange(option.value)}>{option.label}</button>)}</div>
          <button className={styles.primaryButton} type="button" onClick={() => downloadCsv("orders", [["Order", "Created", "Type", "Table", "Waiter", "Status", "Subtotal", "Discount", "Total"], ...reportOrders.map((order) => [order.number, order.createdAt, order.type, order.tableId ?? "", order.waiter, order.status, orderSubtotal(order), order.discount, orderTotal(order, state)])])}>Download orders CSV</button>
        </div>
        <section className={styles.kpiGrid}>
          <KpiCard label="Gross sales" value={formatCurrency(reportSales, state)} note={`${reportOrders.length} orders in range`} icon="₹" tone="green" />
          <KpiCard label="Average check" value={formatCurrency(reportOrders.length ? reportSales / reportOrders.length : 0, state)} note={`${reportGuests} guest covers`} icon="↗" tone="blue" />
          <KpiCard label="Discounts" value={formatCurrency(reportDiscounts, state)} note={`${reportSales ? ((reportDiscounts / reportSales) * 100).toFixed(1) : "0.0"}% of gross sales`} icon="%" tone="amber" />
          <KpiCard label="Revenue / cover" value={formatCurrency(reportGuests ? reportSales / reportGuests : 0, state)} note="Before payment reconciliation" icon="◎" tone="purple" />
        </section>
        <div className={styles.reportGrid}>
          <section className={styles.panel}><header className={styles.panelHeader}><div><p className={styles.eyebrow}>Product performance</p><h2>Top-selling items</h2></div></header>{topItems.length ? <div className={styles.rankedBars}>{topItems.map((item, index) => <div key={item.name}><span className={styles.rankNumber}>{index + 1}</span><div><span><strong>{item.name}</strong><b>{formatCurrency(item.sales, state)}</b></span><i><em style={{ width: `${(item.sales / maxItemSales) * 100}%` }} /></i><small>{item.quantity} portions sold</small></div></div>)}</div> : <EmptyState icon="↗" title="No item sales" text="Sales will appear when orders contain items." />}</section>
          <section className={styles.panel}><header className={styles.panelHeader}><div><p className={styles.eyebrow}>Service performance</p><h2>Team leaderboard</h2></div></header><div className={styles.leaderboard}>{waiterSales.map((employee, index) => <article key={employee.id}><span className={styles.rankNumber}>{index + 1}</span><span className={styles.avatar}>{initials(employee.name)}</span><div><strong>{employee.name}</strong><small>{employee.ordersHandled} orders · {employee.role}</small></div><b>{formatCurrency(employee.salesHandled, state)}</b></article>)}</div></section>
          <section className={`${styles.panel} ${styles.exportPanel}`}><header className={styles.panelHeader}><div><p className={styles.eyebrow}>Data center</p><h2>Operational exports</h2></div></header><div className={styles.exportGrid}><button type="button" onClick={() => downloadCsv("inventory", [["Ingredient", "Stock", "Unit", "Minimum", "Cost", "Supplier", "Last updated"], ...state.inventory.map((item) => [item.name, item.stock, item.unit, item.minimum, item.cost, item.supplier, item.lastUpdated])])}><span>◇</span><strong>Inventory ledger</strong><small>{state.inventory.length} ingredients · CSV</small><b>↓</b></button><button type="button" onClick={() => downloadCsv("customers", [["Name", "Phone", "Email", "Visits", "Lifetime spend", "Points", "Favorite", "Notes"], ...state.customers.map((customer) => [customer.name, customer.phone, customer.email, customer.visits, customer.totalSpend, customer.loyaltyPoints, customer.favorite, customer.notes])])}><span>◎</span><strong>Guest directory</strong><small>{state.customers.length} profiles · CSV</small><b>↓</b></button><button type="button" onClick={() => downloadCsv("audit-log", [["Time", "Actor", "Action", "Detail"], ...state.audit.map((entry) => [entry.at, entry.actor, entry.action, entry.detail])])}><span>✓</span><strong>Audit log</strong><small>{state.audit.length} events · CSV</small><b>↓</b></button></div></section>
        </div>
      </>
    );
  };

  const saveSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const nextSettings = {
      ...state.settings,
      name: String(form.get("name")).trim(),
      address: String(form.get("address")).trim(),
      phone: String(form.get("phone")).trim(),
      email: String(form.get("email")).trim(),
      currency: String(form.get("currency")).trim().toUpperCase(),
      locale: String(form.get("locale")).trim(),
      timezone: String(form.get("timezone")).trim(),
      taxName: String(form.get("taxName")).trim(),
      taxRate: Math.max(0, Number(form.get("taxRate")) || 0),
      serviceChargeRate: Math.max(0, Number(form.get("serviceChargeRate")) || 0),
      receiptFooter: String(form.get("receiptFooter")).trim(),
      openingHours: String(form.get("openingHours")).trim(),
      orderPrefix: String(form.get("orderPrefix")).trim(),
      discountApprovalThreshold: Math.max(0, Number(form.get("discountApprovalThreshold")) || 0),
      lateTicketMinutes: Math.max(1, Number(form.get("lateTicketMinutes")) || 1),
    };
    try {
      if (!/^[A-Z]{3}$/u.test(nextSettings.currency)) throw new Error("currency");
      Intl.getCanonicalLocales(nextSettings.locale);
      new Intl.NumberFormat(nextSettings.locale, { style: "currency", currency: nextSettings.currency }).format(1);
      new Intl.DateTimeFormat(nextSettings.locale, { timeZone: nextSettings.timezone }).resolvedOptions();
    } catch {
      notify("Enter a valid 3-letter currency, locale, and IANA timezone before saving.", "warning");
      return;
    }
    updateState((current) => appendAudit({ ...current, settings: nextSettings }, actor, "Restaurant settings updated", "Business profile, taxes and service controls saved."), "Restaurant settings saved.");
    notify("Restaurant settings saved.", "success");
  };

  const renderSettings = () => (
    <div className={styles.settingsGrid}>
      <form className={`${styles.panel} ${styles.settingsForm}`} onSubmit={saveSettings}>
        <header className={styles.panelHeader}><div><p className={styles.eyebrow}>Restaurant profile</p><h2>Business settings</h2></div><button className={styles.primaryButton} type="submit">Save changes</button></header>
        <div className={styles.formSection}><h3>Identity & contact</h3><div className={styles.formGrid}><Field label="Restaurant name"><input name="name" required defaultValue={state.settings.name} /></Field><Field label="Phone"><input name="phone" required defaultValue={state.settings.phone} /></Field><Field label="Email"><input name="email" required type="email" defaultValue={state.settings.email} /></Field><Field label="Opening hours"><input name="openingHours" required defaultValue={state.settings.openingHours} /></Field><Field label="Address" full><textarea name="address" required rows={3} defaultValue={state.settings.address} /></Field></div></div>
        <div className={styles.formSection}><h3>Money & taxes</h3><div className={styles.formGrid}><Field label="Currency"><input name="currency" required minLength={3} maxLength={3} pattern="[A-Za-z]{3}" defaultValue={state.settings.currency} /></Field><Field label="Locale"><input name="locale" required defaultValue={state.settings.locale} /></Field><Field label="Tax label"><input name="taxName" required defaultValue={state.settings.taxName} /></Field><Field label="Tax rate (%)"><input name="taxRate" type="number" min="0" step="0.1" required defaultValue={state.settings.taxRate} /></Field><Field label="Service charge (%)"><input name="serviceChargeRate" type="number" min="0" step="0.1" required defaultValue={state.settings.serviceChargeRate} /></Field><Field label="Discount approval (%)"><input name="discountApprovalThreshold" type="number" min="0" step="0.1" required defaultValue={state.settings.discountApprovalThreshold} /></Field></div></div>
        <div className={styles.formSection}><h3>Operations</h3><div className={styles.formGrid}><Field label="Timezone"><input name="timezone" required defaultValue={state.settings.timezone} /></Field><Field label="Order prefix"><input name="orderPrefix" required defaultValue={state.settings.orderPrefix} /></Field><Field label="Late ticket threshold" hint="Minutes before a kitchen ticket is marked late"><input name="lateTicketMinutes" type="number" min="1" required defaultValue={state.settings.lateTicketMinutes} /></Field><Field label="Receipt footer" full><textarea name="receiptFooter" rows={3} defaultValue={state.settings.receiptFooter} /></Field></div></div>
      </form>
      <aside className={styles.settingsSide}>
        <section className={`${styles.panel} ${state.settings.businessDayOpen ? styles.dayOpen : styles.dayClosed}`}><span className={styles.businessDayIcon} aria-hidden="true">{state.settings.businessDayOpen ? "◉" : "○"}</span><p className={styles.eyebrow}>Business day</p><h2>{state.settings.businessDayOpen ? "Service is open" : "Service is closed"}</h2><p>{state.settings.businessDayOpen ? activeOrders.length ? `${activeOrders.length} active orders must be paid or cancelled before close.` : `${occupiedTables} tables remain in the cleanup flow.` : "Open the day when your team is ready to trade."}</p><button className={state.settings.businessDayOpen ? styles.dangerButton : styles.primaryButton} type="button" disabled={state.settings.businessDayOpen && activeOrders.length > 0} title={state.settings.businessDayOpen && activeOrders.length ? "Resolve every active order before closing the business day" : undefined} onClick={() => setConfirm({ title: `${state.settings.businessDayOpen ? "Close" : "Open"} the business day?`, body: state.settings.businessDayOpen ? "All orders are settled. Staff can still finish table cleaning after close." : "This enables service operations for the team.", actionLabel: state.settings.businessDayOpen ? "Close business day" : "Open business day", danger: state.settings.businessDayOpen, onConfirm: () => { updateState((current) => appendAudit({ ...current, settings: { ...current.settings, businessDayOpen: !current.settings.businessDayOpen } }, actor, state.settings.businessDayOpen ? "Business day closed" : "Business day opened", `${actor} changed trading status.`), `Business day ${state.settings.businessDayOpen ? "closed" : "opened"}.`); notify(`Business day ${state.settings.businessDayOpen ? "closed" : "opened"}.`, state.settings.businessDayOpen ? "warning" : "success"); setConfirm(null); } })}>{state.settings.businessDayOpen ? "Close business day" : "Open business day"}</button></section>
        <section className={styles.panel}><header className={styles.panelHeader}><div><p className={styles.eyebrow}>Control log</p><h2>Recent changes</h2></div></header><div className={styles.auditList}>{state.audit.slice(0, 8).map((entry) => <article key={entry.id}><span className={styles.auditDot} /><div><strong>{entry.action}</strong><p>{entry.detail}</p><small>{entry.actor} · {shortDate(entry.at)} at {shortTime(entry.at)}</small></div></article>)}</div></section>
      </aside>
    </div>
  );

  const content: Record<Section, () => ReactNode> = {
    overview: renderOverview,
    orders: renderOrders,
    tables: renderTables,
    menu: renderMenu,
    inventory: renderInventory,
    customers: renderCustomers,
    team: renderTeam,
    reports: renderReports,
    settings: renderSettings,
  };

  const openOrder = selectedOrder ? state.orders.find((order) => order.id === selectedOrder) : undefined;
  const openTable = selectedTable ? state.tables.find((table) => table.id === selectedTable) : undefined;
  const openMenuItem = menuEditor && menuEditor !== "new" ? state.menu.find((item) => item.id === menuEditor) : undefined;
  const openStockItem = stockEditor ? state.inventory.find((item) => item.id === stockEditor) : undefined;
  const openSupplier = supplierEditor && supplierEditor !== "new" ? state.suppliers.find((item) => item.id === supplierEditor) : undefined;
  const openCustomer = loyaltyEditor ? state.customers.find((item) => item.id === loyaltyEditor) : undefined;
  const openReservation = reservationEditor && reservationEditor !== "new" ? state.reservations.find((item) => item.id === reservationEditor) : undefined;
  const cancelOrder = cancelOrderId ? state.orders.find((item) => item.id === cancelOrderId) : undefined;
  const linkedTableOrder = openTable?.orderId ? state.orders.find((item) => item.id === openTable.orderId) : undefined;

  return (
    <div className={styles.managerShell}>
      <aside className={`${styles.sidebar} ${mobileNavOpen ? styles.sidebarOpen : ""}`}>
        <div className={styles.brand}>
          <span className={styles.brandMark}>R</span>
          <span><strong>{state.settings.name}</strong><small>Operations center</small></span>
          <button className={styles.mobileClose} type="button" onClick={() => setMobileNavOpen(false)} aria-label="Close navigation">×</button>
        </div>
        <nav className={styles.navigation} aria-label="Manager workspace">
          <p>Workspace</p>
          {NAV.map((item) => (
            <button key={item.id} type="button" className={section === item.id ? styles.navActive : ""} onClick={() => { setSection(item.id); setMobileNavOpen(false); }}>
              <span className={styles.navIcon} aria-hidden="true">{item.icon}</span>
              <span><strong>{item.label}</strong><small>{item.hint}</small></span>
              {item.id === "orders" && activeOrders.length ? <b>{activeOrders.length}</b> : item.id === "inventory" && lowStock.length ? <b className={styles.navWarning}>{lowStock.length}</b> : null}
            </button>
          ))}
        </nav>
        <div className={styles.workspaceSwitch}>
          <p>Quick workspaces</p>
          <button type="button" onClick={() => switchWorkspace("pos")}><span aria-hidden="true">▣</span><span><strong>Point of sale</strong><small>Orders & checkout</small></span><b>→</b></button>
          <button type="button" onClick={() => switchWorkspace("kitchen")}><span aria-hidden="true">▤</span><span><strong>Kitchen display</strong><small>{state.tickets.filter((ticket) => ticket.status !== "Served").length} live tickets</small></span><b>→</b></button>
        </div>
        <footer className={styles.sidebarFooter}>
          <span className={styles.avatar}>{initials(actor)}</span>
          <span><strong>{actor}</strong><small>Manager workspace</small></span>
          <span className={styles.onlineDot} title="Online" />
        </footer>
      </aside>

      {mobileNavOpen ? <button type="button" className={styles.mobileScrim} onClick={() => setMobileNavOpen(false)} aria-label="Close navigation" /> : null}

      <main className={styles.main}>
        <header className={styles.topbar}>
          <div className={styles.topbarTitle}>
            <button className={styles.menuButton} type="button" onClick={() => setMobileNavOpen(true)} aria-label="Open navigation">☰</button>
            <div><p className={styles.eyebrow}>{currentSection.hint}</p><h1>{currentSection.label}</h1></div>
          </div>
          <div className={styles.topActions}>
            <span className={`${styles.dayStatus} ${state.settings.businessDayOpen ? styles.openStatus : ""}`}><i />{state.settings.businessDayOpen ? "Business day open" : "Business day closed"}</span>
            <button className={styles.headerWorkspaceButton} type="button" onClick={() => switchWorkspace("pos")}>POS</button>
            <button className={styles.headerWorkspaceButton} type="button" onClick={() => switchWorkspace("kitchen")}>Kitchen</button>
            <div className={styles.notificationWrap}>
              <button className={styles.notificationButton} type="button" onClick={() => setNotificationsOpen((value) => !value)} aria-expanded={notificationsOpen} aria-label={`${unreadCount} unread notifications`}>♢{unreadCount ? <b>{unreadCount}</b> : null}</button>
              {notificationsOpen ? <section className={styles.notificationPanel}><header><div><p className={styles.eyebrow}>Updates</p><h2>Notifications</h2></div><button type="button" onClick={() => { updateState((current) => ({ ...current, notifications: current.notifications.map((item) => ({ ...item, read: true })) })); }} disabled={!unreadCount}>Mark all read</button></header><div>{state.notifications.length ? state.notifications.slice(0, 6).map((item) => <button type="button" key={item.id} className={!item.read ? styles.notificationUnread : ""} onClick={() => updateState((current) => ({ ...current, notifications: current.notifications.map((entry) => entry.id === item.id ? { ...entry, read: true } : entry) }))}><i className={styles[`notification_${item.tone}`]} /><span><strong>{item.title}</strong><small>{item.body}</small><em>{shortTime(item.at)}</em></span></button>) : <EmptyState icon="✓" title="All caught up" text="There are no notifications." />}</div></section> : null}
            </div>
          </div>
        </header>

        <div className={styles.mobileDayRow}><span className={`${styles.dayStatus} ${state.settings.businessDayOpen ? styles.openStatus : ""}`}><i />{state.settings.businessDayOpen ? "Day open" : "Day closed"}</span><span>{new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short" }).format(new Date())}</span></div>
        <div className={styles.content}>{content[section]()}</div>
      </main>

      {openOrder ? (
        <Modal title={openOrder.number} eyebrow={`${openOrder.type} · ${openOrder.tableId ?? "No table"}`} onClose={() => setSelectedOrder(null)} wide>
          <div className={styles.orderDetailHero}>
            <div><span>Status</span><Badge tone={STATUS_TONES[openOrder.status]}>{openOrder.status}</Badge></div>
            <div><span>Guest</span><strong>{openOrder.customerName || "Walk-in guest"}</strong><small>{openOrder.guestCount} covers</small></div>
            <div><span>Owner</span><strong>{openOrder.waiter}</strong><small>Opened {shortTime(openOrder.createdAt)}</small></div>
            <div><span>Total</span><strong>{formatCurrency(orderTotal(openOrder, state), state)}</strong><small>{formatCurrency(openOrder.payments.reduce((sum, payment) => sum + payment.amount, 0), state)} paid</small></div>
          </div>
          <div className={styles.orderDetailGrid}>
            <section>
              <h3>Order items</h3>
              <div className={styles.orderItems}>
                {openOrder.items.length ? openOrder.items.map((item) => (
                  <article key={item.id}>
                    <b>{item.quantity}×</b>
                    <div><strong>{item.name}</strong>{item.modifiers.length ? <small>{item.modifiers.map((modifier) => modifier.name).join(", ")}</small> : null}{item.notes ? <em>“{item.notes}”</em> : null}</div>
                    <span>{formatCurrency((item.originalPrice + item.modifiers.reduce((sum, modifier) => sum + modifier.price, 0)) * item.quantity, state)}</span>
                  </article>
                )) : <EmptyState icon="◫" title="No items yet" text="Continue this order in POS." />}
              </div>
              <div className={styles.totals}>
                <div><span>Subtotal</span><b>{formatCurrency(orderSubtotal(openOrder), state)}</b></div>
                <div><span>Discount</span><b>−{formatCurrency(openOrder.discount, state)}</b></div>
                <div><strong>Order total</strong><strong>{formatCurrency(orderTotal(openOrder, state), state)}</strong></div>
              </div>
            </section>
            <aside>
              <h3>Status history</h3>
              <div className={styles.timeline}>{openOrder.history.map((event, index) => <article key={`${event.at}-${index}`}><i /><div><strong>{event.status}</strong><small>{event.by} · {shortTime(event.at)}</small></div></article>)}</div>
            </aside>
          </div>
          <footer className={styles.modalFooter}>
            <button className={styles.secondaryButton} type="button" onClick={() => setSelectedOrder(null)}>Close</button>
            {canCancelOrder(openOrder) ? <button className={styles.dangerButton} type="button" onClick={() => { setCancelOrderId(openOrder.id); setSelectedOrder(null); }}>Cancel / void</button> : null}
            {renderOrderStatusControl(openOrder, styles.selectControl)}
            <button className={styles.primaryButton} type="button" onClick={() => switchWorkspace("pos")}>Open in POS</button>
          </footer>
        </Modal>
      ) : null}

      {openTable ? (
        <Modal title={openTable.name} eyebrow={openTable.area} onClose={() => setSelectedTable(null)}>
          <div className={styles.tableDialogSummary}>
            <span className={`${styles.tableOrb} ${styles[`table_${TABLE_TONES[openTable.status]}`]}`}><strong>{openTable.id}</strong><small>{openTable.seats} seats</small></span>
            <div><Badge tone={TABLE_TONES[openTable.status]}>{openTable.status}</Badge><p>{openTable.occupiedAt ? `Occupied for ${elapsedMinutes(openTable.occupiedAt)} minutes` : "Ready for the next party"}</p></div>
          </div>
          {openTable.orderId ? (
            <>
              <div className={styles.callout}>
                <strong>Linked table protected</strong>
                <p>{linkedTableOrder ? `${linkedTableOrder.number} is ${linkedTableOrder.status.toLowerCase()}.` : "This table still has an order link."} Update the order in POS or complete the cleaning workflow before changing the table.</p>
              </div>
              <footer className={styles.modalFooter}><button className={styles.primaryButton} type="button" onClick={() => setSelectedTable(null)}>Close</button></footer>
            </>
          ) : (
            <form className={styles.dialogForm} onSubmit={(event) => saveTable(event, openTable)}>
              <div className={styles.formGrid}>
                <Field label="Table status"><select name="status" defaultValue={openTable.status}>{Object.keys(TABLE_TONES).map((status) => <option key={status}>{status}</option>)}</select></Field>
                <Field label="Guest count"><input name="guests" type="number" min="0" max={openTable.seats} defaultValue={openTable.guests} /></Field>
                <Field label="Assigned waiter" full><select name="waiter" defaultValue={openTable.waiter}><option value="">Unassigned</option>{state.employees.filter((employee) => employee.active && ["Waiter", "Cashier", "Manager", "Supervisor"].includes(employee.role)).map((employee) => <option key={employee.id}>{employee.name}</option>)}</select></Field>
              </div>
              <footer className={styles.modalFooter}><button className={styles.secondaryButton} type="button" onClick={() => setSelectedTable(null)}>Cancel</button><button className={styles.primaryButton} type="submit">Save table</button></footer>
            </form>
          )}
        </Modal>
      ) : null}

      {menuEditor ? <Modal title={menuEditor === "new" ? "Add menu item" : `Edit ${openMenuItem?.name ?? "item"}`} eyebrow="Catalog" onClose={() => setMenuEditor(null)} wide><form className={styles.dialogForm} onSubmit={(event) => saveMenuItem(event, openMenuItem)}><div className={styles.formGrid}><Field label="Item name"><input name="name" required defaultValue={openMenuItem?.name} placeholder="e.g. Smoked Paneer" /></Field><Field label="Category"><input name="category" required list="manager-menu-categories" defaultValue={openMenuItem?.category ?? state.categories[0]} /><datalist id="manager-menu-categories">{state.categories.map((category) => <option key={category}>{category}</option>)}</datalist></Field><Field label="Description" full><textarea name="description" required rows={3} defaultValue={openMenuItem?.description} placeholder="A concise menu description" /></Field><Field label="Price"><input name="price" required type="number" min="0" step="1" defaultValue={openMenuItem?.price ?? 0} /></Field><Field label="Tax rate (%)"><input name="taxRate" required type="number" min="0" step="0.1" defaultValue={openMenuItem?.taxRate ?? state.settings.taxRate} /></Field><Field label="Kitchen station"><input name="station" required defaultValue={openMenuItem?.station ?? "Main Kitchen"} /></Field><Field label="Prep time (minutes)"><input name="prepMinutes" required type="number" min="1" defaultValue={openMenuItem?.prepMinutes ?? 10} /></Field><Field label="Dietary"><select name="dietary" defaultValue={openMenuItem?.dietary ?? "Veg"}><option>Veg</option><option>Non-veg</option><option>Vegan</option></select></Field><Field label="Availability"><select name="availability" defaultValue={openMenuItem?.availability ?? "Available"}>{AVAILABILITY.map((option) => <option key={option}>{option}</option>)}</select></Field><Field label="Spice level"><select name="spicy" defaultValue={openMenuItem?.spicy ?? 0}><option value="0">Mild</option><option value="1">1 · Light</option><option value="2">2 · Medium</option><option value="3">3 · Hot</option></select></Field><Field label="Allergens" hint="Comma-separated, e.g. Dairy, Nuts" full><input name="allergens" defaultValue={openMenuItem?.allergens.join(", ")} /></Field><label className={`${styles.checkField} ${styles.fieldFull}`}><input name="popular" type="checkbox" defaultChecked={openMenuItem?.popular} /><span>Feature this item as popular</span></label></div><footer className={styles.modalFooter}><button className={styles.secondaryButton} type="button" onClick={() => setMenuEditor(null)}>Cancel</button><button className={styles.primaryButton} type="submit">{menuEditor === "new" ? "Add item" : "Save changes"}</button></footer></form></Modal> : null}

      {openStockItem ? <Modal title="Stock adjustment" eyebrow={`${openStockItem.stock} ${openStockItem.unit} of ${openStockItem.name} on hand`} onClose={() => setStockEditor(null)}><form className={styles.dialogForm} onSubmit={(event) => adjustStock(event, openStockItem.id)}><div className={styles.formGrid}><Field label="Ingredient"><select name="inventoryId" defaultValue={openStockItem.id}>{state.inventory.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.stock} {item.unit}</option>)}</select></Field><Field label="Adjustment type"><select name="type" defaultValue={inventoryView === "waste" ? "Waste" : "Received"}>{(["Received", "Damaged", "Expired", "Waste", "Staff meal", "Correction"] as StockTransaction["type"][]).map((type) => <option key={type}>{type}</option>)}</select></Field><Field label="Direction" hint="Used for correction entries"><select name="direction" defaultValue="remove"><option value="add">Add to stock</option><option value="remove">Remove from stock</option></select></Field><Field label={`Quantity (${openStockItem.unit})`}><input name="quantity" required type="number" min="0.01" step="0.01" defaultValue="1" /></Field><Field label="Reason" full><input name="reason" required placeholder="Invoice, spoilage, count variance…" /></Field></div><div className={styles.callout}><strong>Ledger behavior</strong><p>Received stock is added. Waste, damage, expiry and staff meals are removed. Corrections follow the selected direction.</p></div><footer className={styles.modalFooter}><button className={styles.secondaryButton} type="button" onClick={() => setStockEditor(null)}>Cancel</button><button className={styles.primaryButton} type="submit">Post adjustment</button></footer></form></Modal> : null}

      {supplierEditor ? <Modal title={supplierEditor === "new" ? "Add supplier" : `Edit ${openSupplier?.name ?? "supplier"}`} eyebrow="Supply network" onClose={() => setSupplierEditor(null)}><form className={styles.dialogForm} onSubmit={(event) => saveSupplier(event, openSupplier?.id)}><div className={styles.formGrid}><Field label="Supplier name"><input name="name" required defaultValue={openSupplier?.name} /></Field><Field label="Contact"><input name="contact" required defaultValue={openSupplier?.contact} /></Field><Field label="Products" full><textarea name="products" required rows={3} defaultValue={openSupplier?.products} /></Field><Field label="Outstanding balance"><input name="outstanding" type="number" min="0" step="1" defaultValue={openSupplier?.outstanding ?? 0} /></Field><Field label="Last order"><input name="lastOrder" defaultValue={openSupplier?.lastOrder} placeholder="e.g. 22 Aug 2026" /></Field></div><footer className={styles.modalFooter}><button className={styles.secondaryButton} type="button" onClick={() => setSupplierEditor(null)}>Cancel</button><button className={styles.primaryButton} type="submit">Save supplier</button></footer></form></Modal> : null}

      {openCustomer ? <Modal title={`Adjust ${openCustomer.name}'s points`} eyebrow={`${openCustomer.loyaltyPoints} points available`} onClose={() => setLoyaltyEditor(null)}><form className={styles.dialogForm} onSubmit={(event) => adjustLoyalty(event, openCustomer.id)}><div className={styles.formGrid}><Field label="Points adjustment" hint="Use a negative number to redeem"><input name="points" type="number" required defaultValue="10" /></Field><Field label="Reason"><input name="reason" required placeholder="Service recovery, redemption…" /></Field></div><footer className={styles.modalFooter}><button className={styles.secondaryButton} type="button" onClick={() => setLoyaltyEditor(null)}>Cancel</button><button className={styles.primaryButton} type="submit">Update points</button></footer></form></Modal> : null}

      {reservationEditor ? <Modal title={reservationEditor === "new" ? "New reservation" : `Edit ${openReservation?.customer ?? "reservation"}`} eyebrow="Guest booking" onClose={() => setReservationEditor(null)}><form className={styles.dialogForm} onSubmit={(event) => saveReservation(event, openReservation)}><div className={styles.formGrid}><Field label="Guest name"><input name="customer" required defaultValue={openReservation?.customer} /></Field><Field label="Phone"><input name="phone" required defaultValue={openReservation?.phone} /></Field><Field label="Date"><input name="date" type="date" required defaultValue={openReservation?.date ?? new Date().toISOString().slice(0, 10)} /></Field><Field label="Time"><input name="time" type="time" required defaultValue={openReservation?.time ?? "19:30"} /></Field><Field label="Guests"><input name="guests" type="number" min="1" required defaultValue={openReservation?.guests ?? 2} /></Field><Field label="Table"><select name="tableId" defaultValue={openReservation?.tableId ?? ""}><option value="">Assign later</option>{state.tables.map((table) => <option key={table.id} value={table.id}>{table.name} · {table.seats} seats</option>)}</select></Field><Field label="Status"><select name="status" defaultValue={openReservation?.status ?? "Reserved"}>{["Reserved", "Arrived", "Seated", "Cancelled", "No-show"].map((status) => <option key={status}>{status}</option>)}</select></Field><Field label="Notes" full><textarea name="notes" rows={3} defaultValue={openReservation?.notes} placeholder="Celebration, seating preference, allergies…" /></Field></div><footer className={styles.modalFooter}><button className={styles.secondaryButton} type="button" onClick={() => setReservationEditor(null)}>Cancel</button><button className={styles.primaryButton} type="submit">Save reservation</button></footer></form></Modal> : null}

      {employeeEditor ? <Modal title="Add team member" eyebrow="People operations" onClose={() => setEmployeeEditor(null)}><form className={styles.dialogForm} onSubmit={addEmployee}><div className={styles.formGrid}><Field label="Full name"><input name="name" required /></Field><Field label="Employee ID"><input name="employeeId" required placeholder="EMP-026" /></Field><Field label="Phone"><input name="phone" required /></Field><Field label="Email"><input name="email" type="email" required /></Field><Field label="Role" full><select name="role" defaultValue="Waiter">{EMPLOYEE_ROLES.map((role) => <option key={role}>{role}</option>)}</select></Field></div><div className={styles.callout}><strong>New profiles start off shift</strong><p>Permissions can be configured by role in the operations policy. No login credentials are created here.</p></div><footer className={styles.modalFooter}><button className={styles.secondaryButton} type="button" onClick={() => setEmployeeEditor(null)}>Cancel</button><button className={styles.primaryButton} type="submit">Add team member</button></footer></form></Modal> : null}

      {cancelOrder ? (
        <Modal title={`Cancel ${cancelOrder.number}?`} eyebrow="Manager void" onClose={() => setCancelOrderId(null)}>
          <form className={styles.dialogForm} onSubmit={(event) => cancelUnpaidOrder(event, cancelOrder.id)}>
            <div className={styles.callout}>
              <strong>Order records will be retained</strong>
              <p>The order and its item history will close without payment. Any linked kitchen tickets will leave the active board, and a linked table will move to Needs Cleaning.</p>
            </div>
            <div className={styles.formGrid}>
              <Field label="Cancellation reason" hint="Required for the permanent activity record" full>
                <textarea name="reason" required minLength={3} rows={4} placeholder="Customer left, duplicate order, entry mistake…" />
              </Field>
            </div>
            <footer className={styles.modalFooter}>
              <button className={styles.secondaryButton} type="button" onClick={() => setCancelOrderId(null)}>Keep order</button>
              <button className={styles.dangerButton} type="submit">Cancel and retain record</button>
            </footer>
          </form>
        </Modal>
      ) : null}

      {confirm ? <Modal title={confirm.title} eyebrow={confirm.danger ? "Please confirm" : "Confirmation"} onClose={() => setConfirm(null)}><div className={styles.confirmDialog}><span className={confirm.danger ? styles.confirmDanger : styles.confirmSafe} aria-hidden="true">{confirm.danger ? "!" : "✓"}</span><p>{confirm.body}</p><footer className={styles.modalFooter}><button className={styles.secondaryButton} type="button" onClick={() => setConfirm(null)}>Cancel</button><button className={confirm.danger ? styles.dangerButton : styles.primaryButton} type="button" onClick={confirm.onConfirm}>{confirm.actionLabel}</button></footer></div></Modal> : null}
    </div>
  );
}
