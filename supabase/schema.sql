-- Accounts for Screened: profiles, everyone's ratings and notes, and the films
-- people add that aren't in the site's catalog.
--
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- Safe to run again; every statement replaces what it creates.
--
-- The rule throughout: anyone (signed in or not) can read everything, a
-- signed-in person can write only their own rows, and the owner (Dan) can also
-- delete anyone's review or reply.
--
-- Visitors without an account can like films and notes, leave a note and reply
-- to one. The site signs them in anonymously the first time they do (Supabase:
-- Authentication -> Sign In / Providers -> "Allow anonymous sign-ins"), so they
-- too have an id the rules can hold them to: they can take back their own likes
-- and remove their own notes, from that browser. They get no profile, so their
-- notes show as "Anonymous" and carry no rating. Dan's own ratings and notes are not typed in here —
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
-- One per person per film: a tier on the site's scale and a note, either of
-- which may be missing but not both. Anonymous notes never have a tier.
create table if not exists public.reviews (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  film_slug text not null,
  tier text,
  note text,
  updated_at timestamptz not null default now(),
  primary key (user_id, film_slug),
  constraint film_slug_shape check (film_slug ~ '^[a-z0-9-]{1,120}$'),
  constraint tier_scale check (tier in ('S', 'A', 'B', 'C', 'D', 'E', 'F')),
  constraint note_length check (note is null or char_length(note) <= 5000)
);

-- Upgrading a database made before anonymous notes: reviews gain an id for
-- likes and replies to point at, the tier becomes optional, and a review no
-- longer needs a profile behind it.
alter table public.reviews add column if not exists id uuid not null default gen_random_uuid();
alter table public.reviews alter column tier drop not null;
alter table public.reviews drop constraint if exists reviews_user_id_fkey;
alter table public.reviews add constraint reviews_user_id_fkey
  foreign key (user_id) references auth.users (id) on delete cascade;
alter table public.reviews drop constraint if exists tier_or_note;
alter table public.reviews add constraint tier_or_note
  check (tier is not null or nullif(btrim(note), '') is not null);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'reviews_id_key') then
    alter table public.reviews add constraint reviews_id_key unique (id);
  end if;
end $$;

create index if not exists reviews_film on public.reviews (film_slug);

-- --- likes and replies ----------------------------------------------------------
-- A like is one row per person per film, or per person per note.
create table if not exists public.film_likes (
  film_slug text not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (film_slug, user_id),
  constraint film_slug_shape check (film_slug ~ '^[a-z0-9-]{1,120}$')
);

create table if not exists public.note_likes (
  review_id uuid not null references public.reviews (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (review_id, user_id)
);

-- Replies hang off a note, one level deep.
create table if not exists public.replies (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.reviews (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  constraint body_length check (char_length(btrim(body)) between 1 and 2000)
);

create index if not exists replies_review on public.replies (review_id, created_at);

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
         count(r.tier)::int as rated
  from public.profiles p
  left join public.reviews r on r.user_id = p.id
  group by p.id;

-- --- who may do what ----------------------------------------------------------
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_owner from public.profiles where id = auth.uid()), false)
$$;

-- Signed in without an account: the visitor's browser has an anonymous session.
create or replace function public.is_anonymous() returns boolean
language sql stable as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
$$;

alter table public.profiles enable row level security;
alter table public.films enable row level security;
alter table public.reviews enable row level security;
alter table public.film_likes enable row level security;
alter table public.note_likes enable row level security;
alter table public.replies enable row level security;

-- Column grants: nobody can make themselves the owner, or rewrite who added a
-- film. The service key (the sync script) is not bound by any of this.
-- Anonymous sessions use the authenticated role too; the policies below are
-- what keep them from profiles, ratings and the catalog.
revoke all on public.profiles, public.films, public.reviews, public.film_likes,
  public.note_likes, public.replies from anon, authenticated;
grant select on public.profiles, public.films, public.reviews, public.people,
  public.film_likes, public.note_likes, public.replies to anon, authenticated;
grant insert (id, handle, name, avatar_url) on public.profiles to authenticated;
grant update (handle, name, avatar_url) on public.profiles to authenticated;
grant insert (slug, title, year, native_title, qid, directors) on public.films to authenticated;
grant insert (film_slug, tier, note), update (tier, note), delete on public.reviews to authenticated;
grant insert (film_slug), delete on public.film_likes to authenticated;
grant insert (review_id), delete on public.note_likes to authenticated;
grant insert (review_id, body), delete on public.replies to authenticated;

drop policy if exists "profiles are public" on public.profiles;
create policy "profiles are public" on public.profiles for select using (true);
drop policy if exists "make your own profile" on public.profiles;
create policy "make your own profile" on public.profiles for insert to authenticated
  with check (id = auth.uid() and not public.is_anonymous());
drop policy if exists "edit your own profile" on public.profiles;
create policy "edit your own profile" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "films are public" on public.films;
create policy "films are public" on public.films for select using (true);
drop policy if exists "add a film" on public.films;
create policy "add a film" on public.films for insert to authenticated
  with check (added_by = auth.uid() and not public.is_anonymous());

drop policy if exists "reviews are public" on public.reviews;
create policy "reviews are public" on public.reviews for select using (true);
drop policy if exists "write your own review" on public.reviews;
-- A rating needs a profile; an anonymous note has neither.
create or replace function public.may_write_review(tier text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.is_anonymous() then tier is null
    else exists (select 1 from public.profiles where id = auth.uid())
  end
$$;

create policy "write your own review" on public.reviews for insert to authenticated
  with check (user_id = auth.uid() and public.may_write_review(tier));
drop policy if exists "edit your own review" on public.reviews;
create policy "edit your own review" on public.reviews for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.may_write_review(tier));
drop policy if exists "remove your own review, or any as the owner" on public.reviews;
create policy "remove your own review, or any as the owner" on public.reviews
  for delete to authenticated using (user_id = auth.uid() or public.is_owner());

drop policy if exists "film likes are public" on public.film_likes;
create policy "film likes are public" on public.film_likes for select using (true);
drop policy if exists "like a film" on public.film_likes;
create policy "like a film" on public.film_likes for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "unlike a film" on public.film_likes;
create policy "unlike a film" on public.film_likes for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "note likes are public" on public.note_likes;
create policy "note likes are public" on public.note_likes for select using (true);
drop policy if exists "like a note" on public.note_likes;
create policy "like a note" on public.note_likes for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "unlike a note" on public.note_likes;
create policy "unlike a note" on public.note_likes for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "replies are public" on public.replies;
create policy "replies are public" on public.replies for select using (true);
drop policy if exists "reply to a note" on public.replies;
create policy "reply to a note" on public.replies for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "remove your own reply, or any as the owner" on public.replies;
create policy "remove your own reply, or any as the owner" on public.replies
  for delete to authenticated using (user_id = auth.uid() or public.is_owner());
