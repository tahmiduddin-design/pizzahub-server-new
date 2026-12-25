import { ObjectId } from "mongodb";
import { isPremium, USER_COLLECTION } from "./users.js";

export const MENU_ITEM_COLLECTION = "menuItems";

export function itemIdQuery(id) {
  // Item ids we issue are ObjectId hex strings; also accept the raw string.
  const candidates = [String(id)];
  if (ObjectId.isValid(String(id))) candidates.push(new ObjectId(String(id)));
  return { _id: { $in: candidates } };
}

export function isItemActive(item) {
  return item?.isActive !== false;
}

// An item is "featured" if it was flagged featured or its vendor
// currently has an active Premium plan (shown as a featured badge).
export function serializeMenuItem(item, vendorById = new Map()) {
  if (!item) return null;
  const vendor = vendorById.get(String(item.vendorId));
  const featured = Boolean(item.featured) || (vendor ? isPremium(vendor) : false);
  return {
    id: String(item._id),
    vendorId: String(item.vendorId),
    vendorName: item.vendorName ?? vendor?.name ?? "",
    vendorEmail: item.vendorEmail ?? vendor?.email ?? "",
    vendorImage: item.vendorImage ?? vendor?.image ?? null,
    vendorPlan: vendor ? (isPremium(vendor) ? "premium" : "free") : "free",
    name: item.name,
    description: item.description ?? "",
    price: Number(item.price ?? 0),
    category: item.category,
    location: item.location ?? "",
    image: item.image ?? "",
    status: item.status ?? "pending",
    isActive: isItemActive(item),
    featured,
    createdAt: item.createdAt ?? null,
    updatedAt: item.updatedAt ?? null,
  };
}

// Builds a Map<vendorIdString, userDoc> for the vendors of `items`.
export async function loadVendors(db, items) {
  const map = new Map();
  const vendorIds = [...new Set(items.map((i) => String(i.vendorId)))];
  if (vendorIds.length === 0) return map;

  const candidates = [...vendorIds];
  for (const id of vendorIds) {
    if (ObjectId.isValid(id)) {
      try {
        candidates.push(new ObjectId(id));
      } catch {
        // String candidate above still covers string-stored ids.
      }
    }
  }
  const vendors = await db
    .collection(USER_COLLECTION)
    .find({ _id: { $in: candidates } })
    .toArray();
  for (const v of vendors) map.set(String(v._id), v);
  return map;
}
