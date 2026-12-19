import { createClient } from "@supabase/supabase-js";
import { createAdapterError, createSupabaseAdapter } from "./supabaseAdapter.js";
import { AggregateField, FieldValue } from "./fieldValues.js";

let cachedClient = null;
let cachedUrl = "";
let cachedKey = "";

function notConfiguredError(message) {
  return createAdapterError(
    "DATABASE_NOT_CONFIGURED",
    message || "Database is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in backend/.env.",
    503
  );
}

export function isSupabaseConfigured() {
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
}

export function getSupabaseClient() {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) throw notConfiguredError();

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw notConfiguredError("SUPABASE_URL must be a valid http(s) project URL.");
  }
  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw notConfiguredError("SUPABASE_URL must be a valid http(s) project URL.");
  }

  if (cachedClient && cachedUrl === url && cachedKey === serviceRoleKey) return cachedClient;

  cachedUrl = url;
  cachedKey = serviceRoleKey;
  cachedClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return cachedClient;
}

export function resetSupabaseClient() {
  cachedClient = null;
  cachedUrl = "";
  cachedKey = "";
}

export const db = createSupabaseAdapter({ getClient: getSupabaseClient });

export { AggregateField, FieldValue };
export default db;
