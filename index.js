import "dotenv/config";

import express from "express";
import cors from "cors";
import { getDb, closeMongoClient } from "./lib/mongodb.js";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./lib/auth.js";

import meRouter from "./routes/me.js";
import publicMenuRouter from "./routes/publicMenu.js";
import vendorItemsRouter from "./routes/vendorItems.js";
import ordersRouter from "./routes/orders.js";
import dashboardsRouter from "./routes/dashboards.js";
import adminRouter from "./routes/admin.js";
import uploadsRouter from "./routes/uploads.js";
import stripeRouter, { stripeWebhookHandler } from "./routes/stripe.js";

const app = express();
const PORT = process.env.PORT || 8000;

// Allowed Frontend Origins
const allowedOrigins = [
  "https://pizzahub-client-new-8o4y.vercel.app",
  "http://localhost:3000",
  process.env.CLIENT_URL,
]
  .filter(Boolean)
  .map((origin) => origin.trim().replace(/\/+$/, ""));

const corsOptions = {
  origin(origin, callback) {
    if (!origin) {
      return callback(null, true);
    }

    const normalizedOrigin = origin.trim().replace(/\/+$/, "");

    const isPreviewDeployment =
      /^https:\/\/pizzahub-client-new-8o4y-[a-z0-9-]+-hello-game\.vercel\.app$/.test(
        normalizedOrigin,
      );

    if (
      allowedOrigins.includes(normalizedOrigin) ||
      isPreviewDeployment
    ) {
      return callback(null, true);
    }

    console.log("Blocked by CORS:", origin);
    console.log("Allowed Origins:", allowedOrigins);

    return callback(new Error("Not allowed by CORS"));
  },

  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  optionsSuccessStatus: 204,
};    

app.use(cors(corsOptions));

// Better Auth route
app.all("/api/auth/*splat", toNodeHandler(auth));

app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json" }),
  stripeWebhookHandler,
);

app.use(express.json());

app.get("/health", async (req, res) => {
  try {
    await (await getDb()).command({ ping: 1 });

    res.json({
      status: "ok",
      db: "connected",
    });
  } catch (err) {
    console.error("Health check database ping failed:", err.message);

    res.status(503).json({
      status: "error",
      db: "disconnected",
    });
  }
});

app.use("/api", meRouter);
app.use("/api", publicMenuRouter);
app.use("/api", vendorItemsRouter);
app.use("/api", ordersRouter);
app.use("/api", dashboardsRouter);
app.use("/api", adminRouter);
app.use("/api", uploadsRouter);
app.use("/api", stripeRouter);

app.use((req, res) => {
  res.status(404).json({
    message: "Not found",
  });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);

  const status = err.status || 500;

  res.status(status).json({
    message: err.message || "Internal server error",
  });
});

if (!process.env.VERCEL) {
  const server = app.listen(PORT, () => {
    console.log(`PizzaHub server listening on http://localhost:${PORT}`);
  });

  async function shutdown(signal) {
    console.log(`Received ${signal}, shutting down...`);

    server.close(async () => {
      await closeMongoClient();
      process.exit(0);
    });

    setTimeout(() => process.exit(1), 10000).unref();
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

export default app;