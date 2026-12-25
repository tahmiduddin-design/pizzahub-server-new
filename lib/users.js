import { ObjectId } from "mongodb";

// Better Auth is configured with user.modelName = "users" (see
// client/src/lib/auth.js), so user documents live in this collection.
export const USER_COLLECTION = "users";

// A stored "premium" plan whose expiry has passed counts as "free".
export function effectiveSubscriptionPlan(user) {
  if (!user) return "free";
  const plan = user.subscriptionPlan ?? "free";
  if (plan === "free") return "free";
  const expiresAt = user.subscriptionExpiresAt
    ? new Date(user.subscriptionExpiresAt)
    : null;
  if (expiresAt && expiresAt <= new Date()) return "free";
  return plan;
}

export function isPremium(user) {
  return effectiveSubscriptionPlan(user) === "premium";
}

// payload.sub from a Better Auth JWT is the user id. It may be stored
// as an ObjectId or as a plain string depending on configuration —
// match both forms.
export async function findUserById(db, id) {
  if (!id) return null;
  const candidates = [String(id)];
  if (ObjectId.isValid(String(id))) {
    try {
      candidates.push(new ObjectId(String(id)));
    } catch {
      // Not an ObjectId-shaped id; the string candidate above is enough.
    }
  }
  return db.collection(USER_COLLECTION).findOne({ _id: { $in: candidates } });
}

// Only expose safe, marketplace-relevant fields to API responses.
export function serializeUser(user) {
  if (!user) return null;
  return {
    id: String(user._id),
    name: user.name ?? "",
    email: user.email ?? "",
    image: user.image ?? null,
    role: user.role ?? "customer",
    isBlocked: Boolean(user.isBlocked),
    subscriptionPlan: effectiveSubscriptionPlan(user),
    subscriptionExpiresAt: user.subscriptionExpiresAt ?? null,
    emailVerified: Boolean(user.emailVerified),
    createdAt: user.createdAt ?? null,
  };
}
