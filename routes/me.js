import { Router } from "express";
import { authenticate, requireRole } from "../middleware/auth.js";

const router = Router();

// GET /api/me — any authenticated, non-blocked user.
router.get("/me", authenticate, (req, res) => {
  res.json({ user: req.user });
});

// GET /api/vendor-only — example of requireRole() on top of authenticate().
router.get(
  "/vendor-only",
  authenticate,
  requireRole("vendor", "admin"),
  (req, res) => {
    res.json({ message: "Vendor access granted", user: req.user });
  },
);

export default router;
