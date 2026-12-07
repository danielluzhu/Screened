# Screened

A website that tracks my favorite films, shows and characters.
<https://danielluzhu.github.io/Screened/>

Basically a place for me to fanboy or critique.

Two names that deliberately did not change with it: `Favorites.numbers` is the
Numbers document itself — the source of truth, and a file that exists under that
name outside this repo — and the `favorites` systemd unit and tmux session are
running processes on this box. Renaming either is a separate job from renaming
the site, and touches the write path rather than the branding.

## Running

Served by Bun, no dependencies to install:

```sh
bun run server.ts          # http://localhost:3000
bun run dev                # same, with auto-reload on file changes
PORT=8080 bun run start    # different port
```

In tmux, so it survives leaving the terminal:

```sh
tmux new -d -s favorites -c /workspace 'bun run server.ts'
tmux attach -t favorites   # detach with ctrl-b then d
tmux kill-session -t favorites
```

### As a service

`/etc/systemd/system/favorites.service` runs it as `ubuntu` on boot:

```sh
sudo systemctl status favorites
sudo systemctl restart favorites     # after editing server.ts
sudo journalctl -u favorites -f      # logs
```

A system unit rather than `systemctl --user`, because there's no user D-Bus
session on this box. The unit sets `PATH` and `HOME` explicitly — systemd starts
with a bare environment, and both Bun and the `python3` helpers the server
spawns have to be findable. `TimeoutStopSec=30` gives an in-flight rating write
time to finish rewriting the document instead of being killed halfway.

**`Restart=always`, not `on-failure`.** systemd counts SIGTERM, SIGINT, SIGHUP,
SIGPIPE and a zero exit as *clean*, so `on-failure` watches without acting while
a stray `pkill`, an OOM sweep or a tidy shutdown takes the site down — and
leaves it down. That is not a hypothetical: a `pkill -f "bun run server.ts"`
during a build once left the service dead for two hours with systemd reporting
nothing wrong. `always` covers every way the process can end. An explicit
`systemctl stop` is still honoured and is *not* restarted, so manual control
survives.

**No start rate limit** (`StartLimitIntervalSec=0`). The default gives up
permanently after five restarts in sixty seconds, and a unit parked in `failed`
is the one state this service must never reach — "keep it running" has to hold
at 3am with nobody watching. The trade is real: a genuinely broken `server.ts`
now retries every three seconds forever rather than stopping, so a crash loop
shows up in `journalctl -u favorites -f` instead of in a dead unit. Restore
`StartLimitBurst=5` with `StartLimitIntervalSec=60` to have it give up again.

Supervision is process-level. A server that is alive but wedged still counts as
"running" to systemd; catching that needs a health check, which is a timer
curling `/api/data` and restarting on failure, and isn't set up.

Verified by killing it: SIGTERM back in 4s, SIGKILL back and serving in 4s,
`systemctl stop` stays down, and the `multi-user.target.wants` symlink brings it
up on boot.

## Published site

A read-only copy is published at <https://danielluzhu.github.io/Screened/> from
the `docs/` folder on `main`. Rebuild it after changing the data, then push:

```sh
python3 scripts/build_static.py     # regenerates docs/
git add -A docs && git commit -m "rebuild site" && git push
```

Pages serves static files only, so the copy differs from the local server in two
ways: `/api/data` becomes `docs/api/data.json`, and every `/film/<slug>` style
route is written out as a real directory with an `index.html` rather than being
resolved per request.

