// Supabase Edge Function: ai
// Proxies study-content requests to Google Gemini so the API key never
// reaches the browser. Only signed-in users can call it, with a daily cap.
//
// Secrets (set once):  GEMINI_API_KEY   (required)
//                      GEMINI_MODEL     (optional – defaults below)
//                      AI_DAILY_LIMIT   (optional – defaults to 50)
// SUPABASE_URL and SUPABASE_ANON_KEY are provided automatically.

import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY");
// Model names change over time – check https://aistudio.google.com for the
// current free "Flash" model and set GEMINI_MODEL if this one is retired.
const MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-2.5-flash";
const DAILY_LIMIT = Number(Deno.env.get("AI_DAILY_LIMIT") ?? "50");

const clean = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

type Kind = "notes" | "mcq" | "summary" | "mindmap";
const KINDS: Kind[] = ["notes", "mcq", "summary", "mindmap"];

function buildPrompt(kind: Kind, subject: string, topic: string): string {
  const who = "Audience: Indian school / competitive-exam students (JEE, NEET, UPSC, boards). Be accurate and exam-focused.";
  switch (kind) {
    case "notes":
      return `Write study notes on "${topic}" (subject: ${subject}). ${who}
Format with:
- "### " headings
- **bold** for key terms
- a line starting with [KEY] for each of 2-3 must-remember points
- short bullet lists, formulas where relevant
Max 500 words. No preamble.`;
    case "summary":
      return `Write a last-minute revision summary of "${topic}" (subject: ${subject}). ${who}
Use "### " headings for: Core Concept (2 sentences), Key Points (bullets), Formulas / Facts, Common Exam Mistakes.
Max 250 words. No preamble.`;
    case "mcq":
      return `Create 5 exam-level multiple choice questions on "${topic}" (subject: ${subject}). ${who}
Return ONLY a JSON array, no markdown. Each item exactly:
{"q":"question","options":{"A":"..","B":"..","C":"..","D":".."},"answer":"A","explanation":"1-2 sentences"}
"answer" must be one of A, B, C, D and exactly one option must be correct.`;
    case "mindmap":
      return `Create a mind map of "${topic}" (subject: ${subject}). ${who}
Return ONLY JSON, no markdown, exactly this shape with exactly 4 branches and 2-3 children each (children max 3 words):
{"center":"${topic}","branches":[{"label":"..","color":"#4f8ef7","children":[".."]},{"label":"..","color":"#38d9d6","children":[".."]},{"label":"..","color":"#a78bfa","children":[".."]},{"label":"..","color":"#34d399","children":[".."]}]}`;
  }
}

async function callGemini(prompt: string, asJson: boolean): Promise<string> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY! },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.6,
          maxOutputTokens: 4096,
          ...(asJson ? { responseMimeType: "application/json" } : {}),
        },
      }),
    },
  );
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    console.error("Gemini error", res.status, detail);
    throw new Error(res.status === 429 ? "AI is busy right now. Try again in a minute." : "AI provider error. Check GEMINI_MODEL / GEMINI_API_KEY.");
  }
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
  if (!text.trim()) throw new Error("AI returned an empty answer. Try rephrasing the topic.");
  return text;
}

const stripFences = (s: string) => s.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  if (!GEMINI_KEY) return reply({ error: "Server is missing GEMINI_API_KEY" }, 500);

  // 1) Must be a signed-in user (the public anon key alone is not enough)
  const authHeader = req.headers.get("Authorization") ?? "";
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return reply({ error: "Please sign in again." }, 401);

  // 2) Validate input
  let body: { type?: string; subject?: string; topic?: string };
  try { body = await req.json(); } catch { return reply({ error: "Invalid JSON body" }, 400); }
  const kind = body.type as Kind;
  const subject = clean(body.subject, 80);
  const topic = clean(body.topic, 200);
  if (!KINDS.includes(kind)) return reply({ error: "type must be notes, mcq, summary or mindmap" }, 400);
  if (!subject || !topic) return reply({ error: "subject and topic are required" }, 400);

  // 3) Daily limit (keeps you inside Gemini's free quota)
  const { error: limitErr } = await supabase.rpc("bump_ai_usage", { p_limit: DAILY_LIMIT });
  if (limitErr) {
    if (limitErr.message.includes("daily_limit")) {
      return reply({ error: `Daily AI limit reached (${DAILY_LIMIT}/day). Come back tomorrow!` }, 429);
    }
    console.error("usage error", limitErr);
    return reply({ error: "Could not check usage. Did you run supabase/schema.sql?" }, 500);
  }

  // 4) Generate
  try {
    const raw = await callGemini(buildPrompt(kind, subject, topic), kind === "mcq" || kind === "mindmap");

    if (kind === "notes" || kind === "summary") return reply({ text: raw.trim() });

    let parsed: unknown;
    try { parsed = JSON.parse(stripFences(raw)); } catch { return reply({ error: "AI returned a bad format. Please try again." }, 502); }

    if (kind === "mcq") {
      const arr = Array.isArray(parsed) ? parsed : [];
      const questions = arr
        .filter((x) => x && typeof x.q === "string" && x.options && ["A", "B", "C", "D"].includes(x.answer))
        .map((x) => ({
          q: String(x.q),
          options: { A: String(x.options.A ?? ""), B: String(x.options.B ?? ""), C: String(x.options.C ?? ""), D: String(x.options.D ?? "") },
          answer: String(x.answer),
          explanation: String(x.explanation ?? ""),
        }));
      if (!questions.length) return reply({ error: "AI returned a bad format. Please try again." }, 502);
      return reply({ questions });
    }

    // mindmap – force valid 6-digit hex colours (the canvas code appends alpha to them)
    const palette = ["#4f8ef7", "#38d9d6", "#a78bfa", "#34d399"];
    const m = parsed as { center?: string; branches?: { label?: string; color?: string; children?: string[] }[] };
    const branches = (m?.branches ?? []).slice(0, 6).map((b, i) => ({
      label: clean(b.label, 40) || `Branch ${i + 1}`,
      color: /^#[0-9a-fA-F]{6}$/.test(b.color ?? "") ? b.color! : palette[i % palette.length],
      children: (b.children ?? []).slice(0, 4).map((c) => clean(c, 40)).filter(Boolean),
    }));
    if (!branches.length) return reply({ error: "AI returned a bad format. Please try again." }, 502);
    return reply({ mindmap: { center: clean(m.center, 60) || topic, branches } });
  } catch (e) {
    return reply({ error: (e as Error).message }, 502);
  }
});
