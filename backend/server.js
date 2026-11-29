import "dotenv/config";
import express from "express";
import cors from "cors";
import admin from "firebase-admin";
import { GoogleGenAI, Type } from "@google/genai";
import { Agent, setGlobalDispatcher } from "undici";
import { auth, db } from "./firebaseAdmin.js";

// Prevent premature UND_ERR_HEADERS_TIMEOUT during vision + structured JSON generation
setGlobalDispatcher(
  new Agent({
    headersTimeout: 120_000,
    bodyTimeout: 120_000,
    keepAliveTimeout: 30_000,
  })
);

if (!process.env.GEMINI_API_KEY) {
  console.warn("Warning: GEMINI_API_KEY is not set in environment variables.");
}

const app = express();
app.use(cors());
app.use(express.json({ limit: "15mb" }));

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const PRIMARY_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";
const ATTEMPT_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS || 25_000);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableError(err) {
  const status = err?.status || err?.code;
  const causeCode = err?.cause?.code;
  return (
    status === 503 ||
    status === 429 ||
    status === 500 ||
    status === 504 ||
    status === "UNAVAILABLE" ||
    status === "RESOURCE_EXHAUSTED" ||
    err?.name === "AbortError" ||
    causeCode === "UND_ERR_HEADERS_TIMEOUT" ||
    causeCode === "UND_ERR_CONNECT_TIMEOUT" ||
    causeCode === "UND_ERR_SOCKET" ||
    err?.message?.includes("fetch failed")
  );
}