The published copy is for friends to read, so nothing of Dan's can be changed
there. Each page is marked `data-site="public"`, and on those pages his notes
(film notes, the spoiler analysis, a character's "why") are drawn as text with
no box to type in, and his tiers are plain badges. `public/static.js` hides
the add and edit forms and the short-list and watching marks, and refuses any
write to the site itself; requests to Supabase, for accounts, pass through. It
hides rather than removes the forms, since `app.js` looks those nodes up by id
after its data fetch resolves and a missing one throws before the film list
ever renders. Edit locally, rebuild, push.

With accounts on, the local server is locked the same way unless Dan is signed
in: `community.js` marks the page `data-site="public"` and loads `static.js`
before the page scripts run. It guesses from Supabase's saved session and the
owner id it remembered last time, and reloads once if the guess was wrong, so
the first sign-in on a browser takes a reload to bring the editors up.

The build takes the base path as its one argument (`/Screened` by default);
pass `/` if the site is served from a domain's root.

### On Vercel

`vercel.json` builds the same static copy at base `/` and serves `docs/` as
files. Nothing runs there:

```json
"buildCommand": "python3 scripts/build_static.py /",
"outputDirectory": "docs"
```

Without it Vercel finds a `package.json` whose `start` is `bun run server.ts`,
deploys that as a serverless function, and the function crashes —
`FUNCTION_INVOCATION_FAILED`. It could not have worked however it were
configured: `server.ts` binds a port, which serverless doesn't do, and every
write path shells out to Python to edit `Favorites.numbers`, which needs a
writable disk that outlives the request. Vercel gets the same read-only copy
GitHub Pages does.

The base matters, and the root case was broken. `build_static.py` escaped the
base by prefixing a backslash to it, which is right for `/Screened` but at base
`/` the base is the empty string, so the slug regex came out matching a literal
backslash and every detail page failed to find its own slug. The base is escaped
for a regex literal now, and both bases are checked.

## Accounts

Friends sign in with Google and keep their own list: a tier and a note per
film, on Dan's scale. Each person has a profile at `/<handle>` laid out like
the front page, the **People** tab lists everyone, and every film page shows
everyone's ratings under **Everyone else**. Anyone can sign up; anyone,
signed in or not, can read.

Visitors without an account can join in too: like a film, like a note, reply
to one, and leave a note of their own, shown as **Anonymous** and without a
rating. The first time they do, the site signs them in anonymously (a Supabase
feature), which gives them an id the database rules can hold them to — they
can take back their likes and remove their own notes and replies from that
browser, and can't touch anyone else's. Dan can remove any note or reply.

It runs on [Supabase](https://supabase.com) (a hosted Postgres with sign-in
built in), so the site itself stays static files on Pages. `community.js` talks
to it from the browser; `supabase/schema.sql` holds the tables and the rules:
everyone reads everything, a person writes only their own rows, and the owner
can remove anyone's review or reply. Dan's own ratings and notes are not typed into the
site — they stay in the sheet, and `scripts/community_sync.py` copies them to
his profile, so a friend's account can never change them.

A profile is reached without a file per person: Pages serves `404.html` for any
address it has no file for, and that page is `profile.html`, which reads the
handle off the address. Films people add from Wikidata are reached the same way
at `/other/<slug>`. `/dan` goes to the front page, which is Dan's profile.

Signed out, the front page is Dan's list. A friend who is signed in and comes to
it from outside the site — a bookmark, a typed address, the sign-in round trip —
lands on their own profile instead; following **Films** or the wordmark from
inside the site still shows Dan's. `community.js` keeps their handle in
localStorage beside the session, so the move happens before Dan's list draws.

With `public/community-config.js` blank, none of it runs: no sign-in button, no
People tab, no ratings section.

### Setting it up

1. Make a free project at supabase.com. In **SQL Editor**, paste
   `supabase/schema.sql` and run it.
2. Google sign-in: in Google Cloud Console, **APIs & Services → Credentials →
   Create credentials → OAuth client ID** (web application), with
   `https://<project>.supabase.co/auth/v1/callback` as the authorized redirect
   URI. In Supabase, **Authentication → Sign In / Providers → Google**: turn it
   on and paste the client ID and secret.
   Under **User Signups** on the same page, turn on **Allow anonymous
   sign-ins**, for visitors who like and reply without an account.
3. **Authentication → URL Configuration**: Site URL
   `https://danielluzhu.github.io/Screened/`; redirect URLs
   `https://danielluzhu.github.io/Screened/**` and `http://localhost:3000/**`.
4. **Project Settings → API Keys → Legacy API keys**: put the project URL and
   the `anon` key in `public/community-config.js` (both are public by design),
   and the URL and `service_role` key in `~/.config/screened/supabase.env` —
   never in the repo, since that key ignores every rule:

   ```sh
   SUPABASE_URL=https://<project>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<service_role key>
   ```

5. Sign in on the site with your own Google account (skip the profile form),
   then make that account the owner's and copy your list across:

   ```sh
   python3 scripts/community_sync.py --claim <your google email>
   python3 scripts/community_sync.py
   ```

Run `community_sync.py` whenever the site is published, after the rebuild, so
your profile keeps up with the sheet.

## Data

`Favorites.numbers` is the source of truth. `scripts/extract.py` reads it and
writes `data.json`, which the server hands to the page at `/api/data`:

```sh
python3 -m pip install --user numbers-parser   # once
python3 scripts/extract.py                     # after editing the Numbers file
```

The server re-reads `data.json` on each request, so a refresh picks up changes
without a restart.

`summary`, `trailer` and `scores` are read only by a film's own page and were
about three quarters of `films[]`, so `extract.py` writes them to
`film-details.json` instead and the film page fetches its own entry — the same
trade `other-films.json` makes. `data.json` is 140KB gzipped rather than 280KB,
on every page.

**Country** is normalized: `China`/`Chinese`/`chinese` and friends collapse into
a `region` field used for filtering. The original string is kept and is what the
page shows.

### Cards

Every grid uses one card, `.tile`: the art fills it and the details sit on a
dark scrim across the bottom. The tier badge is pinned to a single character's
width in the corner, because a `<select>` otherwise sizes itself to its widest
option ("Remove").

Two aspect ratios, picked by what the art actually is:

| View | Ratio | Why |
| --- | --- | --- |
| Films, Characters | 2:3 | posters, and portraits are tall far more often than not |
| Shows | 3:2 | art is mostly a banner — 1280×320 up to 9215×2000 |

Show art carries its wordmark low in the frame, right where the scrim lands, so
wide tiles bias the crop upward (`object-position: center 32%`). Wide tiles
also drop to three lines — with four, the scrim grew tall enough to cover the
whole card.

Chips don't go on tiles. Genres and streaming services are filters and detail
pages instead; the film service filter is built from what `streaming.json`
actually found, so a service nothing is on never shows up as a dead option. The
(The Music tab was the one exception, keeping its genres on the card because a
song had no page of its own to read them on.)

The `.film` row card still exists — the film, director and suggestions pages use
it.

On a film's own page the title runs full width above the poster rather than
beside it, so it starts on the same left edge as the tabs and everything else
in the column. The poster and the facts panel then share the row below, which
also fills the space that sat empty to the poster's right.

The artwork is a link to the item's own page, everywhere it appears: the tiles,
the row cards, the director and year lists, and the backlog. It is the biggest
target on a card and clicking it used to do nothing. The title beside or over
the art already links to the same place, so the wrapper (`.art-link`) is
`aria-hidden` and `tabindex="-1"` — otherwise every card would be read out twice
and take two tab stops to get past. Suggestion cards are the exception: those
films aren't in the list, carry no slug, and have no page to reach.

### Masthead

The wordmark sits under a gold eyebrow and over a short gradient rule, with a
warm glow behind it — light thrown from a projector, which is the one image the
name earns. The glow is anchored to the content column rather than the viewport,
so it stays behind the title instead of drifting to whatever is right of centre
on a wide screen, and it's scoped off `.film-masthead`, where the header is only
a back link.

The tabs lost their folder borders for a single underline indicator, gold on the
active one. Fewer lines competing with the artwork below, and one unambiguous
mark for where you are.

`.tabs` carries a negative left margin of exactly one tab's side padding, so the
first tab's text sits on the same left edge as the eyebrow, wordmark and tagline
above it. Without it the row started 15px inside the rest of the header, which
is small enough to look like a mistake rather than a margin.

### Theme

Black, always. The `prefers-color-scheme: light` palette is gone: the page is
carried by artwork now, and a light background fought it. Panels step up from
pure black rather than down from grey so cards still separate from the page.
Contrast against `#000` is roughly 18:1 for body text, 8:1 for muted text and
11:1 for the accent, all well past the 4.5:1 floor.

The tile scrim is the one thing that was already theme-independent — light text
on a dark gradient, because a poster can be any colour.

### The short list

Films picked out to watch next — a hand-made counterpart to the ranked queue on
`/suggestions`, which is generated. The + on any film's tile puts it on the list
and the − takes it off, and `/shortlist` is the view.

**Plus and minus, not a star.** A star is the universal mark for a favourite,
which is the one thing this isn't: the short list is "watch this next", and half
of what's on it hasn't been seen, let alone loved. Nor a tick, however common
+ → ✓ is elsewhere — the short list page carries a "Watched since" section, so a
tick would read as watched and trade one confusion for another. Plus adds, minus
takes away, and neither says anything about how good the film is.

It lives in `Favorites.numbers`, in a **Short list** column appended after
`Full analysis`, because it is a decision you made rather than something a
script worked out — the same reason ratings and critiques live there. The column
is created on first use by `numbers_io.ensure_column`, so a document without it
reads as nothing shortlisted, and a save backs the document up first like any
other write.

```sh
python3 scripts/set_shortlist.py --list          # what's on it
echo '{"title": "Yi Yi", "year": 2000, "on": true}' | python3 scripts/set_shortlist.py
```

The view splits into *To watch* and *Watched since*: a film you rated is still on
the list until you take it off, and it shouldn't sit among the ones you haven't
seen. Nothing enforces that only unrated films go on it — the list is yours —
but that split is what it's shaped for.

### Currently watching

Films you've started and haven't finished. The ▶ under the + on any film's tile
marks it, and clicking it again clears it. On the Films tab, sorted by tier,
these films sit in a **Currently watching** group above tier S instead of in
their own tier.

Like the short list, it's stored in `Favorites.numbers`, in a **Watching** column
after `Short list`. The column is created the first time you use it.

```sh
python3 scripts/set_watching.py --list           # what's being watched
echo '{"title": "Tokyo Taxi", "year": 2025, "on": true}' | python3 scripts/set_watching.py
```

### Editing ratings

Click any tier badge on the Films tab to change a rating. The change is written
back into `Favorites.numbers` itself, so Numbers and the site never disagree.

Because a save rewrites the whole document (~1.4s), the server coalesces rapid
edits into one write and serializes them behind a lock (`.favorites.lock`), which
`scripts/autofill.py` also takes. Every save first copies the current file to
`backups/`, keeping the last 20.

Tiers run `S` (best) through `F`, plus `?` for unrated. The sheet originally used
a numeric scale where `0` was best; `scripts/retier.py` folded those in:

```sh
python3 scripts/retier.py 0=S 1=A     # what was already run
```

### Editing details

**Edit details** on a film's own page opens year, director, country of origin and
genre for editing; saving writes them back into `Favorites.numbers` the same way
ratings do. This is how the films `autofill.py` couldn't resolve (see
`needs-attention.txt`) get filled in.

