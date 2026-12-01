import { getFirestore } from "firebase-admin/firestore";
import admin from "firebase-admin";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const keyPath = path.join(__dirname, "serviceAccountKey.json");

if (!admin.apps.length) {
  let credential;
  if (fs.existsSync(keyPath)) {
    const serviceAccount = JSON.parse(fs.readFileSync(keyPath, "utf8"));
    credential = admin.credential.cert(serviceAccount);
  } else {
    const requiredEnv = ["FIREBASE_PROJECT_ID", "FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY"];
    const missingEnv = requiredEnv.filter((key) => !process.env[key]?.trim());
    if (missingEnv.length) {
      throw new Error(`Missing Firebase Admin credentials: ${missingEnv.join(", ")}.`);
    }
    const formattedKey = (process.env.FIREBASE_PRIVATE_KEY || "")
      .replace(/^["']|["']$/g, "")
      .replace(/\\n/g, "\n")
      .replace(/\r/g, "");

    credential = admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: formattedKey,
    });
  }

  admin.initializeApp({ credential });
}

export const db = getFirestore();
db.settings({
  preferRest: true,
  ignoreUndefinedProperties: true,
});

export const auth = admin.auth();