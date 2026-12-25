import { Router } from "express";
import { getDb } from "../lib/mongodb.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import {
  MENU_ITEM_COLLECTION,
  itemIdQuery,
  loadVendors,
  serializeMenuItem,
  isItemActive,
} from "../lib/menuItems.js";
import {
  MENU_CATEGORIES,
  FREE_PLAN_MAX_ACTIVE_ITEMS,
} from "../lib/constants.js";
import { effectiveSubscriptionPlan } from "../lib/users.js";

const router = Router();
const vendorOnly = [authenticate, requireRole("vendor")];

// "Active" for the free-plan limit: pending or approved and not
// deactivated. Rejected/deactivated items do not consume a slot.
async function countActiveItems(db, vendorId) {
  return db.collection(MENU_ITEM_COLLECTION).countDocuments({
    vendorId: String(vendorId),
    status: { $in: ["pending", "approved"] },
    isActive: { $ne: false },
  });
}

async function assertWithinPlanLimit(db, vendorId, user) {
  if (effectiveSubscriptionPlan(user) === "premium") return null;
  const count = await countActiveItems(db, vendorId);
  if (count >= FREE_PLAN_MAX_ACTIVE_ITEMS) {
    return `Free plan allows up to ${FREE_PLAN_MAX_ACTIVE_ITEMS} active menu items. Upgrade to Premium for unlimited items.`;
  }
  return null;
}

function parseItemPayload(body, { partial = false } = {}) {
  const data = {};
  const errors = [];

  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? "").trim();
    if (!name) errors.push("Name is required");
    else data.name = name;
  }
  if (!partial || body.description !== undefined) {
    data.description = String(body.description ?? "").trim();
  }
  if (!partial || body.price !== undefined) {
    const price = Number(body.price);
    if (!Number.isFinite(price) || price <= 0) {
      errors.push("Price must be a positive number");
    } else {
      data.price = Math.round(price * 100) / 100;
    }
  }
  if (!partial || body.category !== undefined) {
    if (!MENU_CATEGORIES.includes(body.category)) {
      errors.push("Invalid category");
    } else {
      data.category = body.category;
    }
  }
  if (!partial || body.location !== undefined) {
    const location = String(body.location ?? "").trim();
    if (!location) errors.push("Location is required");
    else data.location = location;
  }
  if (!partial || body.image !== undefined) {
    const image = String(body.image ?? "").trim();
    if (!partial && !image) errors.push("Image is required");
    else if (image) data.image = image;
  }
  if (body.isActive !== undefined) {
    data.isActive = Boolean(body.isActive);
  }
  return { data, errors };
}

// GET /api/vendor/menu-items — the logged-in vendor's own items.
router.get("/vendor/menu-items", ...vendorOnly, async (req, res, next) => {
  try {
    const db = await getDb();
    const items = await db
      .collection(MENU_ITEM_COLLECTION)
      .find({ vendorId: req.user.id })
      .sort({ createdAt: -1, _id: -1 })
      .toArray();
    const vendors = await loadVendors(db, items);
    res.json({
      items: items.map((item) => serializeMenuItem(item, vendors)),
      plan: req.user.subscriptionPlan,
      maxActiveItems:
        req.user.subscriptionPlan === "premium"
          ? null
          : FREE_PLAN_MAX_ACTIVE_ITEMS,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/vendor/menu-items — create an item. Always starts as
// "pending" (admin approval required before it is publicly visible).
router.post("/vendor/menu-items", ...vendorOnly, async (req, res, next) => {
  try {
    const { data, errors } = parseItemPayload(req.body || {});
    if (errors.length) {
      return res.status(400).json({ message: errors.join(", ") });
    }

    const db = await getDb();
    const isActive = data.isActive !== false;
    if (isActive) {
      const limitError = await assertWithinPlanLimit(db, req.user.id, req.dbUser);
      if (limitError) {
        return res.status(403).json({ message: limitError });
      }
    }

    const now = new Date();
    const doc = {
      vendorId: req.user.id,
      vendorName: req.user.name,
      vendorEmail: req.user.email,
      vendorImage: req.user.image ?? null,
      name: data.name,
      description: data.description,
      price: data.price,
      category: data.category,
      location: data.location,
      image: data.image,
      status: "pending",
      isActive,
      featured: effectiveSubscriptionPlan(req.dbUser) === "premium",
      createdAt: now,
      updatedAt: now,
    };
    const { insertedId } = await db
      .collection(MENU_ITEM_COLLECTION)
      .insertOne(doc);
    const vendors = await loadVendors(db, [doc]);
    res.status(201).json({
      item: serializeMenuItem({ ...doc, _id: insertedId }, vendors),
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/vendor/menu-items/:id — update an own item. Status is
// NOT editable here (admins approve/reject); a rejected item that is
// edited goes back to "pending" for re-review.
router.patch(
  "/vendor/menu-items/:id",
  ...vendorOnly,
  async (req, res, next) => {
    try {
      const { data, errors } = parseItemPayload(req.body || {}, {
        partial: true,
      });
      if (errors.length) {
        return res.status(400).json({ message: errors.join(", ") });
      }

      const db = await getDb();
      const existing = await db
        .collection(MENU_ITEM_COLLECTION)
        .findOne({ ...itemIdQuery(req.params.id), vendorId: req.user.id });
      if (!existing) {
        return res.status(404).json({ message: "Menu item not found" });
      }

      // Reactivating an item consumes a free-plan slot again.
      if (data.isActive === true && !isItemActive(existing)) {
        const limitError = await assertWithinPlanLimit(
          db,
          req.user.id,
          req.dbUser,
        );
        if (limitError) {
          return res.status(403).json({ message: limitError });
        }
      }

      const updates = { ...data, updatedAt: new Date() };
      if (existing.status === "rejected") {
        updates.status = "pending";
      }
      const updated = await db
        .collection(MENU_ITEM_COLLECTION)
        .findOneAndUpdate(
          { _id: existing._id },
          { $set: updates },
          { returnDocument: "after" },
        );
      const vendors = await loadVendors(db, [updated]);
      res.json({ item: serializeMenuItem(updated, vendors) });
    } catch (err) {
      next(err);
    }
  },
);

// DELETE /api/vendor/menu-items/:id — delete an own item.
router.delete(
  "/vendor/menu-items/:id",
  ...vendorOnly,
  async (req, res, next) => {
    try {
      const db = await getDb();
      const { deletedCount } = await db
        .collection(MENU_ITEM_COLLECTION)
        .deleteOne({
          ...itemIdQuery(req.params.id),
          vendorId: req.user.id,
        });
      if (!deletedCount) {
        return res.status(404).json({ message: "Menu item not found" });
      }
      res.json({ message: "Menu item deleted" });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