Director and genre are comma-separated lists — the page splits them apart again.
The genre buttons under that field offer the genres already in use, so the
front-page filter doesn't gain a near-duplicate for every film.

Year is part of a film's identity: posters and streaming links are keyed by
title plus year, so changing it re-keys those indexes and moves the film's page
to a new URL. Changing it to collide with another row of the same title is
refused — that would give two films one page and one poster.

### Posters

```sh
python3 scripts/posters.py            # fetch any that are missing
python3 scripts/posters.py --force    # re-fetch everything
```

Each film is resolved to its Wikidata item, then to its English Wikipedia
article, whose lead image is the poster. Films Wikidata couldn't match get a
second pass that full-text searches Wikipedia; a hit is only accepted if the
article really is a film (checked against Wikidata), the title matches once
punctuation and disambiguators are stripped, and the year is within one of the
recorded year. Search rank alone is not enough — before those checks were added
it matched *Yiyi* to *The Wandering Earth*.

Images land in `public/posters/` with an index in `posters.json`. Films without
one render a dashed placeholder rather than shifting the layout.

A few arrive with a thin white frame around the artwork. The tiles crop to 2:3
with `object-fit: cover`, so a frame on whichever axis *isn't* cropped survives,
and against a black page two white pixels read as a bar across the card — which
is what *Ip Man* looked like:

