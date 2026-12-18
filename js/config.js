// ─────────────────────────────────────────────
// Prepixa – public config (safe to commit/host)
//
// Supabase Dashboard → Project Settings → API:
//   • Project URL   → SUPABASE_URL
//   • anon / public → SUPABASE_ANON_KEY
//
// The anon key is MEANT to be public. Your data is protected by the
// Row Level Security policies in supabase/schema.sql.
// NEVER put the service_role key or your Gemini key in this file.
// ─────────────────────────────────────────────
window.PREPIXA_CONFIG = {
  SUPABASE_URL: "https://YOUR-PROJECT.supabase.co",
  SUPABASE_ANON_KEY: "YOUR-ANON-KEY",
};
