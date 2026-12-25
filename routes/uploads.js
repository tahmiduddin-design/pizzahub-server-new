import { Router } from "express";
import multer from "multer";
import { authenticate } from "../middleware/auth.js";

const router = Router();

// ImgBB uploads are proxied through Express so IMGBB_API_KEY stays
// server-side and is never shipped to the browser.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 16 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    if (file.mimetype && file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("Only image files are allowed"));
    }
  },
});

// POST /api/uploads/imgbb  (multipart form field: "image")
// Authenticated only. Returns { url, displayUrl } for the uploaded image.
router.post(
  "/uploads/imgbb",
  authenticate,
  upload.single("image"),
  async (req, res, next) => {
    try {
      const apiKey = process.env.IMGBB_API_KEY;
      if (!apiKey) {
        return res.status(500).json({
          message: "Image upload is not configured (missing IMGBB_API_KEY)",
        });
      }
      if (!req.file) {
        return res.status(400).json({ message: "No image file provided" });
      }

      const form = new FormData();
      form.append(
        "image",
        new Blob([req.file.buffer], { type: req.file.mimetype }),
        req.file.originalname || "upload",
      );
      if (req.file.originalname) {
        form.append("name", req.file.originalname);
      }

      const imgbbRes = await fetch(
        `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
        { method: "POST", body: form },
      );
      const imgbbBody = await imgbbRes.json().catch(() => ({}));
      if (!imgbbRes.ok || !imgbbBody?.data?.url) {
        console.error("ImgBB upload failed:", imgbbBody);
        return res
          .status(502)
          .json({ message: "Image upload failed. Please try again." });
      }
      res.json({
        url: imgbbBody.data.url,
        displayUrl: imgbbBody.data.display_url || imgbbBody.data.url,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Multer errors (bad type / too large) should be 400s, not 500s.
router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError || err?.message?.includes("Only image")) {
    return res.status(400).json({ message: err.message });
  }
  return next(err);
});

export default router;