```sh
python3 scripts/trim_posters.py --dry-run    # report
python3 scripts/trim_posters.py              # trim them
```

It removes a *frame*, never a background. An edge has to be light and flat along
its whole length, and at most 3% of that dimension — a frame always is, a
light-coloured poster like *Forrest Gump* never is, so its white margin loses ten
pixels and its artwork nothing. Flatness is measured between the 5th and 95th
percentile of the line rather than its outright range: JPEG noise puts a clean
white line anywhere in 245-255, and one stray dark pixel shouldn't save a border.
That last detail is what first let *Ip Man*'s bottom edge through. 49 of 296
posters had one. Needs Pillow.

Note these are non-free posters that Wikipedia hosts under fair use. A local copy
for a private list is comparable use; check that still holds before putting this
site on a public domain.

### Thumbnails

```sh
python3 scripts/thumbs.py                    # anything not built yet
python3 scripts/thumbs.py --force            # rebuild all of them
python3 scripts/thumbs.py --prune            # drop thumbs with no original
python3 scripts/thumbs.py posters portraits  # only these sets
```

Every image set was loading at full size and being drawn at a fraction of it.
A poster averages 89KB and renders into a 52px slot, so scrolling the front page
pulled about 17MB of artwork; the JSON the page fetches first is a tenth of that
and arrives gzipped. Director portraits are stored at 330px and drawn at 44px,
and the character art runs to 968px median against a 240px tile.

So each set gets a WebP copy in `public/thumbs/<set>/`, sized at twice the
largest slot the pages draw it into:

| set | width | why |
| --- | --- | --- |
| `posters` | 124px | the 62px suggestion card, widest of the list slots |
| `portraits` | 176px | the 88px avatar on a director's own page |
| `characters` | 480px | the 240px tile in the characters grid |
| `shows` | 600px | the 300px tile, which is the wide grid |

That is 33.7MB of artwork down to 3.0MB. Originals are untouched — they are what
these are rebuilt from, and what a page falls back to.

A thumbnail keeps the original's full filename and adds `.webp`, so
`naruto.png` and `naruto.webp` — `public/shows` has both — can't collapse onto
one file whose source depends on directory order. Pages derive the thumb path
from the image URL at runtime rather than storing a second one, so the base path
`build_static.py` rewrites into those literals carries across, and an image with
no thumbnail yet loads the original instead of breaking.

`posters.py` runs this for its own set after a download, and `build_static.py`
runs all four before publishing, so the deployed site is current whichever image
script ran last. Needs Pillow; without it both callers skip it and the pages
serve full-size images.

### Autofilling year, director, and franchise

```sh
python3 scripts/autofill.py --dry-run   # report what it would fill
python3 scripts/autofill.py             # write it back
```

Looks each film up on Wikidata and fills in missing release years, directors, and
series membership (which drives the Franchises tab). It matches on title plus the
year already recorded, and **leaves anything ambiguous blank** rather than
guessing — unmatched and ambiguous titles are listed at the end of the run for
you to fill in by hand (see *Editing details* above).

### Genres

The Genre column holds exactly 20 values, listed in `scripts/genres.py`. They
came from Wikidata, whose vocabulary is granular enough to give nearly every
film its own label — 105 distinct ones across 188 films, most used once, which
is not a filter anybody can use.

