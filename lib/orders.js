export const ORDER_COLLECTION = "orders";

// Statuses that block a duplicate order for the same item + date.
export const ACTIVE_ORDER_STATUSES = ["pending", "accepted"];

export function serializeOrder(order) {
  if (!order) return null;
  return {
    id: String(order._id),
    itemId: String(order.itemId),
    itemName: order.itemName ?? "",
    itemImage: order.itemImage ?? "",
    price: Number(order.price ?? 0),
    category: order.category ?? "",
    vendorId: String(order.vendorId),
    vendorName: order.vendorName ?? "",
    customerId: String(order.customerId),
    customerName: order.customerName ?? "",
    customerEmail: order.customerEmail ?? "",
    deliveryDate: order.deliveryDate,
    deliveryAddress: order.deliveryAddress ?? "",
    specialInstructions: order.specialInstructions ?? "",
    status: order.status ?? "pending",
    createdAt: order.createdAt ?? null,
    updatedAt: order.updatedAt ?? null,
  };
}
