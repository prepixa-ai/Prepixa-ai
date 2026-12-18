# Prepixa AI – Supabase + static hosting

Pure HTML / CSS / JS. No build step. Supabase provides login, database and the AI proxy.

```
prepixa-site/
├── index.html                    ← Google login + registration (4 steps)
├── app.html                      ← dashboard (needs a signed-in, registered user)
├── js/
│   ├── config.js                 ← YOUR Supabase URL + anon key go here
│   └── supabase.js               ← all Supabase calls (window.PX)
└── supabase/
    ├── schema.sql                ← tables, security rules, syllabus seed
    └── functions/ai/index.ts     ← Gemini proxy (keeps your AI key off the browser)
```

Flow: `index.html` → Google sign-in → registration (first time only) → `app.html`.

---

## 1. Create the Supabase project (free)

1. supabase.com → New project. Save the database password somewhere.
2. **SQL Editor → New query** → paste all of `supabase/schema.sql` → **Run**.
3. **Project Settings → API** → copy **Project URL** and the **anon / public** key into `js/config.js`.

The anon key is meant to be public. The security rules in `schema.sql` make sure each
user can only read and write their own rows. Never put the `service_role` key or the
Gemini key in any file inside this folder.

## 2. Turn on Google login

1. Google Cloud Console → create a project → **APIs & Services → OAuth consent screen**
   (External) → then **Credentials → Create credentials → OAuth client ID → Web application**.
2. Under **Authorized redirect URIs** add:
   `https://<your-project-ref>.supabase.co/auth/v1/callback`
   (Supabase shows this exact URL on the Google provider page.)
3. Copy the Client ID and Client Secret.
4. Supabase → **Authentication → Providers → Google** → enable, paste both, save.

(Menu names move around a little between releases; search the dashboard if you can't find one.)

## 3. Deploy the AI function

Get a free Gemini key at https://aistudio.google.com, then pick one route.

**Browser only (no install):**
Supabase → **Edge Functions → Deploy a new function**, name it exactly `ai`, paste the contents of
`supabase/functions/ai/index.ts`, deploy. Then add the secret `GEMINI_API_KEY` on the Edge Functions
secrets page.

**CLI:**
```bash
supabase login
supabase link --project-ref <your-project-ref>
supabase secrets set GEMINI_API_KEY=your_key_here
supabase functions deploy ai
```

Optional secrets: `GEMINI_MODEL` (default `gemini-2.5-flash`) and `AI_DAILY_LIMIT` (default `50` AI
requests per user per day, so one student can't burn your free quota).

> Gemini model names get retired. If AI calls fail with "AI provider error", check AI Studio for the
> current free Flash model and set `GEMINI_MODEL` to it. No redeploy of the site needed.

## 4. Test on your computer

Google login does not work when you double-click the file (`file://`). Serve the folder instead:

```bash
cd prepixa-site
python3 -m http.server 8000
```

Open http://localhost:8000. In Supabase → **Authentication → URL Configuration**, add
`http://localhost:8000/index.html` to **Redirect URLs** (and set **Site URL** once you have a real one).

## 5. Host it (free)

It's a static folder, so any static host works. Easiest for one person:

- **Netlify Drop**: drag the whole `prepixa-site` folder onto https://app.netlify.com/drop. You get a live URL immediately.
- Cloudflare Pages, Vercel, or GitHub Pages also work (connect a Git repo, no build command, publish directory is the folder root).

After you have your live URL:

1. Supabase → **Authentication → URL Configuration** → set **Site URL** to it and add
   `https://your-site-url/index.html` under **Redirect URLs**.
2. Google OAuth client: nothing to change. Google only talks to your `supabase.co` callback.

Updating the site later = upload the folder again (or `git push`).

---

## Good to know

- **Email sign-up**: by default Supabase requires email confirmation. The form the student filled in is kept
  in their browser and saved on their first sign-in. For quick testing you can turn "Confirm email" off in
  Authentication settings.
- **Syllabus**: the `syllabus` table is seeded for JEE, NEET, CBSE 10 and UPSC. Add rows in the Table Editor
  and new students get those topics on their subject cards. `subject` must match the subject names on the
  registration page (e.g. `Physics`).
- **Not wired yet**: profile photo upload (Google users get their Google photo), password reset page for
  email accounts, and the other sidebar pages (Resources, Community, Progress, Library, Settings).
- The old Flask backend (`app.py`) is not needed for this setup.