`ALIASES` in that file maps every source label onto the canon. Compounds split
rather than collapse (`Comedy drama` → Comedy + Drama, `Fantasy anime` → Anime +
Fantasy), so consolidating lost nothing. Labels that were never genres in the
first place (`Flashback`, `Independent`, `Screenlife`, `White savior`, `Art`)
are dropped.

`RETIRED` holds the second pass, 30 → 20. The twenty that survive are forms —
you can say how a film of that genre is shaped. The ten that went are a subject
(`Sport`, `Biographical`), a register (`Epic`), a style (`Noir`), a situation
(`Survival`) or a theme (`LGBTQ`): ways of qualifying a drama or a thriller
rather than alternatives to one, which is why they fold without leaving a hole.
The map is applied to `ALIASES` programmatically, so no alias can be left
pointing at a genre that no longer exists.

```sh
python3 scripts/consolidate_genres.py            # show what would change
python3 scripts/consolidate_genres.py --apply    # write it back
```

Labels that name a medium as well as a genre are handled by rule rather than
by listing every genre against every medium: `thriller anime`,
`drama television series` and `mystery fiction` have the medium stripped and
what remains resolved as a label in its own right. Anime keeps its medium,
which is what the hand-written anime entries do too. Films rarely needed this;
the Shows pull does, constantly.

`autofill.py` and `recommend.py` both fold through `genres.canonical()`, so a
fresh Wikidata pull can't grow the list back past 20, and `set_details.py`
rejects a genre typed on a film's page that isn't in the canon. A new Wikidata
label that no alias covers is reported as UNMAPPED rather than silently
dropped — add it to `ALIASES` and re-run.

Re-running is safe: every canonical genre is an alias of itself, so a second
pass over an already-folded column reports zero changes.

### Character rankings

Characters carry the same S–F/? tier as films, in the Characters sheet's Tier
column. Click the badge on a card to change it; the Characters tab groups by
tier by default and can also sort by name or show.

The badges deliberately don't show the scale's wording the way the film ones do
— "Could not finish" is about a film, not about Levi.

### Shows

The Shows sheet holds nine columns — show, original title, years, seasons,
episodes, author, country, genre and format — and only the first is typed by
hand. `scripts/shows.py` fills the rest:

```sh
python3 scripts/shows.py            # dry run: report what it would write
python3 scripts/shows.py --apply    # write it, and regenerate data.json
python3 scripts/shows.py --only "Bleach" --apply    # one show
```

Wikidata answers first. It is asked for a television or anime series
specifically, because "Death Note" otherwise resolves to the manga, which has
different dates and no seasons. For an adaptation the author comes from the
source work, so Bleach credits Tite Kubo rather than the studio.

**Wikipedia fills the gaps**, through `scripts/infobox.py`. The gaps are not
rare: Bleach carries a start date and no end date, Paranoia Agent no season
count, and "Had I Not Seen the Sun" has no Wikidata item at all. Each field is
taken from the article's infobox only where Wikidata left it blank, so the two
can't fight over a fact they both have. Years are the exception — a start year
on its own is not a run, so where the article knows when a series finished and
the two agree on when it began, its span wins whole.

Two infobox families cover television: live-action series use
`{{Infobox television}}`, anime articles split the same facts across
`{{Infobox animanga/Header}}` and `{{Infobox animanga/Video}}`, and both are
read. Parsing them with a regex doesn't survive contact with real articles —
fields hold nested templates, references and piped links, all full of the `|`
that separates one field from the next — so the scanner tracks template and
link depth and splits only at the top.

**Genres are the film vocabulary**, folded through `genres.canonical()`. A
series arrives labelled by medium as much as by genre ("thriller anime",
"drama television series", "mystery fiction"), so the medium is stripped and
what remains is resolved as a label in its own right; anime keeps its medium
because `Anime` is in the canon and is worth filtering on. A show and a film
that share a genre therefore share a filter value.

**Format is two values**, Animated or Live action, from what Wikidata says the
series is an instance of, falling back to which infobox family the article
uses. Two, because that is the whole of the distinction being drawn — a filter
with a long tail of production techniques would be worse at the one question
it is asked.

The Shows tab filters on region, genre and format. Only values some show
actually has are offered, the way the film service filter works: thirteen shows
against nine regions and twenty genres would otherwise be mostly dead options.
Each carries its count. Region reuses the film normalization, so the sheet's
"mainland China" and "United States" — Wikidata's spelling, not the hand-typed
one on the Films sheet — filter as China and USA.

Seasons and episodes reach the tile; genre, format and author sit on the show's
own page, since chips don't go on tiles.

### Music

**The Music tab is gone from the site.** The pipeline behind it is not: the
Music sheet, `/api/music`, `add_song.py`, `set_song_tier.py` and
`music_autofill.py` all still work, and `extract.py` still reads the sheet into
`data.json`. Only the UI was removed, so putting the tab back is markup and a
render function rather than a rebuild. What follows describes that pipeline.

