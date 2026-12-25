import { createRemoteJWKSet, jwtVerify } from "jose";
import { getDb } from "../lib/mongodb.js";
import {
  findUserById,
  effectiveSubscriptionPlan,
  USER_COLLECTION,
} from "../lib/users.js";

void USER_COLLECTION;

let jwks = null;

function getJWKS() {
  if (jwks) return jwks;
  const url = process.env.AUTH_JWKS_URL;
  if (!url) {
    throw new Error(
      "Missing AUTH_JWKS_URL. Copy .env.example to .env and fill it in " +
        "(e.g. http://localhost:3000/api/auth/jwks).",
    );
  }
  // createRemoteJWKSet fetches and caches the public keys on demand
  // and refreshes them when a token arrives with an unknown kid.
  jwks = createRemoteJWKSet(new URL(url));
  return jwks;
}

function getIssuerAndAudience() {
  // Better Auth's JWT plugin signs with iss/aud = BETTER_AUTH_URL by
  // default, which is the origin of the JWKS URL. Override explicitly
  // with AUTH_JWT_ISSUER / AUTH_JWT_AUDIENCE if they differ.
  const fallback = process.env.AUTH_JWKS_URL
    ? new URL(process.env.AUTH_JWKS_URL).origin
    : undefined;
  const issuer = process.env.AUTH_JWT_ISSUER || fallback;
  const audience = process.env.AUTH_JWT_AUDIENCE || issuer;
  return { issuer, audience };
}

// payload.sub is the Better Auth user id; findUserById matches both
// ObjectId-stored and string-stored ids in the `users` collection.
const findUserBySub = findUserById;

// Verifies the Bearer JWT against the client's JWKS endpoint, then
// ALWAYS loads the real user from MongoDB using payload.sub so that
// role / isBlocked / subscriptionPlan come from the database — never
// from token claims (which a blocked/downgraded user could keep
// presenting until the short-lived token expires).
export async function authenticate(req, res, next) {
  try {
    const [scheme, token] = (req.get("Authorization") || "").split(" ");
    if (scheme !== "Bearer" || !token) {
      return res.status(401).json({ message: "Missing Bearer token" });
    }

    const { issuer, audience } = getIssuerAndAudience();
    const { payload } = await jwtVerify(token, getJWKS(), {
      issuer,
      audience,
    });

    if (!payload.sub) {
      return res.status(401).json({ message: "Token has no subject" });
    }

    const db = await getDb();
    const user = await findUserBySub(db, payload.sub);

    if (!user) {
      return res.status(401).json({ message: "User not found" });
    }
    if (user.isBlocked) {
      return res.status(403).json({ message: "User is blocked" });
    }

    req.auth = payload;
    req.dbUser = user;
    req.user = {
      id: String(user._id),
      email: user.email,
      name: user.name,
      image: user.image ?? null,
      role: user.role ?? "customer",
      isBlocked: Boolean(user.isBlocked),
      // Effective plan: an expired premium subscription counts as free.
      subscriptionPlan: effectiveSubscriptionPlan(user),
      subscriptionExpiresAt: user.subscriptionExpiresAt ?? null,
    };
    return next();
  } catch (err) {
    console.error("Authentication failed:", err.message);
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}

// Use after authenticate(). Roles are read from the database-loaded
// req.user, not from the token.
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required" });
    }
    if (!roles.includes(req.user.role)) {
      return res
        .status(403)
        .json({ message: "Forbidden: insufficient role" });
    }
    return next();
  };
}

// Use after authenticate(). An expired paid plan counts as "free".
export function requireSubscriptionPlan(...plans) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required" });
    }
    let plan = req.user.subscriptionPlan ?? "free";
    const expiresAt = req.user.subscriptionExpiresAt
      ? new Date(req.user.subscriptionExpiresAt)
      : null;
    if (plan !== "free" && expiresAt && expiresAt <= new Date()) {
      plan = "free";
    }
    if (!plans.includes(plan)) {
      return res
        .status(403)
        .json({ message: "Forbidden: subscription plan required" });
    }
    return next();
  };
}
