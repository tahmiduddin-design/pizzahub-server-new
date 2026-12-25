import { Router } from "express";
import { getDb } from "../lib/mongodb.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import {
  MENU_ITEM_COLLECTION,
  itemIdQuery,
  loadVendors,
  serializeMenuItem,
} from "../lib/menuItems.js";
import { ORDER_COLLECTION } from "../lib/orders.js";
import {
  USER_COLLECTION,
  findUserById,
  serializeUser,
  effectiveSubscriptionPlan,
} from "../lib/users.js";
import {
  ITEM_STATUSES,
  FREE_PLAN_MAX_ACTIVE_ITEMS,
} from "../lib/constants.js";

const router = Router();
const adminOnly = [authenticate, requireRole("admin")];

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// GET /api/admin/overview
router.get("/admin/overview", ...adminOnly, async (req, res, next) => {
  try {
    const db = await getDb();
    const usersCol = db.collection(USER_COLLECTION);
    const itemsCol = db.collection(MENU_ITEM_COLLECTION);
    const ordersCol = db.collection(ORDER_COLLECTION);
    const [
      totalUsers,
      totalCustomers,
      totalVendors,
      totalAdmins,
      blockedUsers,
      totalItems,
      pendingItems,
      totalOrders,
      pendingOrders,
    ] = await Promise.all([
      usersCol.countDocuments({}),
      usersCol.countDocuments({ role: "customer" }),
      usersCol.countDocuments({ role: "vendor" }),
      usersCol.countDocuments({ role: "admin" }),
      usersCol.countDocuments({ isBlocked: true }),
      itemsCol.countDocuments({}),
      itemsCol.countDocuments({ status: "pending" }),
      ordersCol.countDocuments({}),
      ordersCol.countDocuments({ status: "pending" }),
    ]);

    let revenueCents = 0;
    const transactions = await db
      .collection("transactions")
      .find({ status: "paid" })
      .toArray();
    for (const t of transactions) revenueCents += Number(t.amount ?? 0);

    res.json({
      stats: {
        totalUsers,
        totalCustomers,
        totalVendors,
        totalAdmins,
        blockedUsers,
        totalItems,
        pendingItems,
        totalOrders,
        pendingOrders,
        revenueCents,
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/users?search=&role=&blocked=
router.get("/admin/users", ...adminOnly, async (req, res, next) => {
  try {
    const db = await getDb();
    const filter = {};
    const search = (req.query.search || "").trim();
    if (search) {
      const regex = { $regex: escapeRegex(search), $options: "i" };
      filter.$or = [{ name: regex }, { email: regex }];
    }
    const role = (req.query.role || "").trim();
    if (role && role !== "all") {
      if (!["customer", "vendor", "admin"].includes(role)) {
        return res.status(400).json({ message: "Invalid role filter" });
      }
      filter.role = role;
    }
    if (req.query.blocked === "true") filter.isBlocked = true;
    if (req.query.blocked === "false") filter.isBlocked = { $ne: true };

    const users = await db
      .collection(USER_COLLECTION)
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ users: users.map(serializeUser) });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/users/:id/block { isBlocked: boolean }
router.patch(
  "/admin/users/:id/block",
  ...adminOnly,
  async (req, res, next) => {
    try {
      const { isBlocked } = req.body || {};
      if (typeof isBlocked !== "boolean") {
        return res
          .status(400)
          .json({ message: "isBlocked must be a boolean" });
      }
      if (String(req.params.id) === req.user.id && isBlocked) {
        return res
          .status(400)
          .json({ message: "You cannot block yourself" });
      }
      const db = await getDb();
      const target = await findUserById(db, req.params.id);
      if (!target) {
        return res.status(404).json({ message: "User not found" });
      }
      const updated = await db
        .collection(USER_COLLECTION)
        .findOneAndUpdate(
          { _id: target._id },
          { $set: { isBlocked, updatedAt: new Date() } },
          { returnDocument: "after" },
        );
      res.json({ user: serializeUser(updated) });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/admin/menu-items?status=
router.get("/admin/menu-items", ...adminOnly, async (req, res, next) => {
  try {
    const db = await getDb();
    const filter = {};
    const status = (req.query.status || "").trim();
    if (status && status !== "all") {
      if (!ITEM_STATUSES.includes(status)) {
        return res.status(400).json({ message: "Invalid status filter" });
      }
      filter.status = status;
    }
    const items = await db
      .collection(MENU_ITEM_COLLECTION)
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .toArray();
    const vendors = await loadVendors(db, items);
    res.json({
      items: items.map((item) => serializeMenuItem(item, vendors)),
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/menu-items/:id/status { status: "approved"|"rejected" }
// Approving is also subject to the vendor's free-plan active-item limit.
router.patch(
  "/admin/menu-items/:id/status",
  ...adminOnly,
  async (req, res, next) => {
    try {
      const { status } = req.body || {};
      if (!["approved", "rejected"].includes(status)) {
        return res
          .status(400)
          .json({ message: "Status must be approved or rejected" });
      }
      const db = await getDb();
      const item = await db
        .collection(MENU_ITEM_COLLECTION)
        .findOne(itemIdQuery(req.params.id));
      if (!item) {
        return res.status(404).json({ message: "Menu item not found" });
      }

      if (status === "approved" && item.status !== "approved") {
        const vendor = await findUserById(db, item.vendorId);
        if (
          vendor &&
          effectiveSubscriptionPlan(vendor) !== "premium" &&
          item.isActive !== false
        ) {
          const activeApproved = await db
            .collection(MENU_ITEM_COLLECTION)
            .countDocuments({
              vendorId: String(item.vendorId),
              status: "approved",
              isActive: { $ne: false },
            });
          if (activeApproved >= FREE_PLAN_MAX_ACTIVE_ITEMS) {
            return res.status(403).json({
              message: `Vendor is on the free plan and already has ${FREE_PLAN_MAX_ACTIVE_ITEMS} approved active items`,
            });
          }
        }
      }

      const updated = await db
        .collection(MENU_ITEM_COLLECTION)
        .findOneAndUpdate(
          { _id: item._id },
          { $set: { status, updatedAt: new Date() } },
          { returnDocument: "after" },
        );
      const vendors = await loadVendors(db, [updated]);
      res.json({ item: serializeMenuItem(updated, vendors) });
    } catch (err) {
      next(err);
    }
  },
);

// DELETE /api/admin/menu-items/:id
router.delete(
  "/admin/menu-items/:id",
  ...adminOnly,
  async (req, res, next) => {
    try {
      const db = await getDb();
      const { deletedCount } = await db
        .collection(MENU_ITEM_COLLECTION)
        .deleteOne(itemIdQuery(req.params.id));
      if (!deletedCount) {
        return res.status(404).json({ message: "Menu item not found" });
      }
      res.json({ message: "Menu item deleted" });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/admin/transactions — read-only Stripe payment records.
router.get("/admin/transactions", ...adminOnly, async (req, res, next) => {
  try {
    const db = await getDb();
    const transactions = await db
      .collection("transactions")
      .find({})
      .sort({ createdAt: -1, _id: -1 })
      .toArray();
    res.json({
      transactions: transactions.map((t) => ({
        id: String(t._id),
        userId: t.userId ? String(t.userId) : null,
        userName: t.userName ?? "",
        userEmail: t.userEmail ?? "",
        plan: t.plan ?? "premium",
        amount: Number(t.amount ?? 0),
        currency: t.currency ?? "usd",
        status: t.status ?? "",
        stripeSessionId: t.stripeSessionId ?? null,
        stripePaymentIntent: t.stripePaymentIntent ?? null,
        createdAt: t.createdAt ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