The Music sheet mirrors Films: artist sits where the director does, album where
the franchise does. Country is the artist's; **genre is the album's** — a
single's own genre tags are patchier than the record's. The sheet is created on
first use, so a document without it is fine.

Songs are added with just a title and artist. Album, year, country and genre are
looked up afterwards, detached, the same way a new film waits on its poster:

```sh
python3 scripts/music_autofill.py                 # every song missing fields
python3 scripts/music_autofill.py --only "Rosa"   # one song
python3 scripts/music_autofill.py --dry-run       # look, don't write
```

Only blank cells are filled, so anything typed by hand survives. Candidates are
searched on the title alone — `wbsearchentities` matches labels, so "Bohemian
Rhapsody Queen" matches nothing — and the artist is applied afterwards as a
filter. A named artist that matches no candidate fills nothing rather than
guessing at someone else's song of the same name.

Music genres are left as Wikidata writes them (minus the "… music" suffix).
Unlike films they aren't folded into a canon: there's no listening history yet
to calibrate one against. If they sprawl, `scripts/genres.py` is the pattern to
copy.

### Summaries

Each film page carries 5–10 sentences on what the film is and how it was
received, under a *Summary* heading above your own Notes, split into a **Story**
block and a **Reception** block.

```sh
python3 scripts/summaries.py                  # every film missing one
python3 scripts/summaries.py --film "Parasite" --year 2019
python3 scripts/summaries.py --lead-only      # skip the slow reception pass
python3 scripts/summaries.py --resplit        # re-sort stored text, no network
python3 scripts/summaries.py --dry-run
```

The two halves are decided per sentence by content, not by which section the
sentence came from. A Wikipedia lead habitually closes on scores, takings and
awards, so splitting structurally would leave those sitting in the premise —
`RECEPTION_MARKERS` in `summaries.py` is what sorts them. The opening sentence
is always "X is a YEAR film directed by …", so it stays with the story whatever
else it mentions. Both halves are stored in `summaries.json`, along with
`summary` — the same sentences in their original order, kept for anything
reading the older single field.

`--resplit` re-sorts what is already on disk without fetching anything, so
adjusting the markers costs one offline run rather than 185 Wikipedia requests.
Films whose summary has no reception content at all (14 of them) simply render
the one block.

**The text is Wikipedia's, not invented.** Writing these from a model's own
memory would mean making up box-office figures and review scores for 190-odd
films, most of them not English-language. So each summary is quoted: the lead
section for what the film is, then the *Critical response* section for how it
landed. Every entry in `summaries.json` stores the article and URL it came
from, and the page renders it as a credited quotation — Wikipedia's text is
CC BY-SA 4.0, so keep that attribution visible if this site ever goes public.

The lead is taken from both ends and not the middle: a Wikipedia lead opens with
what the film is and closes with how it landed, while the middle is production
trivia.

Two passes, because the API only batches part of it. `prop=extracts` returns at
most **one** full-text extract per request no matter what `exlimit` says, but
with `exintro` it will return twenty. So pass 1 pulls every lead in about ten
requests — the whole site is populated in under a minute — and pass 2 fetches
reception sections one film at a time, checkpointing every ten. An interrupted
run keeps everything it had.

Films whose article can't be confidently identified are skipped rather than
guessed at, the same rule `posters.py` uses, and listed at the end along with
any summary that came out under five sentences because the article is a stub.

### Directors and Years

`/directors` and `/years` are indexes over the per-item pages that already
existed at `/director/<slug>` and `/year/<year>` — before these there was no way
to reach one except from a film.

Every page in the nav carries the front page's masthead verbatim — eyebrow,
wordmark, tagline, glow and tabs — with the current tab marked `is-active` and
`aria-current`. Above the tab row all seven render byte-identical, which is
checked by screenshotting that strip on each and comparing hashes. On the six
that aren't the front page the wordmark is a link rather than an `h1`, since
each already has its own `h1` in the body.

**Every tab is a link.** Franchises, Characters and Shows used to switch the
view in place while the other tabs navigated, so half the nav changed the page
and half didn't. They are now URLs of their own, served the front page's markup;
`currentView()` in `app.js` picks which section to show by matching the end of
`location.pathname`, which needs no rewriting to work under the `/Screened` base.
Old `#franchises` links still resolve, through the same function.

`/characters` and `/shows` are also the names of image directories under
`public/`. The routes match those two paths exactly, so `/characters/itachi.webp`
still falls through to the static handler, and in `docs/` the page sits in the
directory alongside the artwork.

The detail pages carry it too. `/film/<slug>`, `/year/<n>`, `/director/<slug>`,
`/character/<slug>`, `/show/<slug>` and `/other/<slug>` each mark the section
they belong to, so the bar says where you are rather than only where you can go
— a year page lights *Years*, a film page *Films*. The `.back` link they used to
carry instead is gone: the tabs cover it, and each page's own body still links
back to whatever it belongs to.

