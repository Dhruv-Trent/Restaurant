export type Workspace = "manager" | "pos" | "kitchen";
export type OrderType = "DINE IN" | "TAKEAWAY" | "DELIVERY";
export type OrderStatus = "Created" | "Sent to Kitchen" | "Accepted" | "Preparing" | "Ready" | "Served" | "Bill Requested" | "Paid" | "Closed";
export type TableStatus = "Available" | "Occupied" | "Ordered" | "Food Preparing" | "Food Ready" | "Bill Requested" | "Payment Pending" | "Paid" | "Needs Cleaning";
export type TicketStatus = "New" | "Preparing" | "Ready" | "Served";
export type Availability = "Available" | "Sold Out" | "Temporarily unavailable";
export type EmployeeRole = "Owner" | "Manager" | "Supervisor" | "Cashier" | "Waiter" | "Kitchen Manager" | "Cook" | "Bartender";

export interface AuthenticatedActor {
  userId: string;
  email: string;
  authMode: "forwarded-authenticated-user" | "local-development-fallback";
  displayName: string;
  employeeId: string | null;
  role: EmployeeRole | "Local development" | "Authenticated user";
  permissions: string[];
  isOwner: boolean;
  isRecognizedEmployee: boolean;
}

export interface Modifier { id: string; name: string; price: number; }
export interface MenuItem {
  id: string;
  name: string;
  description: string;
  category: string;
  price: number;
  taxRate: number;
  prepMinutes: number;
  availability: Availability;
  dietary: "Veg" | "Non-veg" | "Vegan";
  spicy: 0 | 1 | 2 | 3;
  allergens: string[];
  station: string;
  modifiers: Modifier[];
  popular?: boolean;
}

export interface RestaurantTable {
  id: string;
  name: string;
  area: "Restaurant Hall" | "Window Area" | "Outdoor";
  seats: number;
  status: TableStatus;
  guests: number;
  waiter: string;
  orderId?: string;
  occupiedAt?: string;
}

export interface OrderItem {
  id: string;
  menuItemId: string;
  name: string;
  originalPrice: number;
  taxRate: number;
  quantity: number;
  modifiers: Modifier[];
  notes: string;
  allergens: string[];
  station: string;
  status: TicketStatus | "Held" | "Draft";
  sentAt?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface Payment { id: string; method: string; amount: number; timestamp: string; }
export interface StatusEvent { status: OrderStatus; at: string; by: string; }
export interface Order {
  id: string;
  number: string;
  type: OrderType;
  tableId?: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  address?: string;
  waiter: string;
  guestCount: number;
  status: OrderStatus;
  items: OrderItem[];
  orderNote: string;
  discount: number;
  discountReason?: string;
  serviceChargeRate: number;
  payments: Payment[];
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
  cancelledAt?: string;
  cancellationReason?: string;
  cancelledBy?: string;
  history: StatusEvent[];
}

export interface KitchenTicket {
  id: string;
  number: number;
  orderId: string;
  tableLabel: string;
  orderType: OrderType;
  waiter: string;
  station: string;
  itemIds: string[];
  status: TicketStatus;
  sentAt: string;
  startedAt?: string;
  readyAt?: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  unit: string;
  stock: number;
  minimum: number;
  cost: number;
  supplier: string;
  expiry?: string;
  lastUpdated: string;
}

export interface Employee {
  id: string;
  name: string;
  employeeId: string;
  phone: string;
  email: string;
  role: EmployeeRole;
  active: boolean;
  onShift: boolean;
  shiftStartedAt?: string;
  ordersHandled: number;
  salesHandled: number;
  permissions: string[];
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string;
  visits: number;
  totalSpend: number;
  loyaltyPoints: number;
  favorite: string;
  notes: string;
}

export interface AuditEntry { id: string; at: string; actor: string; action: string; detail: string; }
export interface Notification { id: string; at: string; title: string; body: string; tone: "info" | "success" | "warning" | "danger"; read: boolean; }
export interface StockTransaction { id: string; inventoryId: string; type: "Received" | "Damaged" | "Expired" | "Waste" | "Staff meal" | "Correction" | "Sale"; quantity: number; reason: string; actor: string; at: string; }
export interface Supplier { id: string; name: string; contact: string; products: string; outstanding: number; lastOrder: string; }
export interface Reservation { id: string; customer: string; phone: string; date: string; time: string; guests: number; tableId?: string; status: "Reserved" | "Arrived" | "Seated" | "Cancelled" | "No-show"; notes: string; }

export interface RestaurantSettings {
  name: string;
  address: string;
  phone: string;
  email: string;
  currency: string;
  locale: string;
  timezone: string;
  taxName: string;
  taxRate: number;
  serviceChargeRate: number;
  receiptFooter: string;
  openingHours: string;
  orderPrefix: string;
  discountApprovalThreshold: number;
  lateTicketMinutes: number;
  businessDayOpen: boolean;
}

export interface RestaurantState {
  version: number;
  settings: RestaurantSettings;
  categories: string[];
  menu: MenuItem[];
  tables: RestaurantTable[];
  orders: Order[];
  tickets: KitchenTicket[];
  inventory: InventoryItem[];
  stockTransactions: StockTransaction[];
  employees: Employee[];
  customers: Customer[];
  suppliers: Supplier[];
  reservations: Reservation[];
  audit: AuditEntry[];
  notifications: Notification[];
}

export type StateUpdater = (recipe: (state: RestaurantState) => RestaurantState, message?: string) => void;

export interface WorkspaceProps {
  state: RestaurantState;
  actor: AuthenticatedActor;
  updateState: StateUpdater;
  switchWorkspace: (workspace: Workspace) => void;
  notify: (message: string, tone?: Notification["tone"]) => void;
}
