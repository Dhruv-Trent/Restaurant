import type { KitchenTicket, MenuItem, OrderItem, RestaurantState } from "../app/types";

export const MAX_STATE_BYTES: number;
export const LOCAL_AUTH_MODE: "local-development-fallback";
export const FORWARDED_AUTH_MODE: "forwarded-authenticated-user";

export type StateAuthUser = {
  userId: string;
  email: string;
  authMode: typeof LOCAL_AUTH_MODE | typeof FORWARDED_AUTH_MODE;
};

export type ValidationFailure = {
  ok: false;
  errors: string[];
  tooLarge?: boolean;
};

export function jsonByteLength(value: unknown): number;

export function orderItemMatchesAvailableMenu(
  item: OrderItem,
  menu: MenuItem[],
): boolean;

export function newKitchenTicketNumberingError(
  currentTickets: KitchenTicket[],
  newTickets: KitchenTicket[],
): string | null;

export function validateRestaurantState(
  value: unknown,
  expectedVersion: number,
): { ok: true; value: RestaurantState } | ValidationFailure;

export function validateStateEnvelope(
  value: unknown,
  expectedVersion: number,
):
  | {
      ok: true;
      value: {
        state: RestaurantState;
        expectedRevision: number;
        stateBytes: number;
      };
    }
  | ValidationFailure;

export function isLocalDevelopmentRequest(request: Request): boolean;

export function authenticateStateRequest(request: Request):
  | { ok: true; user: StateAuthUser }
  | { ok: false; status: 401; error: string };
