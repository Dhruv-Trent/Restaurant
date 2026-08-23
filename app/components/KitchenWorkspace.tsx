"use client";

import { useEffect, useMemo, useState } from "react";
import type { KitchenTicket, OrderItem, TicketStatus, WorkspaceProps } from "../types";
import { elapsedMinutes, makeId, nowIso } from "../utils";
import styles from "./Operations.module.css";

const lanes: Array<{ status: TicketStatus; label: string; hint: string }> = [
  { status: "New", label: "New orders", hint: "Start the next ticket" },
  { status: "Preparing", label: "Preparing", hint: "In the kitchen now" },
  { status: "Ready", label: "Ready", hint: "Waiting for pickup" },
];

function ticketTimer(ticket: KitchenTicket) {
  const minutes = elapsedMinutes(ticket.sentAt);
  if (minutes < 1) return "JUST IN";
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hours ? `${hours}h ${String(mins).padStart(2, "0")}m` : `${String(mins).padStart(2, "0")}:${String(0).padStart(2, "0")}`;
}

function itemQuantity(items: OrderItem[]) {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}

export function KitchenWorkspace({ state, actor, updateState, switchWorkspace }: WorkspaceProps) {
  const actorName = actor.displayName;
  const canSwitchOperations = actor.isOwner || ["Owner", "Manager", "Supervisor", "Local development"].includes(actor.role);
  const [station, setStation] = useState("All stations");
  const [clock, setClock] = useState("");

  useEffect(() => {
    const updateClock = () => setClock(new Intl.DateTimeFormat(state.settings.locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date()));
    updateClock();
    const interval = setInterval(updateClock, 1000);
    return () => clearInterval(interval);
  }, [state.settings.locale]);

  const stations = useMemo(() => {
    const all = new Set([...state.menu.map((item) => item.station), ...state.tickets.map((ticket) => ticket.station)]);
    return ["All stations", ...Array.from(all).sort()];
  }, [state.menu, state.tickets]);

  const visibleTickets = state.tickets
    .filter((ticket) => ticket.status !== "Served" && (station === "All stations" || ticket.station === station))
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt));

  const advanceTicket = (ticket: KitchenTicket, nextStatus: "Preparing" | "Ready") => {
    const now = nowIso();
    updateState((current) => {
      const liveTicket = current.tickets.find((candidate) => candidate.id === ticket.id);
      if (!liveTicket || (nextStatus === "Preparing" && liveTicket.status !== "New") || (nextStatus === "Ready" && liveTicket.status !== "Preparing")) return current;
      const selectedIds = new Set(liveTicket.itemIds);
      let completedOrder = false;
      let tableId: string | undefined;
      const orders = current.orders.map((order) => {
        if (order.id !== liveTicket.orderId) return order;
        tableId = order.tableId;
        const items = order.items.map((item) => selectedIds.has(item.id)
          ? nextStatus === "Preparing"
            ? { ...item, status: "Preparing" as const, startedAt: item.startedAt ?? now }
            : { ...item, status: "Ready" as const, completedAt: now }
          : item);
        const activeItems = items.filter((item) => item.status !== "Draft" && item.status !== "Held");
        completedOrder = nextStatus === "Ready" && activeItems.length > 0 && activeItems.every((item) => item.status === "Ready" || item.status === "Served");
        const orderStatus = nextStatus === "Preparing" ? "Preparing" as const : completedOrder ? "Ready" as const : "Preparing" as const;
        const history = nextStatus === "Preparing" && order.status === "Sent to Kitchen"
          ? [
              ...order.history,
              { status: "Accepted" as const, at: now, by: actorName },
              { status: "Preparing" as const, at: now, by: actorName },
            ]
          : order.status === orderStatus
            ? order.history
            : [...order.history, { status: orderStatus, at: now, by: actorName }];
        return {
          ...order,
          items,
          status: orderStatus,
          updatedAt: now,
          history,
        };
      });
      const tableStatus = nextStatus === "Preparing" ? "Food Preparing" as const : completedOrder ? "Food Ready" as const : "Food Preparing" as const;
      const ticketCount = liveTicket.itemIds.reduce((sum, itemId) => {
        const order = current.orders.find((candidate) => candidate.id === liveTicket.orderId);
        return sum + (order?.items.find((item) => item.id === itemId)?.quantity ?? 0);
      }, 0);
      const title = nextStatus === "Preparing"
        ? `KOT #${liveTicket.number} started`
        : completedOrder
          ? `${liveTicket.tableLabel} is ready for pickup`
          : `${liveTicket.station} items are ready`;
      const body = nextStatus === "Preparing"
        ? `${liveTicket.station} · ${ticketCount} item${ticketCount === 1 ? "" : "s"}`
        : `${liveTicket.tableLabel} · KOT #${liveTicket.number} · ${liveTicket.station}`;
      return {
        ...current,
        orders,
        tickets: current.tickets.map((candidate) => candidate.id === liveTicket.id
          ? {
              ...candidate,
              status: nextStatus,
              startedAt: nextStatus === "Preparing" ? candidate.startedAt ?? now : candidate.startedAt,
              readyAt: nextStatus === "Ready" ? now : candidate.readyAt,
            }
          : candidate),
        tables: tableId ? current.tables.map((table) => table.id === tableId ? { ...table, status: tableStatus } : table) : current.tables,
        notifications: [{ id: makeId("notice"), at: now, title, body, tone: nextStatus === "Ready" ? "success" : "info", read: false }, ...current.notifications],
        audit: [{ id: makeId("audit"), at: now, actor: actorName, action: nextStatus === "Ready" ? "KOT ready" : "KOT started", detail: `KOT #${liveTicket.number} · ${liveTicket.tableLabel} · ${liveTicket.station}` }, ...current.audit],
      };
    }, nextStatus === "Preparing" ? `KOT #${ticket.number} started` : `KOT #${ticket.number} ready`);
  };

  const newCount = visibleTickets.filter((ticket) => ticket.status === "New").length;
  const prepCount = visibleTickets.filter((ticket) => ticket.status === "Preparing").length;
  const lateCount = visibleTickets.filter((ticket) => ticket.status !== "Ready" && elapsedMinutes(ticket.sentAt) >= state.settings.lateTicketMinutes).length;

  return (
    <main className={styles.kitchenApp}>
      <header className={styles.kitchenHeader}>
        <div className={styles.kitchenBrand}>
          <span className={styles.kitchenBrandTile}>R</span>
          <div><strong>{state.settings.name}</strong><small>Kitchen display system</small></div>
        </div>
        <div className={styles.kitchenPulse}>
          <span><i className={styles.pulseDot} /> Service live</span>
          <strong>{newCount} new</strong>
          <strong>{prepCount} cooking</strong>
          {lateCount > 0 && <strong className={styles.lateSummary}>{lateCount} late</strong>}
        </div>
        <nav className={`${styles.workspaceSwitch} ${styles.kitchenWorkspaceSwitch}`} aria-label="Switch workspace">
          {canSwitchOperations && <button type="button" onClick={() => switchWorkspace("manager")}>Manager</button>}
          {canSwitchOperations && <button type="button" onClick={() => switchWorkspace("pos")}>POS</button>}
          <button type="button" className={styles.workspaceActive} aria-current="page">Kitchen</button>
        </nav>
        <time className={styles.kitchenClock}>{clock}<small>{new Date().toLocaleDateString(state.settings.locale, { weekday: "short", day: "2-digit", month: "short" })}</small></time>
      </header>

      <section className={styles.stationBar} aria-labelledby="station-heading">
        <div><span className={styles.overline}>Production view</span><h1 id="station-heading">Kitchen board</h1></div>
        <div className={styles.stationFilters} role="group" aria-label="Filter by station">
          {stations.map((name) => {
            const count = state.tickets.filter((ticket) => ticket.status !== "Served" && (name === "All stations" || ticket.station === name)).length;
            return <button type="button" key={name} className={station === name ? styles.stationActive : ""} onClick={() => setStation(name)} aria-pressed={station === name}><span>{name}</span><small>{count}</small></button>;
          })}
        </div>
      </section>

      <section className={styles.kitchenBoard} aria-label={`${station} tickets`}>
        {lanes.map((lane) => {
          const tickets = visibleTickets.filter((ticket) => ticket.status === lane.status);
          return (
            <section key={lane.status} className={`${styles.kitchenLane} ${styles[`lane${lane.status}`]}`} aria-labelledby={`lane-${lane.status}`}>
              <header className={styles.laneHeader}>
                <span className={styles.laneNumber}>{String(lanes.findIndex((item) => item.status === lane.status) + 1).padStart(2, "0")}</span>
                <div><h2 id={`lane-${lane.status}`}>{lane.label}</h2><p>{lane.hint}</p></div>
                <strong>{tickets.length}</strong>
              </header>
              <div className={styles.ticketStack}>
                {tickets.map((ticket) => {
                  const order = state.orders.find((candidate) => candidate.id === ticket.orderId);
                  const items = order?.items.filter((item) => ticket.itemIds.includes(item.id)) ?? [];
                  const minutes = elapsedMinutes(ticket.sentAt);
                  const late = ticket.status !== "Ready" && minutes >= state.settings.lateTicketMinutes;
                  const critical = ticket.status !== "Ready" && minutes >= state.settings.lateTicketMinutes * 2;
                  return (
                    <article key={ticket.id} className={`${styles.ticketCard} ${late ? styles.ticketLate : ""} ${critical ? styles.ticketCritical : ""}`}>
                      <header className={styles.ticketHeader}>
                        <div><span>KOT #{ticket.number}</span><strong>{ticket.tableLabel}</strong></div>
                        <time className={styles.ticketTimer} dateTime={ticket.sentAt}>{late && <small>{critical ? "CRITICAL" : "LATE"}</small>}{ticketTimer(ticket)}</time>
                      </header>
                      <div className={styles.ticketMeta}>
                        <span>{ticket.orderType}</span><span>{ticket.station}</span><span>{itemQuantity(items)} item{itemQuantity(items) === 1 ? "" : "s"}</span>
                      </div>
                      {order?.orderNote && <div className={styles.kitchenOrderNote}><strong>ORDER NOTE</strong><span>{order.orderNote}</span></div>}
                      <div className={styles.ticketItems}>
                        {items.map((item) => (
                          <section key={item.id} className={styles.ticketItem}>
                            <div><b>{item.quantity}</b><strong>{item.name}</strong></div>
                            {item.modifiers.length > 0 && <p className={styles.kitchenModifiers}>+ {item.modifiers.map((modifier) => modifier.name).join(" · ")}</p>}
                            {item.notes && <p className={styles.kitchenItemNote}>NOTE · {item.notes}</p>}
                            {item.allergens.length > 0 && <p className={styles.kitchenAllergy}>! ALLERGY · {item.allergens.join(" · ")}</p>}
                          </section>
                        ))}
                      </div>
                      <footer className={styles.ticketFooter}>
                        <span><small>Waiter</small><strong>{ticket.waiter}</strong></span>
                        {ticket.status === "New" && <button type="button" className={styles.startTicketButton} onClick={() => advanceTicket(ticket, "Preparing")}>START <span>→</span></button>}
                        {ticket.status === "Preparing" && <button type="button" className={styles.readyTicketButton} onClick={() => advanceTicket(ticket, "Ready")}>MARK READY <span>✓</span></button>}
                        {ticket.status === "Ready" && <span className={styles.readyStamp}><i>✓</i><strong>Ready for pickup</strong><small>{ticket.readyAt ? new Date(ticket.readyAt).toLocaleTimeString(state.settings.locale, { hour: "2-digit", minute: "2-digit" }) : "Just now"}</small></span>}
                      </footer>
                    </article>
                  );
                })}
                {!tickets.length && (
                  <div className={styles.emptyLane}>
                    <span aria-hidden="true">✓</span>
                    <strong>{lane.status === "New" ? "Queue clear" : lane.status === "Preparing" ? "Nothing cooking" : "No pickups waiting"}</strong>
                    <small>{station === "All stations" ? "All stations" : station} · live updates</small>
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </section>

      <footer className={styles.kitchenFooter}>
        <span><i className={styles.newKey} /> New</span>
        <span><i className={styles.prepKey} /> Preparing</span>
        <span><i className={styles.readyKey} /> Ready</span>
        <span><i className={styles.lateKey} /> Late at {state.settings.lateTicketMinutes} min</span>
        <strong>Touch a ticket action to update the floor instantly.</strong>
      </footer>
    </main>
  );
}

export default KitchenWorkspace;