That is one masthead on every page of the site, 251px of it. It's checked by
screenshotting the strip above the tab row on each kind of page and comparing
pixels against the front page — thirteen of them, none differing by more than
antialiasing (0 pixels differing by more than 3 per channel).

Two things that comparison caught, both invisible until measured. The gradient
rule under the wordmark was sized `max-width: 60%`, which resolved against a
full-width `h1` on the front page and a `fit-content` link everywhere else, so
the gradient was drawn over two different widths and came out a shade different
on each; it is `min(180px, 40vw)` now, which no container can change. And the
comparison strip has to stop above the tab row — below it the pages differ by
design, because a different tab is lit.

Directors sort on what you've rated, better tiers first: more `S` films puts a
director ahead however many `A` films the next one has, more `A` breaks that
tie, and so on down the scale. Volume only counts within a tier. Films still
sitting at `?` don't rank at all, so the 57 directors you've watched but never
rated fall below the 99 you have — under the old count-first sort, one `S` film
lost to eight unrated ones. *Most watched* and *A–Z* are still there in the
sort control.

Each card carries a badge per tier with a count, so a director you rate
consistently reads differently from one you rate all over the place, and says
`N rated of M watched` whenever those differ — that first number is what the
order runs on. It also shows how many of their other films aren't in the list
yet.

Years group into decades. A year page exists for anything with box-office
figures, not only years you've watched from, so the index defaults to the 46
years you have watched and can show all 107 — the extra ones muted, because
they're worth reaching but aren't part of the list.

### Director portraits

```sh
python3 scripts/director_photos.py                    # any that are missing
python3 scripts/director_photos.py --only "Ang Lee"
python3 scripts/director_photos.py --force            # re-fetch everything
```

Wikidata carries the portrait directly as `P18`, so this needs none of the
article matching `posters.py` does for films — the director's own item names the
file and Commons serves a thumb. It cannot pick the wrong picture the way a
title search can.

Directors that `directors.py` already resolved have a qid. The rest are searched
for by name and only accepted when the label matches exactly, the item is a
human (`P31=Q5`), and its occupations include directing — otherwise an actor of
the same name would end up as the portrait. Unmatched directors are listed at the
end of the run rather than guessed at.

`wikidata.claim_values` returns only entity ids and timestamps, so it drops `P18`
— a `commonsMedia` value is a plain string. `director_photos.py` reads those
itself rather than widening the shared helper, which `autofill.py` relies on for
that filtering.

Thumbnails are requested at 320px, which covers the 260px cards. Asking for much
more is counterproductive: above roughly 340px Commons stops generating a thumb
for the portraits that are small to begin with and hands back the original, which
took one 35KB portrait to 180KB and the set from 5MB to 27MB.

**Unlike the posters, these are freely licensed** — Commons hosts no fair-use
media. The licence and author come back with the image, are stored in
`director-photos.json`, and are shown under the portrait, because CC BY-SA needs
the credit visible.

### Adding a film at a tier

A film that isn't in the list — one of a director's other films, whether in the
list on their page or on its own page — carries a dashed badge with a `+` in it.
Picking a tier adds the film at that tier; picking `?` adds it unrated, which is
the watch-next queue. On success the control becomes the badge it just earned,
so the row reads the same as one that was always in the list.

The options are single characters with the meaning on each one's tooltip, for
the same reason the rating badge is pinned to a fixed width: a `<select>` is as
wide as its widest option, and `C — Something missing that does not let me
enjoy` stretched the control most of the way across the page.

### Other films

Every film in a director's Wikidata filmography that isn't in your list gets its
own page at `/other/<slug>` — 1,246 of them — so a filmography is browsable
rather than a flat list of titles. Each page carries the year, its directors
(linked), a Wikidata link, and the rest of that director's work either side of
the line.

**These are not in the list.** They live in `other-films.json`, never in
`films`, and carry no tier, so nothing here reaches the `?` bucket or the Films
tab. The Add button on the page is the only way in, and it stays a deliberate
click; the published copy hides it, since writing needs the Python helpers.

They're keyed by Wikidata id, so a film credited to two of your directors is one
page rather than two — 1,283 filmography entries collapse to 1,246 pages.

`other-films.json` is a separate file rather than a key in `data.json` on
purpose: it is 41KB gzipped and only the `/other/` pages read it. Folding it in
would have put that on every page fetch, a 19% increase on the payload the home
page already pulls.

### What to watch next

`/suggestions` ranks films you haven't seen against your own ratings — one
queue, holding both films that aren't in the sheet at all and the unrated films
already sitting in it. Unrated is the watch-later shelf, so those belong in the
ranking rather than parked under it; both scores come out of the same pass in
`extract.py`, so they compare directly. A card that is already on the list says
so, links to its page, and offers a rating rather than an add — rating it is
also what takes it off the queue.

