import { Router } from "express";
import { getDb } from "../lib/mongodb.js";
import {
  MENU_ITEM_COLLECTION,
  itemIdQuery,
  loadVendors,
  serializeMenuItem,
} from "../lib/menuItems.js";
import { MENU_CATEGORIES } from "../lib/constants.js";

const router = Router();

const APPROVED_ACTIVE = { status: "approved", isActive: { $ne: false } };

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// GET /api/menu/featured?limit=6 — approved & active, featured (premium
// vendor or flagged) first, then newest.
router.get("/menu/featured", async (req, res, next) => {
  try {
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 6, 1),
      24,
    );
    const db = await getDb();
    const items = await db
      .collection(MENU_ITEM_COLLECTION)
      .find(APPROVED_ACTIVE)
      .sort({ featured: -1, createdAt: -1, _id: -1 })
      .limit(limit * 2)
      .toArray();
    const vendors = await loadVendors(db, items);
    const serialized = items
      .map((item) => serializeMenuItem(item, vendors))
      .sort((a, b) => Number(b.featured) - Number(a.featured))
      .slice(0, limit);
    res.json({ items: serialized });
  } catch (err) {
    next(err);
  }
});

// GET /api/menu/locations — distinct locations of approved & active items.
router.get("/menu/locations", async (req, res, next) => {
  try {
    const db = await getDb();
    const locations = await db
      .collection(MENU_ITEM_COLLECTION)
      .distinct("location", APPROVED_ACTIVE);
    res.json({
      locations: locations.filter(Boolean).sort((a, b) => a.localeCompare(b)),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/menu?search=&category=&location=&sort=price_asc|price_desc|latest
// Public browse: approved & active items only.
router.get("/menu", async (req, res, next) => {
  try {
    const db = await getDb();
    const filter = { ...APPROVED_ACTIVE };

    const search = (req.query.search || "").trim();
    if (search) {
      filter.name = { $regex: escapeRegex(search), $options: "i" };
    }

    const category = (req.query.category || "").trim();
    if (category && category !== "All") {
      if (!MENU_CATEGORIES.includes(category)) {
        return res.status(400).json({ message: "Invalid category" });
      }
      filter.category = category;
    }

    const location = (req.query.location || "").trim();
    if (location && location !== "All") {
      filter.location = location;
    }

    const sortMap = {
      price_asc: { price: 1 },
      price_desc: { price: -1 },
      latest: { createdAt: -1, _id: -1 },
    };
    const sort = sortMap[req.query.sort] || sortMap.latest;

    const items = await db
      .collection(MENU_ITEM_COLLECTION)
      .find(filter)
      .sort(sort)
      .toArray();
    const vendors = await loadVendors(db, items);
    res.json({ items: items.map((item) => serializeMenuItem(item, vendors)) });
  } catch (err) {
    next(err);
  }
});

// GET /api/menu/:id — a single approved & active item (public details).
router.get("/menu/:id", async (req, res, next) => {
  try {
    const db = await getDb();
    const item = await db
      .collection(MENU_ITEM_COLLECTION)
      .findOne({ ...itemIdQuery(req.params.id), ...APPROVED_ACTIVE });
    if (!item) {
      return res.status(404).json({ message: "Menu item not found" });
    }
    const vendors = await loadVendors(db, [item]);
    res.json({ item: serializeMenuItem(item, vendors) });
  } catch (err) {
    next(err);
  }
});

export default router;
