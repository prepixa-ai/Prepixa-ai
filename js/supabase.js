/**
 * Prepixa – Supabase helper (plain JS, no build step)
 * Load order in HTML:
 *   <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
 *   <script src="js/config.js"></script>
 *   <script src="js/supabase.js"></script>
 * Exposes: window.PX
 */
(function () {
  const cfg = window.PREPIXA_CONFIG || {};
  const configured =
    !!cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes("YOUR-PROJECT") &&
    !!cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_ANON_KEY.startsWith("YOUR-");

  const client = configured && window.supabase
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
    : null;

  function need() {
    if (!client) throw new Error("Supabase is not configured. Add your keys in js/config.js");
    return client;
  }
  const homeUrl = () => new URL("index.html", window.location.href).href;
  const PENDING_KEY = "prepixa_pending_profile";

  const PX = {
    configured,
    get client() { return need(); },

    // ── AUTH ─────────────────────────────────
    async getSession() {
      const { data, error } = await need().auth.getSession();
      if (error) throw error;
      return data.session;
    },
    async signInGoogle() {
      const { error } = await need().auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: homeUrl() },
      });
      if (error) throw error;
    },
    async signInEmail(email, password) {
      const { data, error } = await need().auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data.session;
    },
    // Returns { session } – session is null when email confirmation is required
    async signUpEmail(email, password, fullName) {
      const { data, error } = await need().auth.signUp({
        email, password,
        options: { data: { full_name: fullName }, emailRedirectTo: homeUrl() },
      });
      if (error) throw error;
      return data;
    },
    async signOut() {
      await need().auth.signOut();
    },

    // ── PROFILE ──────────────────────────────
    async getProfile() {
      const s = await PX.getSession();
      if (!s) return null;
      const { data, error } = await need().from("profiles").select("*").eq("id", s.user.id).maybeSingle();
      if (error) throw error;
      return data;
    },
    async saveProfile(fields) {
      const s = await PX.getSession();
      if (!s) throw new Error("Not signed in");
      const row = { id: s.user.id, ...fields, updated_at: new Date().toISOString() };
      const { data, error } = await need().from("profiles").upsert(row).select().single();
      if (error) throw error;
      return data;
    },

    // Used when email signup needs confirmation: we keep the filled-in form
    // locally and apply it after the user's first real sign-in.
    setPending(obj) { try { localStorage.setItem(PENDING_KEY, JSON.stringify(obj)); } catch {} },
    takePending() {
      try {
        const v = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
        localStorage.removeItem(PENDING_KEY);
        return v;
      } catch { return null; }
    },

    // ── SYLLABUS (public table) ──────────────
    async getSyllabus(exam) {
      const { data, error } = await need().from("syllabus").select("subject,topics").eq("exam", exam);
      if (error) throw error;
      return data || [];
    },

    // ── SUBJECTS ─────────────────────────────
    async loadSubjects() {
      const { data, error } = await need().from("subjects").select("*").order("created_at", { ascending: true });
      if (error) throw error;
      return data || [];
    },
    async upsertSubjects(list) {
      const s = await PX.getSession();
      if (!s) throw new Error("Not signed in");
      const rows = list.map((x) => ({
        user_id: s.user.id,
        name: x.name,
        sub: x.sub ?? null,
        color: x.color ?? "#4f8ef7",
        fill: x.fill ?? 0,
        progress: x.progress ?? 0,
        streak: x.streak ?? 0,
        sessions: x.sessions ?? 0,
        mcqs: x.mcqs ?? 0,
        last_studied: x.last_studied ?? null,
      }));
      if (!rows.length) return [];
      const { data, error } = await need()
        .from("subjects")
        .upsert(rows, { onConflict: "user_id,name" })
        .select();
      if (error) throw error;
      return data;
    },

    // ── AI (via Edge Function – Gemini key stays on the server) ──
    async ai(type, subject, topic) {
      const { data, error } = await need().functions.invoke("ai", { body: { type, subject, topic } });
      if (error) {
        let msg = error.message;
        try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch {}
        throw new Error(msg);
      }
      return data;
    },
  };

  window.PX = PX;
})();