The queue filters four ways at once: the reason a film is being suggested (the
buttons), and a director, a genre and a streaming service (the three dropdowns).
The dropdowns are built from the queue itself, most-used first with counts, so
they never offer an option that matches nothing, and the count reads
`N of M · K already on your list` whenever a filter is on. They all combine —
*Drama*, by *Wong Kar-wai*, on *Netflix*, suggested because of a director you
like.

Each card carries the services that list the film, as the same brand-marked,
logo-first chips the film list uses: they leave the site, so they shouldn't read
as another filter. The chips answer the question the page is actually for —
*what can I start tonight* — which a ranking alone can't. Four fit, and the rest
count as `+N`. Read them for what Wikidata says: the title has a page on that
service, not that it's streaming where you are today.

Nothing is fetched when the page loads. The candidates are what the other
scripts already wrote:

* the rest of the filmography of every director in the list (`directors.json`)
* the entries you're missing from series you've started (`franchises.json`)
* each year's biggest earners (`box-office.json`)

and the scoring runs inside `extract.py`, so a rating changes the suggestions
the moment it's saved.

Every signal is an *affinity*: the mean tier weight of the films behind it (S is
+3 down to F at -3), damped by `n / (n + 1)` so one film is a hint and five are
a pattern. A candidate scores the sum of the affinities that apply — director
(×2.2), series (×1.6), genres (×1.0, averaged so an eight-genre film isn't eight
times the match), country (×0.8) — and box-office size only ever breaks ties
between films that already fit. Anything without a positive reason is left out
rather than padded out, and no more than two films come from any one series or
director, or one Pokémon run fills the page.

Country matters more than its weight suggests. Without it the box-office pool
answers "you rate Comedy well" with *Mr. Popper's Penguins*; with it, the same
slot goes to *Twilight of the Warriors: Walled In*. Wikidata's full country
names and the sheet's shorthand (`HK`, `Japanese`) fold into the same handful of
regions the Films tab filters by.

Twelve places in the list are reserved for films that got in on nothing but
genre, country and box office — a director already in your list will always
outscore a stranger, and without the reservation the page would only ever offer
you more of what you have already seen.

Co-directors count once: *Infernal Affairs II* is a Lau film and a Mak film, but
you only liked *Infernal Affairs* once.

Genres for a film you haven't seen come from the Wikidata cache the other
scripts fill, which doesn't cover the box-office lists. To widen the pool:

```sh
python3 scripts/recommend.py --refresh   # look up what's missing, then re-extract
python3 scripts/recommend.py             # print the current ranking
```

Both are cached, so it's a one-off per new candidate.

Posters for suggested films come from the same place the list's do:

```sh
python3 scripts/posters.py --suggestions
```

Candidates arrive with a Wikidata QID already attached, so there's no matching
to do — straight to the English Wikipedia article and its lead image. They land
in `public/posters/` with their own index, `suggestion-posters.json`, kept apart
from `posters.json` so removing a film can't delete artwork for one you never
had. Worth rerunning after a batch of ratings, since the ranking will have
moved; anything already downloaded is skipped. Films without one render the same
dashed placeholder the film list uses.

Adding a suggestion claims the poster that's already on disk instead of
re-resolving and re-downloading the identical image.

Services come the same way, off the same QID:

```sh
python3 scripts/streaming.py --suggestions --apply
```

`streaming.json` only covers films in the sheet, so suggestions get their own
index, `suggestion-streaming.json`, on the same reasoning as the posters — one
file answers "which of my films is where", and removing a film never has to
think about one that was never yours. A suggestion that has since been added is
skipped, since `streaming.json` now carries it. Unrated films already in the
sheet need none of this: `extract.py` has attached their services already.

**Add to list** on a suggestion drops it into the sheet unrated, poster and all,
without retyping it. A director's page carries the same one-click add against
every film of theirs you haven't seen.

### Franchises

```sh
python3 scripts/franchises.py
```

`autofill.py` records which series each watched film belongs to; this walks the
other way, asking Wikidata for *every* film in those series so each franchise
card can list the entries you haven't logged. Series items also collect video
games, novels and soundtracks, so results are filtered to films. Output goes to
`franchises.json`.

Series membership reads both `P179` ("part of the series") and `P8345` ("media
franchise"); films often carry only one of the two. Wikidata frequently has
separate items sharing an English label, so `extract.py` dedupes franchise names
case-insensitively and drops studio catalogues and critics' lists (`list of Pixar
films`, `Studio Ghibli Feature Films`, `BBC's 100 Greatest Films…`), which aren't
franchises.

It uses the Wikidata Action API, which rate-limits hard; the script throttles,
honours `Retry-After`, and caches every lookup in `scripts/.wikidata-cache.json`,
so a rerun resumes cheaply. A full cold run takes roughly an hour.

Two columns are added to the Films sheet on first run: **Director** and
**Franchise**. The pre-existing 5th column is labelled **Notes**, since it holds a
mix of directors and reminders like "Still need to finish".
