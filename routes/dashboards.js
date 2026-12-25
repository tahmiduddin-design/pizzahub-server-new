import { Router } from "express";
import { getDb } from "../lib/mongodb.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { MENU_ITEM_COLLECTION } from "../lib/menuItems.js";
import { ORDER_COLLECTION, serializeOrder } from "../lib/orders.js";
import { effectiveSubscriptionPlan } from "../lib/users.js";
import { FREE_PLAN_MAX_ACTIVE_ITEMS } from "../lib/constants.js";

const router = Router();

// GET /api/customer/overview
router.get(
  "/customer/overview",
  authenticate,
  requireRole("customer"),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const ordersCol = db.collection(ORDER_COLLECTION);
      const [total, pending, accepted, recent] = await Promise.all([
        ordersCol.countDocuments({ customerId: req.user.id }),
        ordersCol.countDocuments({
          customerId: req.user.id,
          status: "pending",
        }),
        ordersCol.countDocuments({
          customerId: req.user.id,
          status: "accepted",
        }),
        ordersCol
          .find({ customerId: req.user.id })
          .sort({ createdAt: -1, _id: -1 })
          .limit(5)
          .toArray(),
      ]);
      res.json({
        stats: { totalOrders: total, pendingOrders: pending, acceptedOrders: accepted },
        recentOrders: recent.map(serializeOrder),
      });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/vendor/overview
router.get(
  "/vendor/overview",
  authenticate,
  requireRole("vendor"),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const itemsCol = db.collection(MENU_ITEM_COLLECTION);
      const ordersCol = db.collection(ORDER_COLLECTION);
      const [
        totalItems,
        approvedItems,
        pendingItems,
        activeItems,
        totalOrders,
        pendingOrders,
        recentOrders,
      ] = await Promise.all([
        itemsCol.countDocuments({ vendorId: req.user.id }),
        itemsCol.countDocuments({ vendorId: req.user.id, status: "approved" }),
        itemsCol.countDocuments({ vendorId: req.user.id, status: "pending" }),
        itemsCol.countDocuments({
          vendorId: req.user.id,
          status: { $in: ["pending", "approved"] },
          isActive: { $ne: false },
        }),
        ordersCol.countDocuments({ vendorId: req.user.id }),
        ordersCol.countDocuments({ vendorId: req.user.id, status: "pending" }),
        ordersCol
          .find({ vendorId: req.user.id })
          .sort({ createdAt: -1, _id: -1 })
          .limit(5)
          .toArray(),
      ]);
      const plan = effectiveSubscriptionPlan(req.dbUser);
      res.json({
        stats: {
          totalItems,
          approvedItems,
          pendingItems,
          activeItems,
          totalOrders,
          pendingOrders,
        },
        plan,
        maxActiveItems: plan === "premium" ? null : FREE_PLAN_MAX_ACTIVE_ITEMS,
        subscriptionExpiresAt: req.user.subscriptionExpiresAt,
        recentOrders: recentOrders.map(serializeOrder),
      });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/vendor/subscription — current plan for the subscription page.
router.get(
  "/vendor/subscription",
  authenticate,
  requireRole("vendor"),
  async (req, res, next) => {
    const plan = effectiveSubscriptionPlan(req.dbUser);
    res.json({
      plan,
      subscriptionExpiresAt: req.user.subscriptionExpiresAt,
      maxActiveItems: plan === "premium" ? null : FREE_PLAN_MAX_ACTIVE_ITEMS,
      priceCents: Number(process.env.STRIPE_PREMIUM_PRICE_CENTS || 2000),
    });
  },
);

export default router;
