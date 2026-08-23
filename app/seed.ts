import type { MenuItem, Order, RestaurantState } from "./types";

const menu = (id: string, name: string, description: string, category: string, price: number, dietary: MenuItem["dietary"], station: string, prepMinutes: number, options: Partial<MenuItem> = {}): MenuItem => ({
  id, name, description, category, price, dietary, station, prepMinutes,
  taxRate: 5, availability: "Available", spicy: 0, allergens: [], modifiers: [], ...options,
});

const seededGuestCounts: Record<string, number> = { T01: 4, T02: 2, T04: 6, T05: 3, T08: 4, T10: 5 };

const order = (id: string, number: string, tableId: string, waiter: string, status: Order["status"], createdAt: string, items: Order["items"], discount = 0): Order => ({
  id, number, type: "DINE IN", tableId, waiter, guestCount: seededGuestCounts[tableId] ?? 2,
  status, items, orderNote: "", discount, serviceChargeRate: 5, payments: [], createdAt, updatedAt: createdAt,
  history: [{ status: "Created", at: createdAt, by: waiter }, { status, at: createdAt, by: waiter }],
});

export const seedState: RestaurantState = {
  version: 1,
  settings: {
    name: "Restaurant", address: "42 Market Street, Ahmedabad", phone: "+91 79 4000 2026", email: "hello@restaurant.local",
    currency: "INR", locale: "en-IN", timezone: "Asia/Kolkata", taxName: "GST", taxRate: 5, serviceChargeRate: 5,
    receiptFooter: "Thank you. We hope to serve you again.", openingHours: "11:00 AM - 11:00 PM", orderPrefix: "ORD-2026", discountApprovalThreshold: 10,
    lateTicketMinutes: 15, businessDayOpen: true,
  },
  categories: ["Popular", "Starters", "Indian Main Course", "Burgers", "Pizza", "Pasta", "Breads", "Rice", "Desserts", "Drinks"],
  menu: [
    menu("m1", "Butter Chicken", "Charred chicken in a silky tomato and fenugreek gravy.", "Indian Main Course", 420, "Non-veg", "Main Kitchen", 18, { popular: true, spicy: 1, allergens: ["Dairy"] }),
    menu("m2", "Paneer Tikka", "Tandoor-roasted paneer, peppers and mint chutney.", "Starters", 320, "Veg", "Grill", 14, { popular: true, spicy: 1, allergens: ["Dairy"] }),
    menu("m3", "Chicken Burger", "Crisp chicken, lettuce, cheese and house sauce.", "Burgers", 250, "Non-veg", "Grill", 12, { popular: true, allergens: ["Gluten", "Dairy"], modifiers: [{ id: "x-cheese", name: "Extra cheese", price: 40 }, { id: "x-patty", name: "Extra patty", price: 100 }, { id: "no-onion", name: "No onion", price: 0 }] }),
    menu("m4", "Margherita Pizza", "Tomato, mozzarella and basil on a hand-stretched crust.", "Pizza", 360, "Veg", "Pizza", 18, { popular: true, allergens: ["Gluten", "Dairy"], modifiers: [{ id: "large", name: "Large", price: 140 }, { id: "cheese-burst", name: "Cheese burst", price: 90 }, { id: "jalapeno", name: "Jalapeños", price: 35 }] }),
    menu("m5", "Pasta Alfredo", "Fettuccine in parmesan cream with cracked pepper.", "Pasta", 390, "Veg", "Main Kitchen", 14, { allergens: ["Gluten", "Dairy"] }),
    menu("m6", "Garlic Naan", "Tandoor bread with roasted garlic and butter.", "Breads", 95, "Veg", "Tandoor", 7, { allergens: ["Gluten", "Dairy"] }),
    menu("m7", "Dal Makhani", "Slow-cooked black lentils finished with cream.", "Indian Main Course", 340, "Veg", "Main Kitchen", 16, { allergens: ["Dairy"] }),
    menu("m8", "Jeera Rice", "Steamed basmati rice with cumin and ghee.", "Rice", 210, "Veg", "Main Kitchen", 10),
    menu("m9", "French Fries", "Twice-fried potato, smoked salt, house dip.", "Starters", 180, "Vegan", "Grill", 8, { popular: true }),
    menu("m10", "Tandoori Chicken", "Yogurt-marinated half chicken roasted in the tandoor.", "Indian Main Course", 480, "Non-veg", "Tandoor", 20, { spicy: 2, allergens: ["Dairy"] }),
    menu("m11", "Gulab Jamun", "Warm milk dumplings, rose syrup and pistachio.", "Desserts", 170, "Veg", "Dessert", 6, { allergens: ["Dairy", "Nuts"] }),
    menu("m12", "Chocolate Cake", "Dark chocolate sponge with ganache.", "Desserts", 240, "Veg", "Dessert", 5, { allergens: ["Gluten", "Dairy", "Egg"] }),
    menu("m13", "Fresh Lime Soda", "Lime, soda, mint; sweet, salted or mixed.", "Drinks", 120, "Vegan", "Bar", 3, { popular: true }),
    menu("m14", "Masala Cola", "Cola with lime, black salt and roasted cumin.", "Drinks", 110, "Vegan", "Bar", 2),
    menu("m15", "Mango Lassi", "Alphonso mango, yogurt and cardamom.", "Drinks", 160, "Veg", "Bar", 3, { availability: "Temporarily unavailable", allergens: ["Dairy"] }),
  ],
  tables: [
    { id: "T01", name: "Table 1", area: "Restaurant Hall", seats: 4, status: "Food Preparing", guests: 4, waiter: "Ravi Mehta", orderId: "o145", occupiedAt: "2026-08-22T17:22:00+05:30" },
    { id: "T02", name: "Table 2", area: "Restaurant Hall", seats: 2, status: "Food Ready", guests: 2, waiter: "Asha Shah", orderId: "o146", occupiedAt: "2026-08-22T17:46:00+05:30" },
    { id: "T03", name: "Table 3", area: "Restaurant Hall", seats: 4, status: "Available", guests: 0, waiter: "" },
    { id: "T04", name: "Table 4", area: "Restaurant Hall", seats: 6, status: "Bill Requested", guests: 6, waiter: "Rahul Joshi", orderId: "o148", occupiedAt: "2026-08-22T16:58:00+05:30" },
    { id: "T05", name: "Table 5", area: "Restaurant Hall", seats: 4, status: "Occupied", guests: 3, waiter: "Ravi Mehta", orderId: "o150", occupiedAt: "2026-08-22T18:02:00+05:30" },
    { id: "T06", name: "Table 6", area: "Restaurant Hall", seats: 4, status: "Needs Cleaning", guests: 0, waiter: "Asha Shah" },
    { id: "T07", name: "Table 7", area: "Window Area", seats: 2, status: "Available", guests: 0, waiter: "" },
    { id: "T08", name: "Table 8", area: "Window Area", seats: 4, status: "Food Preparing", guests: 4, waiter: "Asha Shah", orderId: "o147", occupiedAt: "2026-08-22T17:35:00+05:30" },
    { id: "T09", name: "Table 9", area: "Outdoor", seats: 4, status: "Available", guests: 0, waiter: "" },
    { id: "T10", name: "Table 10", area: "Outdoor", seats: 6, status: "Payment Pending", guests: 5, waiter: "Rahul Joshi", orderId: "o151", occupiedAt: "2026-08-22T17:04:00+05:30" },
    { id: "T11", name: "Table 11", area: "Outdoor", seats: 2, status: "Available", guests: 0, waiter: "" },
    { id: "T12", name: "Table 12", area: "Window Area", seats: 4, status: "Available", guests: 0, waiter: "" },
  ],
  orders: [
    order("o145", "ORD-2026-000145", "T01", "Ravi Mehta", "Preparing", "2026-08-22T17:22:00+05:30", [
      { id: "oi145a", menuItemId: "m1", name: "Butter Chicken", originalPrice: 420, taxRate: 5, quantity: 2, modifiers: [], notes: "Medium spicy", allergens: ["Dairy"], station: "Main Kitchen", status: "Preparing", sentAt: "2026-08-22T17:25:00+05:30", startedAt: "2026-08-22T17:27:00+05:30" },
      { id: "oi145b", menuItemId: "m6", name: "Garlic Naan", originalPrice: 95, taxRate: 5, quantity: 3, modifiers: [], notes: "", allergens: ["Gluten", "Dairy"], station: "Tandoor", status: "Preparing", sentAt: "2026-08-22T17:25:00+05:30", startedAt: "2026-08-22T17:27:00+05:30" },
      { id: "oi145c", menuItemId: "m13", name: "Fresh Lime Soda", originalPrice: 120, taxRate: 5, quantity: 2, modifiers: [], notes: "One sweet, one salted", allergens: [], station: "Bar", status: "Ready", sentAt: "2026-08-22T17:25:00+05:30", completedAt: "2026-08-22T17:30:00+05:30" },
    ]),
    order("o146", "ORD-2026-000146", "T02", "Asha Shah", "Ready", "2026-08-22T17:46:00+05:30", [
      { id: "oi146a", menuItemId: "m3", name: "Chicken Burger", originalPrice: 250, taxRate: 5, quantity: 2, modifiers: [{ id: "x-cheese", name: "Extra cheese", price: 40 }], notes: "No onion", allergens: ["Gluten", "Dairy"], station: "Grill", status: "Ready", sentAt: "2026-08-22T17:49:00+05:30", startedAt: "2026-08-22T17:51:00+05:30", completedAt: "2026-08-22T18:03:00+05:30" },
      { id: "oi146b", menuItemId: "m9", name: "French Fries", originalPrice: 180, taxRate: 5, quantity: 1, modifiers: [], notes: "", allergens: [], station: "Grill", status: "Ready", sentAt: "2026-08-22T17:49:00+05:30", completedAt: "2026-08-22T18:02:00+05:30" },
    ]),
    order("o147", "ORD-2026-000147", "T08", "Asha Shah", "Preparing", "2026-08-22T17:35:00+05:30", [
      { id: "oi147a", menuItemId: "m4", name: "Margherita Pizza", originalPrice: 360, taxRate: 5, quantity: 2, modifiers: [{ id: "large", name: "Large", price: 140 }], notes: "One without basil", allergens: ["Gluten", "Dairy"], station: "Pizza", status: "Preparing", sentAt: "2026-08-22T17:38:00+05:30", startedAt: "2026-08-22T17:41:00+05:30" },
      { id: "oi147b", menuItemId: "m14", name: "Masala Cola", originalPrice: 110, taxRate: 5, quantity: 4, modifiers: [], notes: "", allergens: [], station: "Bar", status: "Ready", sentAt: "2026-08-22T17:38:00+05:30", completedAt: "2026-08-22T17:43:00+05:30" },
    ]),
    order("o148", "ORD-2026-000148", "T04", "Rahul Joshi", "Bill Requested", "2026-08-22T16:58:00+05:30", [
      { id: "oi148a", menuItemId: "m10", name: "Tandoori Chicken", originalPrice: 480, taxRate: 5, quantity: 2, modifiers: [], notes: "Less spicy", allergens: ["Dairy"], station: "Tandoor", status: "Served", sentAt: "2026-08-22T17:01:00+05:30", completedAt: "2026-08-22T17:21:00+05:30" },
      { id: "oi148b", menuItemId: "m7", name: "Dal Makhani", originalPrice: 340, taxRate: 5, quantity: 2, modifiers: [], notes: "", allergens: ["Dairy"], station: "Main Kitchen", status: "Served", sentAt: "2026-08-22T17:01:00+05:30", completedAt: "2026-08-22T17:20:00+05:30" },
      { id: "oi148c", menuItemId: "m8", name: "Jeera Rice", originalPrice: 210, taxRate: 5, quantity: 3, modifiers: [], notes: "", allergens: [], station: "Main Kitchen", status: "Served", sentAt: "2026-08-22T17:01:00+05:30", completedAt: "2026-08-22T17:17:00+05:30" },
    ], 180),
    order("o150", "ORD-2026-000150", "T05", "Ravi Mehta", "Created", "2026-08-22T18:02:00+05:30", []),
    order("o151", "ORD-2026-000151", "T10", "Rahul Joshi", "Bill Requested", "2026-08-22T17:04:00+05:30", [
      { id: "oi151a", menuItemId: "m5", name: "Pasta Alfredo", originalPrice: 390, taxRate: 5, quantity: 5, modifiers: [], notes: "", allergens: ["Gluten", "Dairy"], station: "Main Kitchen", status: "Served", sentAt: "2026-08-22T17:08:00+05:30", startedAt: "2026-08-22T17:10:00+05:30", completedAt: "2026-08-22T17:24:00+05:30" },
    ]),
  ],
  tickets: [
    { id: "k145-main", number: 145, orderId: "o145", tableLabel: "T01", orderType: "DINE IN", waiter: "Ravi Mehta", station: "Main Kitchen", itemIds: ["oi145a"], status: "Preparing", sentAt: "2026-08-22T17:25:00+05:30", startedAt: "2026-08-22T17:27:00+05:30" },
    { id: "k145-tandoor", number: 145, orderId: "o145", tableLabel: "T01", orderType: "DINE IN", waiter: "Ravi Mehta", station: "Tandoor", itemIds: ["oi145b"], status: "Preparing", sentAt: "2026-08-22T17:25:00+05:30", startedAt: "2026-08-22T17:27:00+05:30" },
    { id: "k146-grill", number: 146, orderId: "o146", tableLabel: "T02", orderType: "DINE IN", waiter: "Asha Shah", station: "Grill", itemIds: ["oi146a", "oi146b"], status: "Ready", sentAt: "2026-08-22T17:49:00+05:30", startedAt: "2026-08-22T17:51:00+05:30", readyAt: "2026-08-22T18:03:00+05:30" },
    { id: "k147-pizza", number: 147, orderId: "o147", tableLabel: "T08", orderType: "DINE IN", waiter: "Asha Shah", station: "Pizza", itemIds: ["oi147a"], status: "Preparing", sentAt: "2026-08-22T17:38:00+05:30", startedAt: "2026-08-22T17:41:00+05:30" },
  ],
  inventory: [
    { id: "inv1", name: "Chicken", unit: "kg", stock: 2.5, minimum: 5, cost: 260, supplier: "XYZ Foods", expiry: "2026-08-24", lastUpdated: "2026-08-22T10:00:00+05:30" },
    { id: "inv2", name: "Paneer", unit: "kg", stock: 8.2, minimum: 4, cost: 380, supplier: "Shree Dairy", expiry: "2026-08-25", lastUpdated: "2026-08-22T09:20:00+05:30" },
    { id: "inv3", name: "Basmati Rice", unit: "kg", stock: 21, minimum: 10, cost: 125, supplier: "XYZ Foods", lastUpdated: "2026-08-21T15:10:00+05:30" },
    { id: "inv4", name: "Mozzarella", unit: "kg", stock: 3.1, minimum: 4, cost: 520, supplier: "Shree Dairy", expiry: "2026-08-26", lastUpdated: "2026-08-22T09:20:00+05:30" },
    { id: "inv5", name: "Tomatoes", unit: "kg", stock: 14, minimum: 8, cost: 55, supplier: "Green Basket", expiry: "2026-08-27", lastUpdated: "2026-08-22T07:45:00+05:30" },
    { id: "inv6", name: "Coffee Beans", unit: "kg", stock: 6.4, minimum: 2, cost: 760, supplier: "Roastery 17", lastUpdated: "2026-08-20T12:00:00+05:30" },
  ],
  stockTransactions: [],
  employees: [
    { id: "e1", name: "Dhruv Patel", employeeId: "EMP-001", phone: "+91 98765 00001", email: "dhruv@restaurant.local", role: "Manager", active: true, onShift: true, shiftStartedAt: "2026-08-22T10:45:00+05:30", ordersHandled: 6, salesHandled: 14280, permissions: ["all"] },
    { id: "e2", name: "Ravi Mehta", employeeId: "EMP-014", phone: "+91 98765 00014", email: "ravi@restaurant.local", role: "Waiter", active: true, onShift: true, shiftStartedAt: "2026-08-22T16:00:00+05:30", ordersHandled: 18, salesHandled: 18640, permissions: ["orders:create", "orders:edit", "kot:send"] },
    { id: "e3", name: "Asha Shah", employeeId: "EMP-017", phone: "+91 98765 00017", email: "asha@restaurant.local", role: "Cashier", active: true, onShift: true, shiftStartedAt: "2026-08-22T15:45:00+05:30", ordersHandled: 22, salesHandled: 24620, permissions: ["orders:create", "orders:edit", "kot:send", "payments:accept", "receipt:print"] },
    { id: "e4", name: "Rahul Joshi", employeeId: "EMP-021", phone: "+91 98765 00021", email: "rahul@restaurant.local", role: "Waiter", active: true, onShift: true, shiftStartedAt: "2026-08-22T16:00:00+05:30", ordersHandled: 15, salesHandled: 17120, permissions: ["orders:create", "orders:edit", "kot:send"] },
    { id: "e5", name: "Nina Kapoor", employeeId: "EMP-008", phone: "+91 98765 00008", email: "nina@restaurant.local", role: "Kitchen Manager", active: true, onShift: true, shiftStartedAt: "2026-08-22T14:00:00+05:30", ordersHandled: 0, salesHandled: 0, permissions: ["kitchen:update", "menu:availability", "waste:create"] },
    { id: "e6", name: "Imran Sheikh", employeeId: "EMP-025", phone: "+91 98765 00025", email: "imran@restaurant.local", role: "Cook", active: true, onShift: false, ordersHandled: 0, salesHandled: 0, permissions: ["kitchen:update"] },
  ],
  customers: [
    { id: "c1", name: "Meera Desai", phone: "+91 98250 11223", email: "meera@example.com", visits: 12, totalSpend: 28400, loyaltyPoints: 284, favorite: "Paneer Tikka", notes: "Prefers window seating" },
    { id: "c2", name: "Arjun Rao", phone: "+91 98450 33221", email: "arjun@example.com", visits: 8, totalSpend: 17650, loyaltyPoints: 176, favorite: "Butter Chicken", notes: "Peanut allergy" },
    { id: "c3", name: "Sara Khan", phone: "+91 99000 45119", email: "sara@example.com", visits: 5, totalSpend: 9400, loyaltyPoints: 94, favorite: "Margherita Pizza", notes: "Birthday in October" },
  ],
  suppliers: [
    { id: "s1", name: "XYZ Foods", contact: "+91 79 4200 1100", products: "Chicken, rice, dry goods", outstanding: 18400, lastOrder: "20 Aug 2026" },
    { id: "s2", name: "Shree Dairy", contact: "+91 79 4200 2200", products: "Paneer, cheese, cream", outstanding: 9200, lastOrder: "22 Aug 2026" },
    { id: "s3", name: "Green Basket", contact: "+91 79 4200 3300", products: "Fruit and vegetables", outstanding: 0, lastOrder: "22 Aug 2026" },
  ],
  reservations: [
    { id: "r1", customer: "Kabir Malhotra", phone: "+91 98980 12456", date: "2026-08-22", time: "20:00", guests: 6, tableId: "T04", status: "Reserved", notes: "Anniversary dinner" },
    { id: "r2", customer: "Nisha Verma", phone: "+91 99740 98321", date: "2026-08-22", time: "20:30", guests: 4, tableId: "T08", status: "Arrived", notes: "" },
  ],
  audit: [
    { id: "a1", at: "2026-08-22T18:10:00+05:30", actor: "Dhruv Patel", action: "Discount applied", detail: "₹180 manager discount on ORD-2026-000148" },
    { id: "a2", at: "2026-08-22T17:49:00+05:30", actor: "Asha Shah", action: "KOT sent", detail: "KOT #146 · Table 2 · 3 items" },
    { id: "a3", at: "2026-08-22T17:25:00+05:30", actor: "Ravi Mehta", action: "KOT sent", detail: "KOT #145 · Table 1 · 7 items" },
  ],
  notifications: [
    { id: "n1", at: "2026-08-22T18:03:00+05:30", title: "Table 2 is ready", body: "KOT #146 completed by Grill", tone: "success", read: false },
    { id: "n2", at: "2026-08-22T18:00:00+05:30", title: "Low stock", body: "Chicken and mozzarella are below minimum", tone: "warning", read: false },
    { id: "n3", at: "2026-08-22T17:56:00+05:30", title: "Table 4 requested the bill", body: "Rahul is assigned to the table", tone: "info", read: false },
  ],
};
