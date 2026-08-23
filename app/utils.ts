import type { Order, RestaurantState } from "./types";

export const nowIso = () => new Date().toISOString();
export const makeId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
export const formatCurrency = (amount: number, state: RestaurantState) => {
  try {
    return new Intl.NumberFormat(state.settings.locale, { style: "currency", currency: state.settings.currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${state.settings.currency || "¤"} ${amount.toFixed(2)}`;
  }
};
export const orderSubtotal = (order: Order) => order.items.reduce((total, item) => total + (item.originalPrice + item.modifiers.reduce((sum, modifier) => sum + modifier.price, 0)) * item.quantity, 0);
export const orderTax = (order: Order, state: RestaurantState) => order.items.reduce((total, item) => {
  const lineTotal = (item.originalPrice + item.modifiers.reduce((sum, modifier) => sum + modifier.price, 0)) * item.quantity;
  const taxRate = Number.isFinite(item.taxRate) ? item.taxRate : state.settings.taxRate;
  return total + lineTotal * taxRate / 100;
}, 0);
export const orderService = (order: Order) => orderSubtotal(order) * order.serviceChargeRate / 100;
export const orderTotal = (order: Order, state: RestaurantState) => Math.max(0, orderSubtotal(order) + orderTax(order, state) + orderService(order) - order.discount);
export const elapsedMinutes = (iso?: string) => iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000)) : 0;
