"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { MenuItem, Modifier, Order, OrderItem, RestaurantTable, WorkspaceProps } from "../types";
import { formatCurrency, makeId, nowIso, orderService, orderSubtotal, orderTax, orderTotal } from "../utils";
import styles from "./Operations.module.css";

type ItemEditor = {
  mode: "new" | "edit";
  menuItemId: string;
  orderItemId?: string;
  quantity: number;
  modifierIds: string[];
  note: string;
};

const tableTone: Record<RestaurantTable["status"], string> = {
  Available: "tableAvailable",
  Occupied: "tableOccupied",
  Ordered: "tableOrdered",
  "Food Preparing": "tablePreparing",
  "Food Ready": "tableReady",
  "Bill Requested": "tableBill",
  "Payment Pending": "tablePayment",
  Paid: "tablePaid",
  "Needs Cleaning": "tableCleaning",
};

const editableStatuses: OrderItem["status"][] = ["Draft", "Held"];
const lockedOrderStatuses: Order["status"][] = ["Bill Requested", "Paid", "Closed"];

function orderIsLocked(order?: Order) {
  return Boolean(order && lockedOrderStatuses.includes(order.status));
}

function orderIsActive(order?: Order) {
  return Boolean(order && order.status !== "Paid" && order.status !== "Closed");
}

function linePrice(item: OrderItem) {
  return (item.originalPrice + item.modifiers.reduce((sum, modifier) => sum + modifier.price, 0)) * item.quantity;
}

function nextOrderNumber(orders: Order[], prefix: string) {
  const highest = orders.reduce((max, order) => {
    const candidate = Number(order.number.match(/(\d+)$/)?.[1] ?? 0);
    return Math.max(max, candidate);
  }, 0);
  return `${prefix}-${String(highest + 1).padStart(6, "0")}`;
}

