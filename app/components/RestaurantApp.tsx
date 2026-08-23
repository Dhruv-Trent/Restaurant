"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { KitchenWorkspace } from "./KitchenWorkspace";
import ManagerWorkspace from "./ManagerWorkspace";
import { PosWorkspace } from "./PosWorkspace";
import styles from "./RestaurantApp.module.css";
import { seedState } from "../seed";
import type { AuthenticatedActor, Notification, RestaurantState, StateUpdater, Workspace } from "../types";
import { makeId, nowIso } from "../utils";

const preferenceKey = "restaurant-workspace-preference";
const recoveryKey = "restaurant-pending-sync";
const unloadDraftKey = "restaurant-unload-draft";
const initialRetryDelay = 5_000;
const maximumRetryDelay = 60_000;

const localActor: AuthenticatedActor = {
  userId: "local-development-user",
  email: "local-development@restaurant.invalid",
  authMode: "local-development-fallback",
  displayName: "Local operator",
  employeeId: null,
  role: "Local development",
  permissions: ["all"],
  isOwner: true,
  isRecognizedEmployee: true,
};

class AccessDeniedError extends Error {}

function looksLikeActor(value: unknown): value is AuthenticatedActor {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<AuthenticatedActor>;
  return typeof candidate.userId === "string" && typeof candidate.email === "string" &&
    typeof candidate.displayName === "string" && typeof candidate.role === "string" &&
    Array.isArray(candidate.permissions) && typeof candidate.isOwner === "boolean";
}

function actorWorkspaces(actor: AuthenticatedActor): Workspace[] {
  if (actor.authMode === "local-development-fallback" || actor.isOwner || ["Manager", "Supervisor"].includes(actor.role)) {
    return ["manager", "pos", "kitchen"];
  }
  if (["Cashier", "Waiter"].includes(actor.role)) return ["pos"];
  if (["Kitchen Manager", "Cook", "Bartender"].includes(actor.role)) return ["kitchen"];
  return [];
}

function preferredWorkspace(fallback: Workspace): Workspace {
  if (typeof window === "undefined") return fallback;
  const route = window.location.pathname.slice(1);
  if (route === "manager" || route === "pos" || route === "kitchen") return route;
  const stored = localStorage.getItem(preferenceKey);
  return stored === "manager" || stored === "pos" || stored === "kitchen" ? stored : fallback;
}

function looksLikeState(value: unknown): value is RestaurantState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<RestaurantState>;
  return typeof candidate.version === "number" && Array.isArray(candidate.menu) && Array.isArray(candidate.tables) && Array.isArray(candidate.orders) && !!candidate.settings;
}

function actorDraftKey(key: string, actorUserId: string) {
  return `${key}:${encodeURIComponent(actorUserId)}`;
}

