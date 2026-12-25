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

function cleanUrl(u) {
  return u ? u.trim().replace(/\/+$/, "") : "";
}

function getJWKS() {
  const raw = process.env.AUTH_JWKS_URL;
  if (!raw) {
    throw new Error("Missing AUTH_JWKS_URL");
  }
  const url = cleanUrl(raw);
  if (!jwks || jwksUrlCached !== url) {
    jwks = createRemoteJWKSet(new URL(url));
    jwksUrlCached = url;
  }
  return jwks;
}

function getVerifyOptions() {
  const options = {};
  if (process.env.AUTH_JWT_ISSUER) {
    options.issuer = cleanUrl(process.env.AUTH_JWT_ISSUER);
  }
  if (process.env.AUTH_JWT_AUDIENCE) {
    options.audience = cleanUrl(process.env.AUTH_JWT_AUDIENCE);
  }
  return options;
}

export async function authenticate(req, res, next) {
  try {
    const authHeader = req.get("Authorization") || "";
    const [scheme, token] = authHeader.trim().split(/\s+/);

    if (scheme !== "Bearer" || !token) {
      return res.status(401).json({ message: "Missing Bearer token" });
    }

    const { payload } = await jwtVerify(token, getJWKS(), getVerifyOptions());

    if (!payload.sub) {
      return res.status(401).json({ message: "Token has no subject" });
    }

    const db = await getDb();
    const user = await findUserById(db, payload.sub);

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
      subscriptionPlan: effectiveSubscriptionPlan(user),
      subscriptionExpiresAt: user.subscriptionExpiresAt ?? null,
    };

    return next();
  } catch (err) {
    console.error("Authentication failed:", err?.message || err);
    return res.status(401).json({
      message: "Invalid or expired token",
      reason: err?.message || "Verification failed",
    });
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required" });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: "Forbidden: insufficient role" });
    }
    return next();
  };
}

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