async function callGeminiWithTimeout(modelName, contents, schemaConfig) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);

  try {
    return await ai.models.generateContent({
      model: modelName,
      contents,
      config: {
        ...schemaConfig,
        abortSignal: controller.signal,
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function generateChartAnalysis({ imageBase64, mimeType, notes }) {
  const prompt = [
    "Fast institutional SMC & price-action chart scan for Forex/SyntX.",
    "Return concise, actionable values only:",
    "symbol, timeframe, trend, bias (BULLISH/BEARISH/NEUTRAL), confidence,",
    "entryZone, stopLoss, takeProfit1, takeProfit2, keyLevels, patterns, and brief reasoning.",
    notes ? `Context: ${notes}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const schemaConfig = {
    responseMimeType: "application/json",
    maxOutputTokens: 750,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING, description: "Detected currency pair or index" },
        timeframe: { type: Type.STRING, description: "Detected chart timeframe" },
        trend: { type: Type.STRING, description: "Overall market structure trend" },
        bias: {
          type: Type.STRING,
          enum: ["BULLISH", "BEARISH", "NEUTRAL"],
        },
        confidence: { type: Type.STRING, description: "Setup confidence e.g. High (82%)" },
        entryZone: { type: Type.STRING, description: "Suggested entry price or zone" },
        stopLoss: { type: Type.STRING, description: "Invalidation / Stop Loss level" },
        takeProfit1: { type: Type.STRING, description: "Primary Take Profit target" },
        takeProfit2: { type: Type.STRING, description: "Extended Take Profit target" },
        keyLevels: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Key support, resistance, or liquidity levels",
        },
        patterns: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Detected chart patterns, order blocks, or FVG setups",
        },
        reasoning: {
          type: Type.STRING,
          description: "Concise technical breakdown explaining the setup",
        },
      },
      required: [
        "symbol",
        "timeframe",
        "trend",
        "bias",
        "confidence",
        "entryZone",
        "stopLoss",
        "takeProfit1",
        "takeProfit2",
        "keyLevels",
        "patterns",
        "reasoning",
      ],
    },
  };

  const contents = [
    {
      inlineData: {
        data: imageBase64,
        mimeType,
      },
    },
    prompt,
  ];

  const modelsToTry = [PRIMARY_MODEL];
  if (FALLBACK_MODEL && FALLBACK_MODEL !== PRIMARY_MODEL) {
    modelsToTry.push(FALLBACK_MODEL);
  }

  let lastError;
  for (const modelName of modelsToTry) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await callGeminiWithTimeout(modelName, contents, schemaConfig);

        try {
          return JSON.parse(response.text);
        } catch (parseErr) {
          console.error("Failed to parse Gemini JSON:", response.text);
          const formatErr = new Error("Invalid analysis format returned by AI.");
          formatErr.status = 502;
          throw formatErr;
        }
      } catch (err) {
        lastError = err;
        if (!isRetryableError(err)) {
          throw err;
        }
        const status = err?.status || err?.code;
        const backoffMs =
          status === 429 || status === "RESOURCE_EXHAUSTED"
            ? attempt * 2000
            : attempt * 500;
        console.warn(
          `Scan retry on ${modelName} (attempt ${attempt}): ${
            status || err?.cause?.code || err?.message
          } — waiting ${backoffMs}ms`
        );
        await sleep(backoffMs);
      }
    }
  }

  throw lastError;
}

// Middleware 1: Verify Firebase JWT & ensure Firestore user profile exists
async function verifyUser(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing authorization token." });
  }

  const token = header.split(" ")[1];
  let decoded;
  try {
    decoded = await auth.verifyIdToken(token);
  } catch (err) {
    console.error("verifyIdToken error:", err.code, err.message);
    return res.status(401).json({ error: "Invalid or expired session token." });
  }

  try {
    const userRef = db.collection("users").doc(decoded.uid);
    const snap = await userRef.get();

    const isDefaultAdmin = Boolean(
      process.env.ADMIN_EMAIL &&
        decoded.email &&
        decoded.email.toLowerCase() === process.env.ADMIN_EMAIL.trim().toLowerCase()
    );

    if (!snap.exists) {
      const newProfile = {
        uid: decoded.uid,
        email: decoded.email || "",
        displayName: decoded.name || decoded.email?.split("@")[0] || "Trader",
        role: isDefaultAdmin ? "admin" : "user",
        isApproved: isDefaultAdmin ? true : false,
        scanCount: 0,
        createdAt: new Date().toISOString(),
      };
      await userRef.set(newProfile);
      req.userProfile = newProfile;
    } else {
      let profile = snap.data();
      if (isDefaultAdmin && (profile.role !== "admin" || !profile.isApproved)) {
        await userRef.update({ role: "admin", isApproved: true });
        profile = { ...profile, role: "admin", isApproved: true };
      }
      req.userProfile = profile;
    }

    next();
  } catch (err) {
    console.error("Firestore profile error:", err.code, err.message);
    return res.status(500).json({ error: "Database error while loading profile." });
  }
}

// Middleware 2: Require Admin Role
function requireAdmin(req, res, next) {
  if (req.userProfile?.role !== "admin") {
    return res.status(403).json({ error: "Admin privileges required." });
  }
  next();
}

// Middleware 3: Require Admin Approval to Scan
function requireApproval(req, res, next) {
  if (!req.userProfile?.isApproved && req.userProfile?.role !== "admin") {
    return res.status(403).json({
      error: "Access pending. Ask the admin to enable your scanning access.",
    });
  }
  next();
}

// Route: Health check
app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "scaningAI-backend" });
});

// Route: Sync & fetch current user profile
app.get("/api/me", verifyUser, (req, res) => {
  res.json({ user: req.userProfile });
});

// Route: Analyze Forex Chart (Protected by verifyUser + requireApproval)
app.post("/api/scan", verifyUser, requireApproval, async (req, res) => {
  try {
    const { imageBase64, mimeType, notes } = req.body;
    if (!imageBase64 || !mimeType) {
      return res.status(400).json({ error: "Chart image is required." });
    }

    const analysis = await generateChartAnalysis({ imageBase64, mimeType, notes });

    const userRef = db.collection("users").doc(req.userProfile.uid);
    await Promise.all([
      userRef.update({
        scanCount: admin.firestore.FieldValue.increment(1),
        lastScanAt: new Date().toISOString(),
      }),
      userRef.collection("scans").add({
        ...analysis,
        createdAt: new Date().toISOString(),
      }),
    ]);

    res.json({ analysis });
  } catch (err) {
    console.error("Scan error:", err);
    if (err?.status === 502) {
      return res.status(502).json({ error: err.message });
    }
    const statusCode = isRetryableError(err) ? 503 : 500;
    res.status(statusCode).json({
      error:
        statusCode === 503
          ? "AI scanner is temporarily busy. Please try again in a few seconds."
          : "Failed to analyze chart image.",
    });
  }
});

// Route: Fetch user's recent scan history
app.get("/api/history", verifyUser, async (req, res) => {
  try {
    const snap = await db
      .collection("users")
      .doc(req.userProfile.uid)
      .collection("scans")
      .orderBy("createdAt", "desc")
      .limit(15)
      .get();

    const scans = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.json({ scans });
  } catch (err) {
    console.error("History error:", err.code, err.message);
    res.status(500).json({ error: "Failed to load scan history." });
  }
});

// ==================== ADMIN ROUTES ====================

// Get all registered users
app.get("/api/admin/users", verifyUser, requireAdmin, async (req, res) => {
  try {
    const snap = await db.collection("users").orderBy("createdAt", "desc").get();
    const users = snap.docs.map((doc) => doc.data());
    res.json({ users });
  } catch (err) {
    console.error("Admin users error:", err.code, err.message);
    res.status(500).json({ error: "Failed to load users." });
  }
});

// Enable or Disable a user's scan access
app.patch("/api/admin/users/:uid/access", verifyUser, requireAdmin, async (req, res) => {
  try {
    const { uid } = req.params;
    const { isApproved } = req.body;

    if (uid === req.userProfile.uid) {
      return res.status(400).json({ error: "Cannot disable your own admin account." });
    }

    await db.collection("users").doc(uid).update({ isApproved: Boolean(isApproved) });
    res.json({ success: true, uid, isApproved: Boolean(isApproved) });
  } catch (err) {
    console.error("Access update error:", err.code, err.message);
    res.status(500).json({ error: "Failed to update user access." });
  }
});

// Promote or Demote Admin role
app.patch("/api/admin/users/:uid/role", verifyUser, requireAdmin, async (req, res) => {
  try {
    const { uid } = req.params;
    const { role } = req.body;

    if (!["admin", "user"].includes(role)) {
      return res.status(400).json({ error: "Invalid role." });
    }
    if (uid === req.userProfile.uid) {
      return res.status(400).json({ error: "Cannot change your own role." });
    }

    const updatePayload = { role };
    if (role === "admin") {
      updatePayload.isApproved = true;
    }

    await db.collection("users").doc(uid).update(updatePayload);
    res.json({ success: true, uid, role });
  } catch (err) {
    console.error("Role update error:", err.code, err.message);
    res.status(500).json({ error: "Failed to update user role." });
  }
});

const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, () =>
  console.log(`scaningAI backend running on port ${PORT}`)
);

server.on("error", (err) => {
  console.error("Express server error:", err.code, err.message);
});