function readStoredState(key: string, actorUserId: string | null) {
  if (!actorUserId) return null;
  try {
    const raw = localStorage.getItem(actorDraftKey(key, actorUserId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return looksLikeState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function hasProtectedDraft(actorUserId: string | null) {
  return Boolean(readStoredState(recoveryKey, actorUserId) || readStoredState(unloadDraftKey, actorUserId));
}

function protectDirtyDraft(next: RestaurantState, actorUserId: string | null) {
  if (!actorUserId) return;
  try {
    const serialized = JSON.stringify(next);
    const scopedRecoveryKey = actorDraftKey(recoveryKey, actorUserId);
    const unresolvedRecovery = localStorage.getItem(scopedRecoveryKey);
    if (!unresolvedRecovery || unresolvedRecovery === serialized) {
      localStorage.setItem(scopedRecoveryKey, serialized);
      return;
    }
    localStorage.setItem(actorDraftKey(unloadDraftKey, actorUserId), serialized);
  } catch {
    // Unload storage is best effort; there is no safe synchronous fallback.
  }
}

function clearMatchingProtectedDraft(next: RestaurantState, actorUserId: string | null) {
  if (!actorUserId) return;
  try {
    const serialized = JSON.stringify(next);
    const scopedRecoveryKey = actorDraftKey(recoveryKey, actorUserId);
    const scopedUnloadKey = actorDraftKey(unloadDraftKey, actorUserId);
    if (localStorage.getItem(scopedRecoveryKey) === serialized) localStorage.removeItem(scopedRecoveryKey);
    if (localStorage.getItem(scopedUnloadKey) === serialized) localStorage.removeItem(scopedUnloadKey);
  } catch {
    // The successful shared save remains authoritative if storage is unavailable.
  }
}

export function RestaurantApp({ initialWorkspace = "manager" }: { initialWorkspace?: Workspace }) {
  const [workspace, setWorkspace] = useState<Workspace>(() => preferredWorkspace(initialWorkspace));
  const [state, setState] = useState<RestaurantState>(seedState);
  const [actor, setActor] = useState<AuthenticatedActor>(localActor);
  const [connection, setConnection] = useState<"connecting" | "online" | "saving" | "offline">("connecting");
  const [toast, setToast] = useState<{ message: string; tone: Notification["tone"] } | null>(null);
  const [accessDenied, setAccessDenied] = useState<string | null>(null);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [ready, setReady] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestState = useRef(state);
  const actorIdentity = useRef<string | null>(null);
  const serverRevision = useRef<number | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const dirty = useRef(false);
  const saveInFlight = useRef(false);
  const queuedSave = useRef<RestaurantState | null>(null);
  const saveInterrupted = useRef(false);
  const retryAfter = useRef(0);
  const retryDelay = useRef(initialRetryDelay);

  const showToast = useCallback((message: string, tone: Notification["tone"] = "success") => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const persist = useCallback(async (next: RestaurantState) => {
    saveInterrupted.current = false;
    setConnection("saving");
    try {
      if (serverRevision.current === null) throw new Error("The shared state is not ready yet.");
      const write = (expectedRevision: number) => fetch("/api/state", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ state: next, expectedRevision }),
      });
      const response = await write(serverRevision.current);
      if (response.status === 409) {
        protectDirtyDraft(next, actorIdentity.current);
        setRecoveryAvailable(true);
        saveInterrupted.current = true;
        const latestResponse = await fetch("/api/state", { cache: "no-store" });
        if (!latestResponse.ok) throw new Error("The latest shared state could not be loaded.");
        const latest = await latestResponse.json() as { state?: unknown; revision?: number; actor?: unknown };
        if (!looksLikeState(latest.state) || typeof latest.revision !== "number") throw new Error("The latest shared state was invalid.");
        latestState.current = latest.state;
        serverRevision.current = latest.revision;
        setState(latest.state);
        if (looksLikeActor(latest.actor)) {
          actorIdentity.current = latest.actor.userId;
          setActor(latest.actor);
        }
        dirty.current = false;
        retryAfter.current = 0;
        retryDelay.current = initialRetryDelay;
        setConnection("online");
        showToast("Another session saved first. Latest data was reloaded; your pending edit remains protected locally.", "warning");
        return;
      }
      if (response.status === 403) {
        const forbidden = await response.json() as { error?: { code?: string; message?: string } };
        if (forbidden.error?.code === "FORBIDDEN_STATE_CHANGE") {
          saveInterrupted.current = true;
          const latestResponse = await fetch("/api/state", { cache: "no-store" });
          const latest = latestResponse.ok ? await latestResponse.json() as { state?: unknown; revision?: number } : null;
          if (latest && looksLikeState(latest.state) && typeof latest.revision === "number") {
            latestState.current = latest.state;
            serverRevision.current = latest.revision;
            setState(latest.state);
            dirty.current = false;
            retryAfter.current = 0;
            retryDelay.current = initialRetryDelay;
            setConnection("online");
          } else {
            protectDirtyDraft(next, actorIdentity.current);
            setRecoveryAvailable(true);
            retryAfter.current = Number.POSITIVE_INFINITY;
          }
          showToast(forbidden.error.message ?? "Your role does not allow that change.", "warning");
          return;
        }
        throw new AccessDeniedError("Your Restaurant access is no longer active.");
      }
      if (response.status === 401) throw new AccessDeniedError("Your Restaurant access is no longer active.");
      if (!response.ok) throw new Error(`Save failed (${response.status})`);
      const payload = await response.json() as { state?: unknown; revision?: number; actor?: unknown };
      if (typeof payload.revision === "number") serverRevision.current = payload.revision;
      if (looksLikeActor(payload.actor)) {
        actorIdentity.current = payload.actor.userId;
        setActor(payload.actor);
      }
      const persisted = looksLikeState(payload.state) ? payload.state : next;
      const latestWasPersisted = JSON.stringify(latestState.current) === JSON.stringify(next);
      if (latestWasPersisted) {
        latestState.current = persisted;
        setState(persisted);
      }
      dirty.current = !latestWasPersisted;
      clearMatchingProtectedDraft(next, actorIdentity.current);
      setRecoveryAvailable(hasProtectedDraft(actorIdentity.current));
      retryAfter.current = 0;
      retryDelay.current = initialRetryDelay;
      setConnection("online");
      channel.current?.postMessage({ type: "revision", revision: serverRevision.current });
    } catch (error) {
      if (error instanceof AccessDeniedError) {
        saveInterrupted.current = true;
        protectDirtyDraft(next, actorIdentity.current);
        setRecoveryAvailable(true);
        retryAfter.current = Number.POSITIVE_INFINITY;
        setAccessDenied(error.message);
        setConnection("offline");
        return;
      }
      protectDirtyDraft(next, actorIdentity.current);
      setRecoveryAvailable(true);
      saveInterrupted.current = true;
      retryAfter.current = Date.now() + retryDelay.current;
      retryDelay.current = Math.min(retryDelay.current * 2, maximumRetryDelay);
      setConnection("offline");
    }
  }, [showToast]);

  const save = useCallback(async (next: RestaurantState) => {
    queuedSave.current = next;
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    try {
      while (queuedSave.current) {
        const candidate = queuedSave.current;
        queuedSave.current = null;
        await persist(candidate);
        if (saveInterrupted.current) {
          if (queuedSave.current) {
            protectDirtyDraft(queuedSave.current, actorIdentity.current);
            setRecoveryAvailable(true);
          }
          queuedSave.current = null;
          break;
        }
        if (queuedSave.current) dirty.current = true;
      }
    } finally {
      saveInFlight.current = false;
    }
  }, [persist]);

  const updateState: StateUpdater = useCallback((recipe, message) => {
    setState((current) => {
      const computed = recipe(current);
      const next = { ...computed, version: Math.max(current.version + 1, computed.version) };
      latestState.current = next;
      dirty.current = true;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        if (!navigator.onLine || Date.now() < retryAfter.current) return;
        void save(next);
      }, 700);
      return next;
    });
    if (message) showToast(message);
  }, [save, showToast]);

  const notify = useCallback((message: string, tone: Notification["tone"] = "info") => {
    updateState((current) => ({
      ...current,
      notifications: [{ id: makeId("note"), at: nowIso(), title: message, body: "Recorded by Restaurant operations", tone, read: false }, ...current.notifications].slice(0, 30),
    }));
    showToast(message, tone);
  }, [showToast, updateState]);

  const switchWorkspace = useCallback((next: Workspace) => {
    if (!actorWorkspaces(actor).includes(next)) {
      showToast(`${actor.role} access does not include this workspace.`, "warning");
      return;
    }
    setWorkspace(next);
    localStorage.setItem(preferenceKey, next);
    window.history.pushState({}, "", next === "manager" ? "/manager" : `/${next}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [actor, showToast]);

  const downloadRecovery = useCallback(() => {
    const copies = [readStoredState(unloadDraftKey, actorIdentity.current), readStoredState(recoveryKey, actorIdentity.current)]
      .filter((candidate): candidate is RestaurantState => candidate !== null);
    if (!copies.length) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(copies[0], null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `restaurant-recovery-${nowIso().replaceAll(":", "-")}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }, []);

  const discardRecovery = useCallback(() => {
    if (actorIdentity.current) {
      localStorage.removeItem(actorDraftKey(recoveryKey, actorIdentity.current));
      localStorage.removeItem(actorDraftKey(unloadDraftKey, actorIdentity.current));
    }
    setRecoveryAvailable(false);
    showToast("Pending recovery copy discarded.", "info");
  }, [showToast]);

  useEffect(() => {
    const protectOnExit = () => {
      if (dirty.current) protectDirtyDraft(latestState.current, actorIdentity.current);
    };
    window.addEventListener("pagehide", protectOnExit);
    window.addEventListener("beforeunload", protectOnExit);
    return () => {
      window.removeEventListener("pagehide", protectOnExit);
      window.removeEventListener("beforeunload", protectOnExit);
    };
  }, []);

  useEffect(() => {
    channel.current = new BroadcastChannel("restaurant-live-state");
    channel.current.onmessage = async (event) => {
      if (event.data?.type !== "revision" || typeof event.data.revision !== "number" || dirty.current ||
        (serverRevision.current !== null && event.data.revision <= serverRevision.current)) return;
      try {
        const response = await fetch("/api/state", { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json() as { state?: unknown; revision?: number; actor?: unknown };
        if (!looksLikeState(payload.state) || typeof payload.revision !== "number" || dirty.current) return;
        latestState.current = payload.state;
        setState(payload.state);
        serverRevision.current = payload.revision;
        if (looksLikeActor(payload.actor)) {
          actorIdentity.current = payload.actor.userId;
          setActor(payload.actor);
          setRecoveryAvailable(hasProtectedDraft(payload.actor.userId));
        }
      } catch {
        // Polling remains the fallback when the immediate role-scoped refresh fails.
      }
    };

    const load = async () => {
      try {
        const response = await fetch("/api/state", { cache: "no-store" });
        if (response.status === 401 || response.status === 403) throw new AccessDeniedError("Your signed-in account is not an active Restaurant team member.");
        if (!response.ok) throw new Error("Unavailable");
        const payload = await response.json() as { state?: unknown; revision?: number; actor?: unknown };
        const incoming = payload.state ?? payload;
        if (!looksLikeState(incoming) || !looksLikeActor(payload.actor)) throw new Error("Invalid state");
        actorIdentity.current = payload.actor.userId;
        localStorage.removeItem(recoveryKey);
        localStorage.removeItem(unloadDraftKey);
        const protectedDrafts = [
          readStoredState(unloadDraftKey, payload.actor.userId),
          readStoredState(recoveryKey, payload.actor.userId),
        ]
          .filter((candidate): candidate is RestaurantState => candidate !== null);
        setRecoveryAvailable(protectedDrafts.length > 0);
        latestState.current = incoming;
        setState(incoming);
        if (typeof payload.revision === "number") serverRevision.current = payload.revision;
        setActor(payload.actor);
        const allowed = actorWorkspaces(payload.actor);
        setWorkspace((current) => {
          const resolved = allowed.includes(current) ? current : allowed[0] ?? current;
          if (resolved !== current) window.history.replaceState({}, "", resolved === "manager" ? "/manager" : `/${resolved}`);
          return resolved;
        });
        setConnection("online");
        dirty.current = false;
        if (protectedDrafts.length > 0) {
          showToast("A pending offline edit was kept in local recovery; shared data was not overwritten.", "warning");
        }
      } catch (error) {
        if (error instanceof AccessDeniedError) {
          setAccessDenied(error.message);
          setConnection("offline");
          return;
        }
        const recovered = actorIdentity.current
          ? [readStoredState(unloadDraftKey, actorIdentity.current), readStoredState(recoveryKey, actorIdentity.current)]
            .filter((candidate): candidate is RestaurantState => candidate !== null)[0]
          : null;
        if (recovered) {
          setRecoveryAvailable(true);
          latestState.current = recovered;
          setState(recovered);
          dirty.current = true;
        }
        if (!actorIdentity.current) setAccessDenied("Restaurant could not verify your signed-in account while offline.");
        setConnection("offline");
      } finally {
        setReady(true);
      }
    };
    void load();

    const retry = window.setInterval(async () => {
      if (document.hidden) return;
      if (dirty.current) {
        if (!navigator.onLine || serverRevision.current === null || saveInFlight.current || Date.now() < retryAfter.current) return;
        await save(latestState.current);
        return;
      }
      try {
        const response = await fetch("/api/state", { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json() as { state?: unknown; revision?: number; actor?: unknown };
        const incoming = payload.state ?? payload;
        const incomingRevision = typeof payload.revision === "number" ? payload.revision : null;
        if (looksLikeState(incoming) && incomingRevision !== null && (serverRevision.current === null || incomingRevision > serverRevision.current)) {
          latestState.current = incoming;
          setState(incoming);
        }
        if (typeof payload.revision === "number") serverRevision.current = payload.revision;
        if (looksLikeActor(payload.actor)) {
          actorIdentity.current = payload.actor.userId;
          setActor(payload.actor);
        }
        setConnection("online");
      } catch { setConnection("offline"); }
    }, 5000);

    const online = async () => {
      if (dirty.current && serverRevision.current !== null) {
        retryAfter.current = 0;
        retryDelay.current = initialRetryDelay;
        await save(latestState.current);
        return;
      }
      try {
        const response = await fetch("/api/state", { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json() as { state?: unknown; revision?: number; actor?: unknown };
        if (!looksLikeState(payload.state) || typeof payload.revision !== "number") return;
        if (dirty.current) {
          protectDirtyDraft(latestState.current, actorIdentity.current);
          setRecoveryAvailable(true);
          showToast("Connection restored. Shared data was reloaded; the offline edit remains in local recovery.", "warning");
        }
        latestState.current = payload.state;
        serverRevision.current = payload.revision;
        dirty.current = false;
        setState(payload.state);
        if (looksLikeActor(payload.actor)) {
          actorIdentity.current = payload.actor.userId;
          setActor(payload.actor);
        }
        setConnection("online");
      } catch { setConnection("offline"); }
    };
    window.addEventListener("online", online);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      window.clearInterval(retry);
      window.removeEventListener("online", online);
      channel.current?.close();
    };
  }, [save, showToast]);

  useEffect(() => {
    const handleHistory = () => {
      const route = window.location.pathname.slice(1);
      const requested = route === "manager" || route === "pos" || route === "kitchen" ? route : null;
      const allowed = actorWorkspaces(actor);
      const resolved = requested && allowed.includes(requested) ? requested : allowed[0];
      if (!resolved) return;
      setWorkspace(resolved);
      localStorage.setItem(preferenceKey, resolved);
      if (requested && requested !== resolved) window.history.replaceState({}, "", resolved === "manager" ? "/manager" : `/${resolved}`);
    };
    window.addEventListener("popstate", handleHistory);
    return () => window.removeEventListener("popstate", handleHistory);
  }, [actor]);

  if (!ready) {
    return <main className={styles.loading}><span>R</span><strong>Restaurant</strong><small>Opening today’s service…</small></main>;
  }

  if (accessDenied) {
    return <main className={styles.loading}><span aria-hidden="true">R</span><strong>Access required</strong><small>{accessDenied}</small></main>;
  }

  const props = { state, actor, updateState, switchWorkspace, notify };
  return (
    <>
      {workspace === "manager" && <ManagerWorkspace {...props} />}
      {workspace === "pos" && <PosWorkspace {...props} />}
      {workspace === "kitchen" && <KitchenWorkspace {...props} />}
      {recoveryAvailable && (
        <aside className={styles.recovery} role="status" aria-live="polite">
          <div><strong>Pending edit protected</strong><span>A conflict or offline edit is stored only in this browser.</span></div>
          <button type="button" onClick={downloadRecovery}>Download</button>
          <button type="button" onClick={discardRecovery}>Discard</button>
        </aside>
      )}
      <div className={`${styles.connection} ${styles[connection]}`} role="status" aria-live="polite">
        <i />{connection === "online" ? "Synced" : connection === "saving" ? "Saving changes" : connection === "connecting" ? "Connecting" : "Offline · changes protected"}
      </div>
      {toast && <div className={`${styles.toast} ${styles[toast.tone]}`} role="status">{toast.message}</div>}
    </>
  );
}