function activeOrderForTable(orders: Order[], table?: RestaurantTable) {
  if (!table) return undefined;
  if (table.orderId) {
    const linked = orders.find((order) => order.id === table.orderId);
    if (linked && orderIsActive(linked)) return linked;
  }
  return [...orders]
    .filter((order) => order.tableId === table.id && orderIsActive(order))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

export function PosWorkspace({ state, actor, updateState, switchWorkspace, notify }: WorkspaceProps) {
  const actorName = actor.displayName;
  const canApproveDiscount = actor.isOwner || ["Owner", "Manager", "Supervisor", "Local development"].includes(actor.role);
  const canAcceptPayment = actor.isOwner || actor.permissions.includes("all") || actor.permissions.includes("payments:accept") || ["Owner", "Manager", "Supervisor", "Cashier", "Local development"].includes(actor.role);
  const canSwitchOperations = actor.isOwner || ["Owner", "Manager", "Supervisor", "Local development"].includes(actor.role);
  const initialTable = state.tables.find((table) => table.status === "Occupied" && table.orderId)
    ?? state.tables.find((table) => table.orderId)
    ?? state.tables[0];
  const [selectedTableId, setSelectedTableId] = useState(initialTable?.id ?? "");
  const [category, setCategory] = useState(state.categories[0] ?? "Popular");
  const [search, setSearch] = useState("");
  const [openTableId, setOpenTableId] = useState<string | null>(null);
  const [guestCount, setGuestCount] = useState(2);
  const [editor, setEditor] = useState<ItemEditor | null>(null);
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<"Saved" | "Saving">("Saved");
  const [discountOpen, setDiscountOpen] = useState(false);
  const [discountPercent, setDiscountPercent] = useState("10");
  const [discountReason, setDiscountReason] = useState("");
  const [discountError, setDiscountError] = useState("");
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState("UPI");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [receiptOrderId, setReceiptOrderId] = useState<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const paymentLock = useRef(false);

  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
  }, []);

  const selectedTable = state.tables.find((table) => table.id === selectedTableId);
  const linkedOrder = selectedTable?.orderId ? state.orders.find((order) => order.id === selectedTable.orderId) : undefined;
  const activeOrder = activeOrderForTable(state.orders, selectedTable);
  const paidLinkedOrder = linkedOrder?.status === "Paid" ? linkedOrder : undefined;
  const receiptOrder = state.orders.find((order) => order.id === receiptOrderId);
  const receiptTable = state.tables.find((table) => table.id === receiptOrder?.tableId);
  const paid = activeOrder?.payments.reduce((sum, payment) => sum + payment.amount, 0) ?? 0;
  const total = activeOrder ? orderTotal(activeOrder, state) : 0;
  const balance = Math.max(0, total - paid);
  const activeOrderLocked = orderIsLocked(activeOrder);
  const hasUnsentItems = activeOrder?.items.some((item) => item.status === "Draft" || item.status === "Held") ?? false;

  const requireOpenBusinessDay = (action: string) => {
    if (state.settings.businessDayOpen) return true;
    notify(`Business day is closed — ${action} is unavailable.`, "warning");
    return false;
  };

  const requireEditableOrder = () => {
    if (!requireOpenBusinessDay("order changes")) return false;
    if (!activeOrder) return false;
    if (orderIsLocked(activeOrder)) {
      notify(`${activeOrder.number} is locked after the bill was requested.`, "warning");
      return false;
    }
    return true;
  };

  const filteredMenu = useMemo(() => {
    const query = search.trim().toLowerCase();
    return state.menu.filter((item) => {
      const inCategory = query
        ? true
        : category === "Popular"
          ? item.popular
          : item.category === category;
      const matches = !query || [item.name, item.description, item.category, item.dietary, item.station]
        .some((value) => value.toLowerCase().includes(query));
      return inCategory && matches;
    });
  }, [category, search, state.menu]);

  const pulseAutosave = () => {
    setSaveState("Saving");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => setSaveState("Saved"), 650);
  };

  const selectTable = (table: RestaurantTable) => {
    setSelectedTableId(table.id);
    const order = activeOrderForTable(state.orders, table);
    setSelectedItemIds(order?.items.filter((item) => item.status === "Draft").map((item) => item.id) ?? []);
    if (table.status === "Available") {
      if (!requireOpenBusinessDay("opening a table")) return;
      setGuestCount(table.guests || Math.min(2, table.seats));
      setOpenTableId(table.id);
    }
  };

  const openTable = () => {
    if (!requireOpenBusinessDay("opening a table")) return;
    const table = state.tables.find((candidate) => candidate.id === openTableId);
    if (!table || table.status !== "Available" || activeOrderForTable(state.orders, table)) return;
    const now = nowIso();
    const orderId = makeId("order");
    const number = nextOrderNumber(state.orders, state.settings.orderPrefix);
    const waiter = actorName;
    const order: Order = {
      id: orderId,
      number,
      type: "DINE IN",
      tableId: table.id,
      waiter,
      guestCount,
      status: "Created",
      items: [],
      orderNote: "",
      discount: 0,
      serviceChargeRate: state.settings.serviceChargeRate,
      payments: [],
      createdAt: now,
      updatedAt: now,
      history: [{ status: "Created", at: now, by: waiter }],
    };
    updateState((current) => ({
      ...current,
      orders: [...current.orders, order],
      tables: current.tables.map((candidate) => candidate.id === table.id
        ? { ...candidate, status: "Occupied", guests: guestCount, waiter, orderId, occupiedAt: now }
        : candidate),
      audit: [{ id: makeId("audit"), at: now, actor: waiter, action: "Table opened", detail: `${table.name} · ${guestCount} guests · ${number}` }, ...current.audit],
    }), `${table.name} opened`);
    setSelectedTableId(table.id);
    setSelectedItemIds([]);
    setOpenTableId(null);
    pulseAutosave();
  };

  const markTableClean = (table: RestaurantTable) => {
    if (table.status !== "Needs Cleaning") return;
    const now = nowIso();
    updateState((current) => ({
      ...current,
      tables: current.tables.map((candidate) => candidate.id === table.id
        ? { ...candidate, status: "Available", guests: 0, waiter: "", orderId: undefined, occupiedAt: undefined }
        : candidate),
      audit: [{ id: makeId("audit"), at: now, actor: actorName, action: "Table cleaned", detail: `${table.name} marked available` }, ...current.audit],
    }), `${table.name} is available`);
    notify(`${table.name} is ready for guests`, "success");
  };

  const updateGuestCount = (next: number) => {
    if (!requireEditableOrder() || !activeOrder || !selectedTable) return;
    const safe = Math.max(1, Math.min(selectedTable.seats, next));
    const now = nowIso();
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id ? { ...order, guestCount: safe, updatedAt: now } : order),
      tables: current.tables.map((table) => table.id === selectedTable.id ? { ...table, guests: safe } : table),
    }));
    pulseAutosave();
  };

  const addItem = (menuItem: MenuItem, quantity: number, modifiers: Modifier[], note: string) => {
    if (!requireEditableOrder() || !activeOrder) return;
    const itemId = makeId("item");
    const now = nowIso();
    const item: OrderItem = {
      id: itemId,
      menuItemId: menuItem.id,
      name: menuItem.name,
      originalPrice: menuItem.price,
      taxRate: menuItem.taxRate,
      quantity,
      modifiers,
      notes: note.trim(),
      allergens: menuItem.allergens,
      station: menuItem.station,
      status: "Draft",
    };
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id
        ? { ...order, items: [...order.items, item], updatedAt: now }
        : order),
    }));
    setSelectedItemIds((ids) => [...ids, itemId]);
    pulseAutosave();
  };

  const chooseMenuItem = (menuItem: MenuItem) => {
    if (!requireEditableOrder() || !activeOrder || menuItem.availability !== "Available") return;
    if (menuItem.modifiers.length) {
      setEditor({ mode: "new", menuItemId: menuItem.id, quantity: 1, modifierIds: [], note: "" });
    } else {
      addItem(menuItem, 1, [], "");
    }
  };

  const editItem = (item: OrderItem) => {
    if (!requireEditableOrder() || !editableStatuses.includes(item.status)) return;
    setEditor({
      mode: "edit",
      menuItemId: item.menuItemId,
      orderItemId: item.id,
      quantity: item.quantity,
      modifierIds: item.modifiers.map((modifier) => modifier.id),
      note: item.notes,
    });
  };

  const saveEditor = () => {
    if (!editor || !requireEditableOrder() || !activeOrder) return;
    const menuItem = state.menu.find((item) => item.id === editor.menuItemId);
    if (!menuItem) return;
    const modifiers = menuItem.modifiers.filter((modifier) => editor.modifierIds.includes(modifier.id));
    if (editor.mode === "new") {
      addItem(menuItem, editor.quantity, modifiers, editor.note);
    } else if (editor.orderItemId) {
      const now = nowIso();
      updateState((current) => ({
        ...current,
        orders: current.orders.map((order) => order.id === activeOrder.id
          ? {
              ...order,
              updatedAt: now,
              items: order.items.map((item) => item.id === editor.orderItemId
                ? { ...item, quantity: editor.quantity, modifiers, notes: editor.note.trim() }
                : item),
            }
          : order),
      }));
      pulseAutosave();
    }
    setEditor(null);
  };

  const changeQuantity = (item: OrderItem, delta: number) => {
    if (!requireEditableOrder() || !activeOrder || !editableStatuses.includes(item.status)) return;
    const next = item.quantity + delta;
    if (next <= 0) {
      removeItem(item.id);
      return;
    }
    const now = nowIso();
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id
        ? { ...order, updatedAt: now, items: order.items.map((line) => line.id === item.id ? { ...line, quantity: next } : line) }
        : order),
    }));
    pulseAutosave();
  };

  const removeItem = (itemId: string) => {
    if (!requireEditableOrder() || !activeOrder) return;
    const item = activeOrder.items.find((line) => line.id === itemId);
    if (!item || !editableStatuses.includes(item.status)) return;
    const now = nowIso();
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id
        ? { ...order, updatedAt: now, items: order.items.filter((line) => line.id !== itemId) }
        : order),
    }));
    setSelectedItemIds((ids) => ids.filter((id) => id !== itemId));
    pulseAutosave();
  };

  const toggleSelected = (itemId: string) => {
    setSelectedItemIds((ids) => ids.includes(itemId) ? ids.filter((id) => id !== itemId) : [...ids, itemId]);
  };

  const holdSelected = () => {
    if (!requireEditableOrder() || !activeOrder) return;
    const selected = new Set(selectedItemIds);
    const heldCount = activeOrder.items.filter((item) => selected.has(item.id) && item.status === "Draft").length;
    if (!heldCount) return;
    const now = nowIso();
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id
        ? { ...order, updatedAt: now, items: order.items.map((item) => selected.has(item.id) && item.status === "Draft" ? { ...item, status: "Held" } : item) }
        : order),
      audit: [{ id: makeId("audit"), at: now, actor: actorName, action: "Items held", detail: `${heldCount} item line${heldCount === 1 ? "" : "s"} held on ${activeOrder.number}` }, ...current.audit],
    }));
    setSelectedItemIds((ids) => ids.filter((id) => !selected.has(id)));
    notify(`${heldCount} item${heldCount === 1 ? "" : "s"} held`, "info");
    pulseAutosave();
  };

  const releaseItem = (itemId: string) => {
    if (!requireEditableOrder() || !activeOrder) return;
    const now = nowIso();
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id
        ? { ...order, updatedAt: now, items: order.items.map((item) => item.id === itemId && item.status === "Held" ? { ...item, status: "Draft" } : item) }
        : order),
    }));
    setSelectedItemIds((ids) => ids.includes(itemId) ? ids : [...ids, itemId]);
    pulseAutosave();
  };

  const sendToKitchen = () => {
    if (!requireEditableOrder() || !activeOrder || !selectedTable) return;
    const chosen = activeOrder.items.filter((item) => selectedItemIds.includes(item.id) && item.status === "Draft");
    if (!chosen.length) return;
    const now = nowIso();
    const chosenIds = new Set(chosen.map((item) => item.id));
    const byStation = chosen.reduce<Record<string, string[]>>((groups, item) => {
      groups[item.station] = [...(groups[item.station] ?? []), item.id];
      return groups;
    }, {});
    const ticketNumber = state.tickets.reduce((highest, ticket) => Math.max(highest, ticket.number), 0) + 1;
    const newTickets = Object.entries(byStation).map(([station, itemIds]) => ({
      id: makeId("kot"),
      number: ticketNumber,
      orderId: activeOrder.id,
      tableLabel: selectedTable.id,
      orderType: activeOrder.type,
      waiter: activeOrder.waiter,
      station,
      itemIds,
      status: "New" as const,
      sentAt: now,
    }));
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id
        ? {
            ...order,
            status: "Sent to Kitchen",
            updatedAt: now,
            items: order.items.map((item) => chosenIds.has(item.id) ? { ...item, status: "New", sentAt: now } : item),
            history: [...order.history, { status: "Sent to Kitchen", at: now, by: actorName }],
          }
        : order),
      tables: current.tables.map((table) => table.id === selectedTable.id ? { ...table, status: "Ordered" } : table),
      tickets: [...current.tickets, ...newTickets],
      audit: [{ id: makeId("audit"), at: now, actor: actorName, action: "KOT sent", detail: `${activeOrder.number} · ${chosen.reduce((sum, item) => sum + item.quantity, 0)} items · ${Object.keys(byStation).join(", ")}` }, ...current.audit],
      notifications: [{ id: makeId("notice"), at: now, title: `KOT #${ticketNumber} sent`, body: `${selectedTable.name} · ${newTickets.length} station${newTickets.length === 1 ? "" : "s"}`, tone: "info", read: false }, ...current.notifications],
    }), `KOT sent to ${newTickets.length} station${newTickets.length === 1 ? "" : "s"}`);
    setSelectedItemIds((ids) => ids.filter((id) => !chosenIds.has(id)));
  };

  const updateOrderNote = (value: string) => {
    if (!requireEditableOrder() || !activeOrder) return;
    const now = nowIso();
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id ? { ...order, orderNote: value, updatedAt: now } : order),
    }));
    pulseAutosave();
  };

  const markServed = () => {
    if (!requireOpenBusinessDay("serving an order") || !activeOrder || !selectedTable || activeOrder.status !== "Ready") return;
    if (activeOrder.items.some((item) => item.status !== "Ready" && item.status !== "Served")) {
      notify("Every item must be prepared before the order can be served.", "warning");
      return;
    }
    const now = nowIso();
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id
        ? {
            ...order,
            status: "Served",
            updatedAt: now,
            items: order.items.map((item) => item.status === "Ready" ? { ...item, status: "Served" } : item),
            history: [...order.history, { status: "Served", at: now, by: actorName }],
          }
        : order),
      tickets: current.tickets.map((ticket) => ticket.orderId === activeOrder.id && ticket.status === "Ready" ? { ...ticket, status: "Served" } : ticket),
      tables: current.tables.map((table) => table.id === selectedTable.id ? { ...table, status: "Occupied" } : table),
      audit: [{ id: makeId("audit"), at: now, actor: actorName, action: "Order served", detail: `${activeOrder.number} · ${selectedTable.name}` }, ...current.audit],
    }), `${selectedTable.name} marked served`);
  };

  const requestBill = () => {
    if (!requireOpenBusinessDay("requesting a bill") || !activeOrder || !selectedTable || activeOrder.status !== "Served") return;
    if (activeOrder.items.some((item) => item.status === "Draft" || item.status === "Held")) {
      notify("Send or remove every draft and held item before requesting the bill.", "warning");
      return;
    }
    const now = nowIso();
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id
        ? { ...order, status: "Bill Requested", updatedAt: now, history: [...order.history, { status: "Bill Requested", at: now, by: actorName }] }
        : order),
      tables: current.tables.map((table) => table.id === selectedTable.id ? { ...table, status: "Bill Requested" } : table),
      notifications: [{ id: makeId("notice"), at: now, title: `${selectedTable.name} requested the bill`, body: `${activeOrder.number} · ${formatCurrency(total, current)}`, tone: "info", read: false }, ...current.notifications],
      audit: [{ id: makeId("audit"), at: now, actor: actorName, action: "Bill requested", detail: `${activeOrder.number} · ${selectedTable.name}` }, ...current.audit],
    }), `Bill ready for ${selectedTable.name}`);
  };

  const applyDiscount = () => {
    if (!requireEditableOrder() || !activeOrder) return;
    const percent = Number(discountPercent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      setDiscountError("Enter a percentage from 0 to 100.");
      return;
    }
    const needsApproval = percent > state.settings.discountApprovalThreshold;
    if (needsApproval && !canApproveDiscount) {
      setDiscountError("A signed-in manager or supervisor must approve this discount.");
      return;
    }
    if (percent > 0 && !discountReason.trim()) {
      setDiscountError("Add a reason for this discount.");
      return;
    }
    const amount = orderSubtotal(activeOrder) * percent / 100;
    const now = nowIso();
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === activeOrder.id
        ? { ...order, discount: amount, discountReason: discountReason.trim() || undefined, updatedAt: now }
        : order),
      audit: [{
        id: makeId("audit"),
        at: now,
        actor: actorName,
        action: percent === 0 ? "Discount removed" : "Discount applied",
        detail: `${percent}% (${formatCurrency(amount, current)}) on ${activeOrder.number}${discountReason.trim() ? ` · ${discountReason.trim()}` : ""}`,
      }, ...current.audit],
    }), percent === 0 ? "Discount removed" : "Discount applied");
    setDiscountOpen(false);
    setDiscountError("");
    pulseAutosave();
  };

  const recordPayment = () => {
    if (paymentLock.current) return;
    if (!requireOpenBusinessDay("taking payment") || !activeOrder) return;
    if (activeOrder.status !== "Bill Requested") {
      setPaymentError("Payment is available only after the bill is requested.");
      notify("Request the bill before taking payment.", "warning");
      return;
    }
    if (activeOrder.items.some((item) => item.status === "Draft" || item.status === "Held")) {
      setPaymentError("Send or remove every draft and held item before taking payment.");
      notify("Draft or held items must be resolved before payment.", "warning");
      return;
    }
    const amount = Number(paymentAmount || balance);
    if (!Number.isFinite(amount) || amount <= 0) {
      setPaymentError("Enter a payment amount greater than zero.");
      return;
    }
    if (amount > balance + 0.01) {
      setPaymentError(`Amount cannot exceed the ${formatCurrency(balance, state)} balance.`);
      return;
    }
    const now = nowIso();
    const complete = paid + amount >= total - 0.01;
    paymentLock.current = true;
    setPaymentBusy(true);
    updateState((current) => {
      const liveOrder = current.orders.find((order) => order.id === activeOrder.id);
      if (!liveOrder || liveOrder.status !== "Bill Requested" || liveOrder.items.some((item) => item.status === "Draft" || item.status === "Held")) return current;
      const livePaid = liveOrder.payments.reduce((sum, payment) => sum + payment.amount, 0);
      const liveTotal = orderTotal(liveOrder, current);
      const liveBalance = Math.max(0, liveTotal - livePaid);
      if (amount <= 0 || amount > liveBalance + 0.01) return current;
      const liveComplete = livePaid + amount >= liveTotal - 0.01;
      return {
        ...current,
        orders: current.orders.map((order) => order.id === liveOrder.id
          ? {
              ...order,
              status: liveComplete ? "Paid" : order.status,
              updatedAt: now,
              payments: [...order.payments, { id: makeId("pay"), method: paymentMethod, amount, timestamp: now }],
              history: liveComplete ? [...order.history, { status: "Paid", at: now, by: actorName }] : order.history,
            }
          : order),
        tables: current.tables.map((table) => table.id === liveOrder.tableId
          ? { ...table, status: liveComplete ? "Paid" : "Payment Pending" }
          : table),
        audit: [{ id: makeId("audit"), at: now, actor: actorName, action: liveComplete ? "Payment completed" : "Split payment received", detail: `${paymentMethod} · ${formatCurrency(amount, current)} · ${liveOrder.number}` }, ...current.audit],
        notifications: liveComplete
          ? [{ id: makeId("notice"), at: now, title: "Payment complete", body: `${liveOrder.number} · ${formatCurrency(livePaid + amount, current)} received`, tone: "success", read: false }, ...current.notifications]
          : current.notifications,
      };
    }, complete ? "Payment complete" : "Split payment added");
    window.setTimeout(() => { paymentLock.current = false; setPaymentBusy(false); }, 900);
    setPaymentError("");
    setPaymentAmount("");
    if (complete) {
      setPaymentOpen(false);
      setReceiptOrderId(activeOrder.id);
      notify("Payment complete — receipt ready", "success");
    } else {
      notify(`${paymentMethod} payment added`, "success");
    }
  };

  const openDiscountEditor = () => {
    if (!requireEditableOrder() || !activeOrder) return;
    setDiscountOpen(true);
    setDiscountReason(activeOrder.discountReason ?? "");
    setDiscountError("");
  };

  const openPaymentEditor = () => {
    if (!requireOpenBusinessDay("taking payment") || !activeOrder) return;
    if (!canAcceptPayment) {
      notify("Your signed-in role cannot accept payments. Ask a cashier or manager.", "warning");
      return;
    }
    if (activeOrder.status !== "Bill Requested") {
      notify("Request the bill before taking payment.", "warning");
      return;
    }
    if (hasUnsentItems) {
      notify("Send or remove every draft and held item before taking payment.", "warning");
      return;
    }
    setPaymentOpen(true);
    setPaymentAmount(balance.toFixed(2));
    setPaymentError("");
  };

  const finishTable = () => {
    if (!receiptOrder) return;
    const now = nowIso();
    updateState((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id === receiptOrder.id
        ? { ...order, status: "Closed", closedAt: now, updatedAt: now, history: [...order.history, { status: "Closed", at: now, by: actorName }] }
        : order),
      tables: current.tables.map((table) => table.id === receiptOrder.tableId ? { ...table, status: "Needs Cleaning" } : table),
      audit: [{ id: makeId("audit"), at: now, actor: actorName, action: "Order closed", detail: `${receiptOrder.number} · table queued for cleaning` }, ...current.audit],
    }), "Order closed");
    setReceiptOrderId(null);
    notify("Table added to the cleaning queue", "info");
  };

  const editorMenuItem = editor ? state.menu.find((item) => item.id === editor.menuItemId) : undefined;
  const discountNeedsApproval = Number(discountPercent) > state.settings.discountApprovalThreshold;
  const draftCount = activeOrder?.items.filter((item) => item.status === "Draft").length ?? 0;
  const selectedDraftCount = activeOrder?.items.filter((item) => item.status === "Draft" && selectedItemIds.includes(item.id)).length ?? 0;

  return (
    <main className={styles.posApp}>
      <header className={styles.posHeader}>
        <div className={styles.posBrand}>
          <span className={styles.brandTile} aria-hidden="true">R</span>
          <div><strong>{state.settings.name}</strong><small>Employee point of sale</small></div>
        </div>
        <nav className={styles.workspaceSwitch} aria-label="Switch workspace">
          {canSwitchOperations && <button type="button" onClick={() => switchWorkspace("manager")}>Manager</button>}
          <button type="button" className={styles.workspaceActive} aria-current="page">POS</button>
          {canSwitchOperations && <button type="button" onClick={() => switchWorkspace("kitchen")}>Kitchen</button>}
        </nav>
        <div className={styles.posHeaderMeta}>
          <span className={`${styles.saveIndicator} ${saveState === "Saving" ? styles.saveBusy : ""}`}>
            <i aria-hidden="true" />{saveState === "Saving" ? "Saving draft…" : "Draft autosaved"}
          </span>
          <div className={styles.staffChip}><span>{actorName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</span><div><strong>{actorName}</strong><small>{actor.role} · Signed in</small></div></div>
        </div>
      </header>

      <section className={styles.tableRail} aria-labelledby="floor-table-heading">
        <div className={styles.tableRailTitle}>
          <div><span className={styles.overline}>Floor</span><strong id="floor-table-heading">Choose a table</strong></div>
          <span>{state.tables.filter((table) => table.status === "Available").length} available</span>
        </div>
        <div className={styles.tableScroller}>
          {state.tables.map((table) => (
            <article key={table.id} className={`${styles.tableChip} ${styles[tableTone[table.status]]} ${selectedTableId === table.id ? styles.tableSelected : ""}`}>
              <button type="button" className={styles.tableChipMain} onClick={() => selectTable(table)} aria-pressed={selectedTableId === table.id}>
                <span><strong>{table.id}</strong><i aria-hidden="true" /></span>
                <b>{table.guests ? `${table.guests} guests` : `${table.seats} seats`}</b>
                <small>{table.status}</small>
              </button>
              {table.status === "Needs Cleaning" && (
                <button type="button" className={styles.cleanButton} onClick={() => markTableClean(table)}>Mark clean</button>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className={styles.posGrid} aria-label="Order entry workspace">
        <aside className={styles.categoryPanel}>
          <div className={styles.panelLabel}><span>01</span><strong>Categories</strong></div>
          <div className={styles.categoryList} role="list">
            {state.categories.map((item) => {
              const count = item === "Popular" ? state.menu.filter((menuItem) => menuItem.popular).length : state.menu.filter((menuItem) => menuItem.category === item).length;
              return (
                <button key={item} type="button" className={category === item ? styles.categoryActive : ""} onClick={() => { setCategory(item); setSearch(""); }}>
                  <span>{item}</span><small>{count}</small>
                </button>
              );
            })}
          </div>
          <div className={styles.categoryFooter}>
            <span className={styles.legendVeg}>●</span> Veg
            <span className={styles.legendNonVeg}>●</span> Non-veg
          </div>
        </aside>

        <section className={styles.menuPanel}>
          <div className={styles.menuToolbar}>
            <div>
              <span className={styles.overline}>Menu</span>
              <h1>{search ? "Search results" : category}</h1>
              <p>{filteredMenu.length} dishes · tap to add</p>
            </div>
            <label className={styles.searchBox}>
              <span aria-hidden="true">⌕</span>
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search dishes, categories…" aria-label="Search menu" />
              {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search">×</button>}
            </label>
          </div>
          {!activeOrder && (
            <div className={styles.orderPrompt} role="status">
              <span aria-hidden="true">↑</span>
              <div><strong>{paidLinkedOrder ? "Payment complete — finish the table" : "Select or open a table first"}</strong><small>{paidLinkedOrder ? "Reopen the receipt from the order panel, then send the table to cleaning." : "Menu items unlock when an active order is selected."}</small></div>
            </div>
          )}
          {!state.settings.businessDayOpen && (
            <div className={styles.orderPrompt} role="status">
              <span aria-hidden="true">×</span>
              <div><strong>Business day closed</strong><small>Open the business day in Manager settings before entering or settling orders.</small></div>
            </div>
          )}
          <div className={styles.menuGrid}>
            {filteredMenu.map((item) => {
              const unavailable = item.availability !== "Available";
              return (
                <button key={item.id} type="button" className={`${styles.menuCard} ${unavailable ? styles.menuUnavailable : ""}`} disabled={unavailable || !activeOrder || activeOrderLocked || !state.settings.businessDayOpen} onClick={() => chooseMenuItem(item)}>
                  <span className={styles.menuCardTop}>
                    <i className={item.dietary === "Non-veg" ? styles.nonVegMark : styles.vegMark} aria-label={item.dietary}>■</i>
                    {item.popular && <em>Popular</em>}
                    <small>{item.prepMinutes} min</small>
                  </span>
                  <strong>{item.name}</strong>
                  <p>{item.description}</p>
                  {item.allergens.length > 0 && <span className={styles.allergenLine}>! Contains {item.allergens.join(", ")}</span>}
                  <span className={styles.menuCardBottom}>
                    <b>{formatCurrency(item.price, state)}</b>
                    <small>{unavailable ? item.availability : item.modifiers.length ? "Customize +" : "Add +"}</small>
                  </span>
                </button>
              );
            })}
          </div>
          {!filteredMenu.length && <div className={styles.emptyMenu}><strong>No dishes found</strong><span>Try a different name or category.</span></div>}
        </section>

        <aside className={styles.cartPanel}>
          <div className={styles.cartHeader}>
            <div>
              <span className={styles.overline}>Current order</span>
              <h2>{selectedTable?.name ?? "No table"}</h2>
              <p>{activeOrder?.number ?? "Choose a table to begin"}</p>
            </div>
            {activeOrder && <span className={styles.orderStatus}>{activeOrder.status}</span>}
          </div>

          {activeOrder && selectedTable ? (
            <>
              <div className={styles.guestControl}>
                <span><small>Guests</small><strong>{activeOrder.guestCount}</strong></span>
                <div><button type="button" disabled={activeOrderLocked || !state.settings.businessDayOpen} onClick={() => updateGuestCount(activeOrder.guestCount - 1)} aria-label="Remove guest">−</button><button type="button" disabled={activeOrderLocked || !state.settings.businessDayOpen} onClick={() => updateGuestCount(activeOrder.guestCount + 1)} aria-label="Add guest">+</button></div>
                <span><small>Waiter</small><strong>{activeOrder.waiter.split(" ")[0]}</strong></span>
              </div>
              <div className={styles.cartLineHeader}>
                <span>{activeOrder.items.length} line{activeOrder.items.length === 1 ? "" : "s"}</span>
                {draftCount > 0 && <button type="button" disabled={activeOrderLocked || !state.settings.businessDayOpen} onClick={() => setSelectedItemIds(activeOrder.items.filter((item) => item.status === "Draft").map((item) => item.id))}>Select new ({draftCount})</button>}
              </div>
              <div className={styles.cartLines}>
                {activeOrder.items.map((item) => {
                  const editable = editableStatuses.includes(item.status) && !activeOrderLocked && state.settings.businessDayOpen;
                  const draft = item.status === "Draft";
                  return (
                    <article key={item.id} className={`${styles.cartLine} ${item.status === "Held" ? styles.heldLine : ""}`}>
                      <div className={styles.cartLineTitle}>
                        <label className={styles.itemCheck} title={draft ? "Select for kitchen" : `${item.status} item`}>
                          <input type="checkbox" checked={selectedItemIds.includes(item.id)} disabled={!draft} onChange={() => toggleSelected(item.id)} />
                          <span aria-hidden="true">✓</span>
                        </label>
                        <div><strong>{item.quantity} × {item.name}</strong><small className={styles.itemStatus}>{item.status}</small></div>
                        <b>{formatCurrency(linePrice(item), state)}</b>
                      </div>
                      {item.modifiers.length > 0 && <p className={styles.modifierText}>+ {item.modifiers.map((modifier) => modifier.name).join(" · ")}</p>}
                      {item.notes && <p className={styles.noteText}>“{item.notes}”</p>}
                      {item.allergens.length > 0 && <p className={styles.cartAllergy}>! ALLERGY: {item.allergens.join(", ")}</p>}
                      <div className={styles.lineActions}>
                        {item.status === "Held" ? (
                          <button type="button" className={styles.releaseButton} disabled={!editable} onClick={() => releaseItem(item.id)}>Release to order</button>
                        ) : (
                          <div className={styles.quantityStepper} aria-label={`Quantity for ${item.name}`}><button type="button" disabled={!editable} onClick={() => changeQuantity(item, -1)}>−</button><span>{item.quantity}</span><button type="button" disabled={!editable} onClick={() => changeQuantity(item, 1)}>+</button></div>
                        )}
                        <span className={styles.lineSpacer} />
                        <button type="button" disabled={!editable} onClick={() => editItem(item)}>Edit</button>
                        <button type="button" className={styles.removeButton} disabled={!editable} onClick={() => removeItem(item.id)}>Remove</button>
                      </div>
                    </article>
                  );
                })}
                {!activeOrder.items.length && (
                  <div className={styles.emptyCart}><span aria-hidden="true">＋</span><strong>Your order is empty</strong><small>Choose a dish from the menu to add it here.</small></div>
                )}
              </div>

              <label className={styles.orderNote}>
                <span>Order note <small>visible to kitchen</small></span>
                <textarea value={activeOrder.orderNote} disabled={activeOrderLocked || !state.settings.businessDayOpen} onChange={(event) => updateOrderNote(event.target.value)} placeholder="e.g. Serve starters together" rows={2} />
              </label>

              <div className={styles.kotActions}>
                <button type="button" className={styles.holdButton} disabled={!selectedDraftCount || activeOrderLocked || !state.settings.businessDayOpen} onClick={holdSelected}>Hold selected</button>
                <button type="button" className={styles.sendButton} disabled={!selectedDraftCount || activeOrderLocked || !state.settings.businessDayOpen} onClick={sendToKitchen}>Send {selectedDraftCount || ""} to kitchen <span>→</span></button>
              </div>

              <div className={styles.billSummary}>
                <div><span>Subtotal</span><strong>{formatCurrency(orderSubtotal(activeOrder), state)}</strong></div>
                <div><span>{state.settings.taxName} · item rates</span><strong>{formatCurrency(orderTax(activeOrder, state), state)}</strong></div>
                <div><span>Service · {activeOrder.serviceChargeRate}%</span><strong>{formatCurrency(orderService(activeOrder), state)}</strong></div>
                {activeOrder.discount > 0 && <div className={styles.discountRow}><span>Discount · {activeOrder.discountReason}</span><strong>−{formatCurrency(activeOrder.discount, state)}</strong></div>}
                <div className={styles.billTotal}><span>Total</span><strong>{formatCurrency(total, state)}</strong></div>
                {paid > 0 && <div><span>Paid</span><strong>−{formatCurrency(paid, state)}</strong></div>}
                {paid > 0 && <div className={styles.balanceRow}><span>Balance</span><strong>{formatCurrency(balance, state)}</strong></div>}
              </div>

              <div className={styles.checkoutActions}>
                {activeOrder.status === "Ready" && <button type="button" onClick={markServed}>Mark served</button>}
                {activeOrder.status === "Served" && <button type="button" onClick={requestBill}>Bill</button>}
                <button type="button" disabled={activeOrderLocked || !state.settings.businessDayOpen} onClick={openDiscountEditor}>Discount</button>
                <button type="button" onClick={() => setReceiptOrderId(activeOrder.id)} disabled={!activeOrder.payments.length}>Receipt</button>
                <button type="button" className={styles.payButton} title={canAcceptPayment ? undefined : "Cashier or manager permission required"} disabled={!activeOrder.items.length || balance <= 0 || activeOrder.status !== "Bill Requested" || !canAcceptPayment} onClick={openPaymentEditor}>Pay {formatCurrency(balance, state)}</button>
              </div>
            </>
          ) : (
            <div className={styles.noOrder}>
              <span aria-hidden="true">R</span>
              <strong>{paidLinkedOrder ? `${paidLinkedOrder.number} is paid` : "No active order"}</strong>
              <p>{paidLinkedOrder ? "Review the receipt and finish the order to move this table into cleaning." : "Select an occupied table or open an available one to start service."}</p>
              {paidLinkedOrder && <button type="button" className={styles.sendButton} onClick={() => setReceiptOrderId(paidLinkedOrder.id)}>Open receipt & finish</button>}
            </div>
          )}
        </aside>
      </section>

      {openTableId && (
        <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpenTableId(null); }}>
          <section className={styles.compactModal} role="dialog" aria-modal="true" aria-labelledby="open-table-title">
            <button type="button" className={styles.modalClose} onClick={() => setOpenTableId(null)} aria-label="Close">×</button>
            <span className={styles.modalKicker}>New dine-in order</span>
            <h2 id="open-table-title">Open {state.tables.find((table) => table.id === openTableId)?.name}</h2>
            <p>Set the cover count. The order will be assigned to {actorName}.</p>
            <span className={styles.fieldLabel}>Guest count</span>
            <div className={styles.largeStepper}>
              <button type="button" onClick={() => setGuestCount((count) => Math.max(1, count - 1))} aria-label="Remove guest">−</button>
              <strong>{guestCount}<small>guests</small></strong>
              <button type="button" onClick={() => setGuestCount((count) => Math.min(state.tables.find((table) => table.id === openTableId)?.seats ?? 1, count + 1))} aria-label="Add guest">+</button>
            </div>
            <button type="button" className={styles.modalPrimary} onClick={openTable}>Open table & start order</button>
          </section>
        </div>
      )}

      {editor && editorMenuItem && (
        <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditor(null); }}>
          <section className={styles.itemModal} role="dialog" aria-modal="true" aria-labelledby="item-editor-title">
            <button type="button" className={styles.modalClose} onClick={() => setEditor(null)} aria-label="Close">×</button>
            <span className={styles.modalKicker}>{editor.mode === "new" ? "Customize item" : "Edit item"}</span>
            <h2 id="item-editor-title">{editorMenuItem.name}</h2>
            <p className={styles.itemDescription}>{editorMenuItem.description}</p>
            {editorMenuItem.allergens.length > 0 && <div className={styles.allergyAlert}><strong>Allergy notice</strong><span>Contains {editorMenuItem.allergens.join(", ")}. Confirm with the guest.</span></div>}
            {editorMenuItem.modifiers.length > 0 && (
              <fieldset className={styles.modifierGroup}>
                <legend>Modifiers <small>Choose any</small></legend>
                {editorMenuItem.modifiers.map((modifier) => (
                  <label key={modifier.id}>
                    <input type="checkbox" checked={editor.modifierIds.includes(modifier.id)} onChange={() => setEditor((current) => current ? { ...current, modifierIds: current.modifierIds.includes(modifier.id) ? current.modifierIds.filter((id) => id !== modifier.id) : [...current.modifierIds, modifier.id] } : current)} />
                    <span aria-hidden="true">✓</span><strong>{modifier.name}</strong><small>{modifier.price ? `+ ${formatCurrency(modifier.price, state)}` : "No charge"}</small>
                  </label>
                ))}
              </fieldset>
            )}
            <label className={styles.modalTextField}>
              <span>Special note <small>sent to the kitchen</small></span>
              <textarea rows={3} value={editor.note} onChange={(event) => setEditor((current) => current ? { ...current, note: event.target.value } : current)} placeholder="e.g. No onions, sauce on the side" />
            </label>
            <div className={styles.editorFooter}>
              <div className={styles.largeStepper}>
                <button type="button" onClick={() => setEditor((current) => current ? { ...current, quantity: Math.max(1, current.quantity - 1) } : current)}>−</button>
                <strong>{editor.quantity}<small>quantity</small></strong>
                <button type="button" onClick={() => setEditor((current) => current ? { ...current, quantity: Math.min(20, current.quantity + 1) } : current)}>+</button>
              </div>
              <button type="button" className={styles.modalPrimary} onClick={saveEditor}>
                {editor.mode === "new" ? "Add to order" : "Save changes"}
                <span>{formatCurrency((editorMenuItem.price + editorMenuItem.modifiers.filter((modifier) => editor.modifierIds.includes(modifier.id)).reduce((sum, modifier) => sum + modifier.price, 0)) * editor.quantity, state)}</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {discountOpen && activeOrder && (
        <div className={styles.modalBackdrop} role="presentation">
          <section className={styles.compactModal} role="dialog" aria-modal="true" aria-labelledby="discount-title">
            <button type="button" className={styles.modalClose} onClick={() => setDiscountOpen(false)} aria-label="Close">×</button>
            <span className={styles.modalKicker}>Order adjustment</span>
            <h2 id="discount-title">Apply a discount</h2>
            <p>Discounts above {state.settings.discountApprovalThreshold}% require manager approval.</p>
            <label className={styles.modalTextField}>
              <span>Percentage</span>
              <div className={styles.suffixField}><input type="number" min="0" max="100" value={discountPercent} onChange={(event) => { setDiscountPercent(event.target.value); setDiscountError(""); }} /><b>%</b></div>
            </label>
            <label className={styles.modalTextField}>
              <span>Reason</span>
              <input value={discountReason} onChange={(event) => setDiscountReason(event.target.value)} placeholder="Guest recovery, promotion…" />
            </label>
            {discountNeedsApproval && (
              <div className={styles.approvalBox}>
                <strong>Manager approval required</strong>
                <p>{canApproveDiscount ? `Approved by ${actorName}'s signed-in ${actor.role} session.` : "Ask a manager or supervisor to open this order from their signed-in session."}</p>
              </div>
            )}
            {discountError && <p className={styles.formError} role="alert">{discountError}</p>}
            <div className={styles.modalEstimate}><span>Discount value</span><strong>−{formatCurrency(orderSubtotal(activeOrder) * (Number(discountPercent) || 0) / 100, state)}</strong></div>
            <button type="button" className={styles.modalPrimary} disabled={discountNeedsApproval && !canApproveDiscount} onClick={applyDiscount}>{discountNeedsApproval ? "Approve & apply" : "Apply discount"}</button>
          </section>
        </div>
      )}

      {paymentOpen && activeOrder && (
        <div className={styles.modalBackdrop} role="presentation">
          <section className={styles.paymentModal} role="dialog" aria-modal="true" aria-labelledby="payment-title">
            <button type="button" className={styles.modalClose} onClick={() => setPaymentOpen(false)} aria-label="Close">×</button>
            <span className={styles.modalKicker}>Split or settle</span>
            <h2 id="payment-title">Take payment</h2>
            <div className={styles.paymentBalance}><span>Remaining balance</span><strong>{formatCurrency(balance, state)}</strong><small>Total {formatCurrency(total, state)} · Paid {formatCurrency(paid, state)}</small></div>
            {activeOrder.payments.length > 0 && (
              <div className={styles.paymentHistory}>
                {activeOrder.payments.map((payment, index) => <div key={payment.id}><span>Part {index + 1} · {payment.method}</span><strong>{formatCurrency(payment.amount, state)}</strong></div>)}
              </div>
            )}
            <fieldset className={styles.methodPicker}>
              <legend>Payment method</legend>
              {["Cash", "Card", "UPI", "Gift card"].map((method) => (
                <button key={method} type="button" className={paymentMethod === method ? styles.methodActive : ""} onClick={() => setPaymentMethod(method)} aria-pressed={paymentMethod === method}>{method}</button>
              ))}
            </fieldset>
            <label className={styles.modalTextField}>
              <span>Amount to collect</span>
              <div className={styles.moneyField}><b>{state.settings.currency === "INR" ? "₹" : state.settings.currency}</b><input type="number" min="0" step="0.01" value={paymentAmount} onChange={(event) => { setPaymentAmount(event.target.value); setPaymentError(""); }} /></div>
            </label>
            <div className={styles.quickAmounts}>
              <button type="button" onClick={() => setPaymentAmount((balance / 2).toFixed(2))}>Half</button>
              <button type="button" onClick={() => setPaymentAmount(balance.toFixed(2))}>Full balance</button>
            </div>
            {paymentError && <p className={styles.formError} role="alert">{paymentError}</p>}
            <button type="button" className={styles.modalPrimary} disabled={paymentBusy} onClick={recordPayment}>{paymentBusy ? "Recording payment…" : `Record ${paymentMethod} payment`}</button>
            <p className={styles.modalFootnote}>Add one method at a time. The order completes automatically when the balance reaches zero.</p>
          </section>
        </div>
      )}

      {receiptOrder && (
        <div className={`${styles.modalBackdrop} ${styles.receiptBackdrop}`} role="presentation">
          <section className={styles.receiptModal} role="dialog" aria-modal="true" aria-labelledby="receipt-title">
            <div className={styles.receiptActions}>
              <button type="button" onClick={() => setReceiptOrderId(null)}>Close</button>
              <button type="button" onClick={() => window.print()}>Print receipt</button>
            </div>
            <article className={styles.receiptPaper} id="printable-receipt">
              <header>
                <span className={styles.receiptMonogram}>R</span>
                <h2 id="receipt-title">{state.settings.name}</h2>
                <p>{state.settings.address}<br />{state.settings.phone}</p>
              </header>
              <div className={styles.receiptMeta}><span>{receiptOrder.number}</span><span>{receiptTable?.name ?? receiptOrder.type}</span><span>{new Date(receiptOrder.updatedAt).toLocaleString(state.settings.locale)}</span></div>
              <div className={styles.receiptLines}>
                {receiptOrder.items.map((item) => <div key={item.id}><span>{item.quantity} × {item.name}{item.modifiers.length ? <small>{item.modifiers.map((modifier) => modifier.name).join(", ")}</small> : null}</span><strong>{formatCurrency(linePrice(item), state)}</strong></div>)}
              </div>
              <div className={styles.receiptTotals}>
                <div><span>Subtotal</span><strong>{formatCurrency(orderSubtotal(receiptOrder), state)}</strong></div>
                <div><span>{state.settings.taxName}</span><strong>{formatCurrency(orderTax(receiptOrder, state), state)}</strong></div>
                <div><span>Service charge</span><strong>{formatCurrency(orderService(receiptOrder), state)}</strong></div>
                {receiptOrder.discount > 0 && <div><span>Discount</span><strong>−{formatCurrency(receiptOrder.discount, state)}</strong></div>}
                <div className={styles.receiptGrand}><span>Total</span><strong>{formatCurrency(orderTotal(receiptOrder, state), state)}</strong></div>
              </div>
              <div className={styles.receiptPayments}>{receiptOrder.payments.map((payment) => <div key={payment.id}><span>Paid · {payment.method}</span><strong>{formatCurrency(payment.amount, state)}</strong></div>)}</div>
              <footer><strong>Thank you</strong><p>{state.settings.receiptFooter}</p><small>Served by {receiptOrder.waiter}</small></footer>
            </article>
            {receiptOrder.status === "Paid" && <button type="button" className={styles.finishTableButton} onClick={finishTable}>Finish order · send table to cleaning</button>}
          </section>
        </div>
      )}
    </main>
  );
}

export default PosWorkspace;
