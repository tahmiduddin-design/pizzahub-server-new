import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDb } from "../lib/mongodb.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import {
  MENU_ITEM_COLLECTION,
  itemIdQuery,
} from "../lib/menuItems.js";
import {
  ORDER_COLLECTION,
  ACTIVE_ORDER_STATUSES,
  serializeOrder,
} from "../lib/orders.js";

const router = Router();

function parseOrderId(id) {
  try {
    return new ObjectId(id);
  } catch {
    return null;
  }
}

function todayString() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// POST /api/orders — place an order (customers only).
// Rejects: admins, vendors, self-orders, past dates, and duplicate
// active orders for the same item + delivery date.
router.post("/orders", authenticate, async (req, res, next) => {
  try {
    const { itemId, deliveryDate, deliveryAddress, specialInstructions } =
      req.body || {};

    if (req.user.role === "admin") {
      return res.status(403).json({ message: "Admins cannot place orders" });
    }
    if (req.user.role !== "customer") {
      return res
        .status(403)
        .json({ message: "Only customers can place orders" });
    }
    if (!itemId) {
      return res.status(400).json({ message: "Item is required" });
    }
    if (!deliveryDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(deliveryDate))) {
      return res
        .status(400)
        .json({ message: "Delivery date is required (YYYY-MM-DD)" });
    }
    if (String(deliveryDate) < todayString()) {
      return res
        .status(400)
        .json({ message: "Delivery date cannot be in the past" });
    }
    const address = String(deliveryAddress ?? "").trim();
    if (!address) {
      return res.status(400).json({ message: "Delivery address is required" });
    }

    const db = await getDb();
    const item = await db
      .collection(MENU_ITEM_COLLECTION)
      .findOne(itemIdQuery(itemId));
    if (!item) {
      return res.status(404).json({ message: "Menu item not found" });
    }

    // Self-order check comes first so it fires even for a still-pending
    // own item (reachable when a vendor account's role was changed).
    if (String(item.vendorId) === req.user.id) {
      return res
        .status(403)
        .json({ message: "You cannot order your own menu item" });
    }

    if (item.status !== "approved" || item.isActive === false) {
      return res.status(404).json({ message: "Menu item not found" });
    }

    const duplicate = await db.collection(ORDER_COLLECTION).findOne({
      customerId: req.user.id,
      itemId: String(item._id),
      deliveryDate: String(deliveryDate),
      status: { $in: ACTIVE_ORDER_STATUSES },
    });
    if (duplicate) {
      return res.status(409).json({
        message:
          "You already have an active order for this item on this date",
      });
    }

    const now = new Date();
    const doc = {
      itemId: String(item._id),
      itemName: item.name,
      itemImage: item.image ?? "",
      price: Number(item.price ?? 0),
      category: item.category ?? "",
      vendorId: String(item.vendorId),
      vendorName: item.vendorName ?? "",
      customerId: req.user.id,
      customerName: req.user.name,
      customerEmail: req.user.email,
      deliveryDate: String(deliveryDate),
      deliveryAddress: address,
      specialInstructions: String(specialInstructions ?? "").trim(),
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };
    const { insertedId } = await db
      .collection(ORDER_COLLECTION)
      .insertOne(doc);
    res.status(201).json({
      order: serializeOrder({ ...doc, _id: insertedId }),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/orders/my — the logged-in customer's orders.
router.get(
  "/orders/my",
  authenticate,
  requireRole("customer"),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const orders = await db
        .collection(ORDER_COLLECTION)
        .find({ customerId: req.user.id })
        .sort({ createdAt: -1, _id: -1 })
        .toArray();
      res.json({ orders: orders.map(serializeOrder) });
    } catch (err) {
      next(err);
    }
  },
);

// PATCH /api/orders/:id/cancel — customers cancel their own pending orders.
router.patch(
  "/orders/:id/cancel",
  authenticate,
  requireRole("customer"),
  async (req, res, next) => {
    try {
      const objectId = parseOrderId(req.params.id);
      if (!objectId) {
        return res.status(404).json({ message: "Order not found" });
      }
      const db = await getDb();
      const order = await db.collection(ORDER_COLLECTION).findOne({
        _id: objectId,
        customerId: req.user.id,
      });
      if (!order) {
        return res.status(404).json({ message: "Order not found" });
      }
      if (order.status !== "pending") {
        return res.status(409).json({
          message: "Only pending orders can be cancelled",
        });
      }
      const updated = await db
        .collection(ORDER_COLLECTION)
        .findOneAndUpdate(
          { _id: order._id },
          { $set: { status: "cancelled", updatedAt: new Date() } },
          { returnDocument: "after" },
        );
      res.json({ order: serializeOrder(updated) });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/vendor/orders — orders received by the logged-in vendor.
router.get(
  "/vendor/orders",
  authenticate,
  requireRole("vendor"),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const orders = await db
        .collection(ORDER_COLLECTION)
        .find({ vendorId: req.user.id })
        .sort({ createdAt: -1, _id: -1 })
        .toArray();
      res.json({ orders: orders.map(serializeOrder) });
    } catch (err) {
      next(err);
    }
  },
);

// PATCH /api/vendor/orders/:id/status — vendor accepts/rejects a
// pending order exactly once.
router.patch(
  "/vendor/orders/:id/status",
  authenticate,
  requireRole("vendor"),
  async (req, res, next) => {
    try {
      const { status } = req.body || {};
      if (!["accepted", "rejected"].includes(status)) {
        return res
          .status(400)
          .json({ message: "Status must be accepted or rejected" });
      }
      const objectId = parseOrderId(req.params.id);
      if (!objectId) {
        return res.status(404).json({ message: "Order not found" });
      }
      const db = await getDb();
      const order = await db.collection(ORDER_COLLECTION).findOne({
        _id: objectId,
        vendorId: req.user.id,
      });
      if (!order) {
        return res.status(404).json({ message: "Order not found" });
      }
      if (order.status !== "pending") {
        return res.status(409).json({
          message: "This order has already been processed",
        });
      }
      const updated = await db
        .collection(ORDER_COLLECTION)
        .findOneAndUpdate(
          { _id: order._id, status: "pending" },
          { $set: { status, updatedAt: new Date() } },
          { returnDocument: "after" },
        );
      if (!updated) {
        return res.status(409).json({
          message: "This order has already been processed",
        });
      }
      res.json({ order: serializeOrder(updated) });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
