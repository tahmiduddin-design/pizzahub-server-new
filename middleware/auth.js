import { createRemoteJWKSet, jwtVerify } from "jose";
import { getDb } from "../lib/mongodb.js";
import {
  findUserById,
  effectiveSubscriptionPlan,
  USER_COLLECTION,
} from "../lib/users.js";

void USER_COLLECTION;

let jwks = null;
let jwksUrlCached = null;

function getJwksIfValid() {
  const raw = (process.env.AUTH_JWKS_URL || "").trim().replace(/\/+$/, "");
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (!jwks || jwksUrlCached !== parsed.toString()) {
      jwks = createRemoteJWKSet(parsed);
      jwksUrlCached = parsed.toString();
    }
    return jwks;
  } catch {
    return null;
  }
}

export async function authenticate(req, res, next) {
  try {
    const authHeader = req.get("Authorization") || "";
    const [scheme, token] = authHeader.trim().split(/\s+/);
    if (scheme !== "Bearer" || !token) {
      return res.status(401).json({ message: "Missing Bearer token" });
    }

    const secret = (
      process.env.AUTH_JWT_SECRET ||
      process.env.BETTER_AUTH_SECRET ||
      ""
    ).trim();

    let payload;
    const jwksClient = getJwksIfValid();

    if (jwksClient) {
      ({ payload } = await jwtVerify(token, jwksClient));
    } else if (secret) {
      ({ payload } = await jwtVerify(token, new TextEncoder().encode(secret)));
    } else {
      return res.status(401).json({
        message: "Invalid or expired token",
        reason: "Missing valid AUTH_JWKS_URL or AUTH_JWT_SECRET",
      });
    }

    const userId = payload.sub || payload.userId || payload.id;
    if (!userId) {
      return res.status(401).json({ message: "Token has no subject" });
    }

    const db = await getDb();
    const user = await findUserById(db, userId);
    if (!user) return res.status(401).json({ message: "User not found" });
    if (user.isBlocked) return res.status(403).json({ message: "User is blocked" });

    req.auth = payload;
    req.dbUser = user;
    req.user = {
      id: String(user._id),
      email: user.email,
      name: user.name,
      image: user.image ?? null,
      role: user.role ?? "customer",
      isBlocked: Boolean(user.isBlocked),
      subscriptionPlan: effectiveSubscriptionPlan(user),
      subscriptionExpiresAt: user.subscriptionExpiresAt ?? null,
    };
    return next();
  } catch (err) {
    return res.status(401).json({
      message: "Invalid or expired token",
      reason: err?.message || "Verification failed",
    });
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ message: "Authentication required" });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: "Forbidden: insufficient role" });
    }
    return next();
  };
}

export function requireSubscriptionPlan(...plans) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ message: "Authentication required" });
    let plan = req.user.subscriptionPlan ?? "free";
    const expiresAt = req.user.subscriptionExpiresAt
      ? new Date(req.user.subscriptionExpiresAt)
      : null;
    if (plan !== "free" && expiresAt && expiresAt <= new Date()) plan = "free";
    if (!plans.includes(plan)) {
      return res
        .status(403)
        .json({ message: "Forbidden: subscription plan required" });
    }
    return next();
  };
}