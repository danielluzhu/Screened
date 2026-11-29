-- Accounts for Screened: profiles, everyone's ratings and notes, and the films
-- people add that aren't in the site's catalog.
--
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- Safe to run again; every statement replaces what it creates.
--
-- The rule throughout: anyone (signed in or not) can read everything, a
-- signed-in person can write only their own rows, and the owner (Dan) can also
-- delete anyone's review. Dan's own ratings and notes are not typed in here —
-- scripts/community_sync.py copies them from the sheet when the site is
-- published, so the sheet stays where they're written.

-- --- profiles -----------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  handle text not null unique,
  name text not null,
  avatar_url text,
  is_owner boolean not null default false,
  created_at timestamptz not null default now(),
  -- The handle is the profile's URL (/sam), so it can't shadow a page.
  constraint handle_shape check (handle ~ '^[a-z0-9][a-z0-9-]{1,23}$'),
  constraint handle_reserved check (
    is_owner or handle <> all (array[
      'dan', 'admin', 'api', 'film', 'films', 'other', 'show', 'shows', 'character',
      'characters', 'director', 'directors', 'year', 'years', 'shortlist',
      'franchises', 'suggestions', 'people', 'posters', 'thumbs', 'logos',
      'portraits', 'fonts', 'login', 'logout', 'settings', 'me', 'u', 'screened',
      'index', 'static', 'profile', 'privacy', 'terms'
    ])
  ),
  constraint name_length check (char_length(name) between 1 and 40),
  constraint avatar_length check (avatar_url is null or char_length(avatar_url) <= 500)
);

-- --- films --------------------------------------------------------------------
-- Only films outside the static catalog (Dan's list and the directors'
-- filmographies) land here, looked up on Wikidata when someone adds one.
create table if not exists public.films (
  slug text primary key,
  title text not null,
  year int,
  native_title text,
  qid text unique,
  directors jsonb not null default '[]'::jsonb,
  added_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint slug_shape check (slug ~ '^[a-z0-9-]{1,120}$'),
  constraint title_length check (char_length(title) between 1 and 200),
  constraint year_range check (year is null or year between 1870 and 2100),
  constraint native_length check (native_title is null or char_length(native_title) <= 200),
  constraint qid_shape check (qid is null or qid ~ '^Q[0-9]+$'),
  constraint directors_shape check (
    jsonb_typeof(directors) = 'array' and pg_column_size(directors) < 4000
  )
);

-- --- reviews ------------------------------------------------------------------
-- One per person per film: a tier on the site's scale and an optional note.
create table if not exists public.reviews (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  film_slug text not null,
  tier text not null,
  note text,
  updated_at timestamptz not null default now(),
  primary key (user_id, film_slug),
  constraint film_slug_shape check (film_slug ~ '^[a-z0-9-]{1,120}$'),
  constraint tier_scale check (tier in ('S', 'A', 'B', 'C', 'D', 'E', 'F')),
  constraint note_length check (note is null or char_length(note) <= 5000)
);

create index if not exists reviews_film on public.reviews (film_slug);

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists reviews_touch on public.reviews;
create trigger reviews_touch before update on public.reviews
  for each row execute function public.touch_updated_at();

-- --- people -------------------------------------------------------------------
-- The People page: every profile with how many films it has rated.
create or replace view public.people with (security_invoker = true) as
  select p.id, p.handle, p.name, p.avatar_url, p.is_owner, p.created_at,
         count(r.film_slug)::int as rated
  from public.profiles p
  left join public.reviews r on r.user_id = p.id
  group by p.id;

-- --- who may do what ----------------------------------------------------------
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_owner from public.profiles where id = auth.uid()), false)
$$;

alter table public.profiles enable row level security;
alter table public.films enable row level security;
alter table public.reviews enable row level security;

-- Column grants: nobody can make themselves the owner, or rewrite who added a
-- film. The service key (the sync script) is not bound by any of this.
revoke all on public.profiles, public.films, public.reviews from anon, authenticated;
grant select on public.profiles, public.films, public.reviews, public.people to anon, authenticated;
grant insert (id, handle, name, avatar_url) on public.profiles to authenticated;
grant update (handle, name, avatar_url) on public.profiles to authenticated;
grant insert (slug, title, year, native_title, qid, directors) on public.films to authenticated;
grant insert (film_slug, tier, note), update (tier, note), delete on public.reviews to authenticated;

drop policy if exists "profiles are public" on public.profiles;
create policy "profiles are public" on public.profiles for select using (true);
drop policy if exists "make your own profile" on public.profiles;
create policy "make your own profile" on public.profiles for insert to authenticated
  with check (id = auth.uid());
drop policy if exists "edit your own profile" on public.profiles;
create policy "edit your own profile" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "films are public" on public.films;
create policy "films are public" on public.films for select using (true);
drop policy if exists "add a film" on public.films;
create policy "add a film" on public.films for insert to authenticated
  with check (added_by = auth.uid());

drop policy if exists "reviews are public" on public.reviews;
create policy "reviews are public" on public.reviews for select using (true);
drop policy if exists "write your own review" on public.reviews;
create policy "write your own review" on public.reviews for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "edit your own review" on public.reviews;
create policy "edit your own review" on public.reviews for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "remove your own review, or any as the owner" on public.reviews;
create policy "remove your own review, or any as the owner" on public.reviews
  for delete to authenticated using (user_id = auth.uid() or public.is_owner());
