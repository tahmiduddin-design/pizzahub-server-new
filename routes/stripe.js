import { Router } from "express";
import Stripe from "stripe";
import { getDb } from "../lib/mongodb.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { findUserById, USER_COLLECTION } from "../lib/users.js";

const router = Router();

let stripeClient = null;
function getStripe() {
  if (stripeClient) return stripeClient;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error(
      "Missing STRIPE_SECRET_KEY. Copy .env.example to .env and fill it in.",
    );
  }
  stripeClient = new Stripe(key);
  return stripeClient;
}

function premiumPriceCents() {
  const value = Number(process.env.STRIPE_PREMIUM_PRICE_CENTS || 2000);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 2000;
}

function clientUrl() {
  return (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/$/, "");
}

// POST /api/vendor/subscription/checkout-session (vendor only)
// Creates a Stripe Checkout Session. Premium is activated ONLY by the
// webhook below — never from the frontend success redirect.
router.post(
  "/vendor/subscription/checkout-session",
  authenticate,
  requireRole("vendor"),
  async (req, res, next) => {
    try {
      const stripe = getStripe();
      const base = clientUrl();
      const successUrl =
        process.env.STRIPE_SUCCESS_URL ||
        `${base}/payment/success?session_id={CHECKOUT_SESSION_ID}`;
      const cancelUrl =
        process.env.STRIPE_CANCEL_URL || `${base}/payment/cancel`;

      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        success_url: successUrl,
        cancel_url: cancelUrl,
        client_reference_id: req.user.id,
        metadata: {
          userId: req.user.id,
          userEmail: req.user.email,
          plan: "premium",
        },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              unit_amount: premiumPriceCents(),
              product_data: {
                name: "PizzaHub Vendor Premium",
                description:
                  "Unlimited active menu items and a featured badge for 30 days",
              },
            },
          },
        ],
      });

      res.json({ url: session.url, sessionId: session.id });
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/stripe/webhook — Stripe calls this with a raw JSON body;
// signature verification requires the exact bytes, so index.js mounts
// this route with express.raw() BEFORE express.json().
export async function stripeWebhookHandler(req, res) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error("Missing STRIPE_WEBHOOK_SECRET; cannot verify webhook");
    return res.status(500).json({ message: "Webhook is not configured" });
  }

  let event;
  try {
    event = getStripe().webhooks.constructEvent(
      req.body,
      req.get("stripe-signature"),
      webhookSecret,
    );
  } catch (err) {
    console.error("Stripe webhook signature verification failed:", err.message);
    return res.status(400).json({ message: "Invalid webhook signature" });
  }

  try {
    if (event.type === "checkout.session.completed") {
      await handleCheckoutCompleted(event.data.object);
    } else {
      console.log(`Unhandled Stripe event: ${event.type}`);
    }
    res.json({ received: true });
  } catch (err) {
    console.error("Stripe webhook handler failed:", err);
    return res.status(500).json({ message: "Webhook handler failed" });
  }
}

async function handleCheckoutCompleted(session) {
  const db = await getDb();
  const userId =
    session.metadata?.userId || session.client_reference_id || null;
  if (!userId) {
    console.error("Checkout session has no userId metadata:", session.id);
    return;
  }
  const user = await findUserById(db, userId);
  if (!user) {
    console.error("Checkout session user not found:", userId);
    return;
  }

  // Idempotency: Stripe may deliver the same event more than once.
  const existing = await db
    .collection("transactions")
    .findOne({ stripeSessionId: session.id });
  if (existing) {
    console.log(`Duplicate Stripe webhook for session ${session.id}; skipped`);
    return;
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  await db.collection(USER_COLLECTION).updateOne(
    { _id: user._id },
    {
      $set: {
        subscriptionPlan: "premium",
        subscriptionExpiresAt: expiresAt,
        updatedAt: now,
      },
    },
  );

  await db.collection("transactions").insertOne({
    userId: user._id,
    userName: user.name ?? "",
    userEmail: user.email ?? "",
    plan: "premium",
    amount: session.amount_total ?? premiumPriceCents(),
    currency: session.currency ?? "usd",
    status: session.payment_status === "paid" ? "paid" : "completed",
    stripeSessionId: session.id,
    stripePaymentIntent: session.payment_intent ?? null,
    createdAt: now,
  });

  console.log(`Vendor ${user.email} upgraded to Premium until ${expiresAt.toISOString()}`);
}

export default router;
