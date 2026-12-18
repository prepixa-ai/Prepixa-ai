-- ═══════════════════════════════════════════════════════════
-- Prepixa AI – Supabase schema
-- Run once: Supabase Dashboard → SQL Editor → New query → paste → Run
-- Safe to re-run (uses IF NOT EXISTS / OR REPLACE / ON CONFLICT).
-- ═══════════════════════════════════════════════════════════

-- ── PROFILES (one row per user) ────────────────────────────
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text,
  full_name     text,
  avatar_url    text,
  phone         text,
  dob           date,
  bio           text,
  class_level   text,
  board         text,
  school        text,
  exam          text,
  target_year   int,
  daily_goal    text,
  study_time    text,
  prefs         jsonb not null default '{}'::jsonb,
  referral_code text,
  onboarded     boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ── SUBJECTS (a user's dashboard cards) ────────────────────
create table if not exists public.subjects (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 80),
  sub          text check (char_length(sub) <= 160),
  color        text not null default '#4f8ef7' check (color ~ '^#[0-9a-fA-F]{6}$'),
  fill         int  not null default 0 check (fill between 0 and 7),
  progress     int  not null default 0 check (progress between 0 and 100),
  streak       int  not null default 0 check (streak >= 0),
  sessions     int  not null default 0 check (sessions >= 0),
  mcqs         int  not null default 0 check (mcqs >= 0),
  last_studied date,
  created_at   timestamptz not null default now(),
  unique (user_id, name)
);
create index if not exists subjects_user_idx on public.subjects(user_id);

-- ── SYLLABUS (shared, read-only for everyone) ──────────────
create table if not exists public.syllabus (
  id      bigint generated always as identity primary key,
  exam    text not null,
  subject text not null,
  topics  text[] not null default '{}',
  unique (exam, subject)
);

-- ── AI USAGE (protects your free Gemini quota) ─────────────
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day     date not null default current_date,
  count   int  not null default 0,
  primary key (user_id, day)
);

-- ── ROW LEVEL SECURITY ─────────────────────────────────────
alter table public.profiles enable row level security;
alter table public.subjects enable row level security;
alter table public.syllabus enable row level security;
alter table public.ai_usage enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_insert_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_select_own" on public.profiles for select to authenticated using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles for insert to authenticated with check (auth.uid() = id);
create policy "profiles_update_own" on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "subjects_all_own" on public.subjects;
create policy "subjects_all_own" on public.subjects for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "syllabus_read_all" on public.syllabus;
create policy "syllabus_read_all" on public.syllabus for select to anon, authenticated using (true);

-- ai_usage: no policies on purpose. Only the bump_ai_usage() function below
-- (security definer) can touch it, so users can't reset their own counter.

-- ── AUTO-CREATE PROFILE ON SIGNUP (fills name/photo from Google) ──
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── DAILY AI LIMIT (called by the Edge Function) ───────────
create or replace function public.bump_ai_usage(p_limit int default 50)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare c int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  insert into public.ai_usage (user_id, day, count)
  values (auth.uid(), current_date, 1)
  on conflict (user_id, day) do update set count = public.ai_usage.count + 1
  returning count into c;
  if c > p_limit then
    raise exception 'daily_limit';   -- rolls the increment back
  end if;
  return c;
end;
$$;
revoke all on function public.bump_ai_usage(int) from public, anon;
grant execute on function public.bump_ai_usage(int) to authenticated;

-- ── SYLLABUS SEED (edit/extend freely) ─────────────────────
-- `subject` values match the subject names on the registration page.
insert into public.syllabus (exam, subject, topics) values
  ('jee_class12','Mathematics', array['Relations & Functions','Inverse Trigonometry','Matrices & Determinants','Continuity & Differentiability','Application of Derivatives','Integrals','Differential Equations','Vectors','3D Geometry','Probability']),
  ('jee_class12','Physics',     array['Electrostatics','Current Electricity','Magnetic Effects','EMI & AC','Optics','Dual Nature of Matter','Atoms & Nuclei','Semiconductor Devices']),
  ('jee_class12','Chemistry',   array['Solid State','Solutions','Electrochemistry','Chemical Kinetics','p-Block Elements','d & f-Block Elements','Coordination Compounds','Haloalkanes','Alcohols & Phenols','Aldehydes & Ketones','Amines','Biomolecules']),
  ('neet','Physics',            array['Kinematics','Laws of Motion','Thermodynamics','Optics','Electrostatics','Current Electricity','Magnetic Effects','Dual Nature']),
  ('neet','Chemistry',          array['Basic Concepts','Atomic Structure','Chemical Bonding','Thermodynamics','Equilibrium','Organic Chemistry','Biomolecules']),
  ('neet','Biology',            array['The Living World','Cell Biology','Genetics','Evolution','Plant Physiology','Human Physiology','Reproduction','Ecology','Biotechnology']),
  ('cbse_class10','Mathematics',array['Real Numbers','Polynomials','Linear Equations','Quadratic Equations','Arithmetic Progressions','Triangles','Coordinate Geometry','Trigonometry','Circles','Surface Areas & Volumes','Statistics','Probability']),
  ('cbse_class10','Physics',    array['Light','Human Eye','Electricity','Magnetic Effects','Sources of Energy']),
  ('cbse_class10','Chemistry',  array['Chemical Reactions','Acids Bases & Salts','Metals & Non-metals','Carbon Compounds','Periodic Classification']),
  ('cbse_class10','Biology',    array['Life Processes','Control & Coordination','How Organisms Reproduce','Heredity & Evolution','Environment']),
  ('cbse_class10','History',    array['Nationalism in Europe','Nationalist Movement in Indo-China','Nationalism in India','Age of Industrialisation','Print Culture']),
  ('cbse_class10','Geography',  array['Resources & Development','Forest & Wildlife','Water Resources','Agriculture','Minerals & Energy','Manufacturing Industries']),
  ('cbse_class10','Economics',  array['Development','Sectors of Indian Economy','Money & Credit','Globalisation','Consumer Rights']),
  ('upsc','History',            array['Ancient India','Medieval India','Modern India','World History','Art & Culture']),
  ('upsc','Geography',          array['Physical Geography','Indian Geography','World Geography','Environmental Geography']),
  ('upsc','Political Science',  array['Constitution','Parliament','Judiciary','Federalism','Elections','Local Government']),
  ('upsc','Economics',          array['Macro Economics','Indian Economy','Agriculture','Industry','Banking'])
on conflict (exam, subject) do nothing;
