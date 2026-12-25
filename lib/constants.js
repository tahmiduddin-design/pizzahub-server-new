export const MENU_CATEGORIES = [
  "Classic Pizzas",
  "Vegetarian Pizzas",
  "Meat Lovers",
  "Specialty/Gourmet Pizzas",
  "Sides & Appetizers",
  "Beverages & Desserts",
];

export const ITEM_STATUSES = ["pending", "approved", "rejected"];
export const ORDER_STATUSES = ["pending", "accepted", "rejected", "cancelled"];

// Free-plan vendors may have at most this many active (pending/approved,
// not rejected) menu items.
export const FREE_PLAN_MAX_ACTIVE_ITEMS = 3;
