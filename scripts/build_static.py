#!/usr/bin/env python3
"""Build a static, read-only copy of the site into dist/ for GitHub Pages.

The Bun server does three things Pages cannot: it serves data.json at
/api/data, it hands the same HTML shell to every /film/<slug> style URL, and
it shells out to the Python writers to edit Favorites.numbers. Only the first
two can be reproduced statically:

  * /api/data becomes a plain dist/api/data.json file,
  * every slug that exists in data.json gets a real directory with an
    index.html, so Pages answers 200 instead of 404 and no redirect tricks are
    needed,
  * the write endpoints have nowhere to go, so the pages show Dan's notes as
    text (data-site="public" on each page), and static.js hides or locks the
    rest of his editing UI and blocks writes to the site itself. Friends'
    accounts, ratings and notes go to Supabase instead (community.js),
  * 404.html is the profile page, so /<handle> works without a file per
    person.

Pages serves the site from /<repo>/ rather than /, so every absolute path in
the HTML and JS is rewritten to sit under that base.

Output goes to docs/, which is one of the two roots Pages can publish from
directly, so a push to main is the whole deploy.

    python3 scripts/build_static.py [base-path]     # default /Screened
"""

import json
import os
import re
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import thumbs  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
OUT = ROOT / "docs"

BASE = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("BASE_PATH", "/Screened")).rstrip("/")

# Client-resolved routes: the server hands each one a shell and the page reads
# the slug back out of location.pathname.
ROUTES = ("film", "show", "character", "director", "year", "other")
# Directories under public/ that the pages link to with absolute paths.
ASSETS = ("posters", "thumbs", "logos", "characters", "shows", "portraits")
# Pages that are not per-item routes but still need their own directory, as
# (url segment, source file in public/, title). The three views share the front
# page's markup — app.js picks which one to show from the path.
STANDALONE = (
    ("suggestions", "suggestions.html", "What to watch next — Screened"),
    ("directors", "directors.html", "Directors — Screened"),
    ("years", "years.html", "Years — Screened"),
    ("shortlist", "index.html", "Short list — Screened"),
    ("franchises", "index.html", "Franchises — Screened"),
    ("characters", "index.html", "Characters — Screened"),
    ("shows", "index.html", "Shows — Screened"),
    ("people", "people.html", "People — Screened"),
    ("privacy", "privacy.html", "Privacy — Screened"),
)


def rewrite_js(src: str) -> str:
    # The one read endpoint becomes a file. Do this before the general pass so
    # the extensionless /api/data never reaches it.
    src = src.replace('"/api/data"', f'"{BASE}/api/data.json"')

    # Absolute references — "/posters/x.jpg", `/film/${slug}`, "/api/rating".
    names = "|".join(ROUTES + ASSETS + ("api",))
    src = re.sub(
        rf"""(["'`])/({names})(?=[/"'`])""",
        lambda m: f"{m.group(1)}{BASE}/{m.group(2)}",
        src,
    )

    # Slugs are read back off the URL, so the base has to come off first. Pages
    # serves these as directories, hence the trailing slash strip.
    #
    # The base is escaped for a regex literal rather than assumed to start with
    # a slash: at base "/" it is the empty string, and prefixing a backslash to
    # nothing produced /^\\/film/, which matches a literal backslash and left
    # every detail page unable to find its own slug.
    escaped_base = BASE.replace("/", "\\/")
    src = re.sub(
        r'location\.pathname\.replace\(/\^\\/(' + "|".join(ROUTES) + r')\\/\?/, ""\)',
        lambda m: (
            f'location.pathname.replace(/^{escaped_base}\\/{m.group(1)}\\/?/, "")'
            '.replace(/\\/$/, "")'
        ),
        src,
    )

    # Bare "back to the index" links.
    src = re.sub(r'(\.href\s*=\s*)"/"', rf'\1"{BASE}/"', src)
    return src


def rewrite_html(src: str, title: str | None = None) -> str:
    src = re.sub(r'(\b(?:href|src)=")/', rf"\1{BASE}/", src)
    # Marks the published copy, where the pages show Dan's notes and ratings
    # as text rather than as editors (film.js, character.js, other.js).
    src = src.replace('<html lang="en">', '<html lang="en" data-site="public">', 1)
    if title:
        src = re.sub(r"<title>.*?</title>", f"<title>{esc(title)}</title>", src, count=1, flags=re.S)
    return src.replace("</body>", f'  <script src="{BASE}/static.js"></script>\n  </body>')


def esc(s: str) -> str:
    return (
        str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
    )


def main() -> int:
    # Build any missing thumbnails first, so whatever is copied below is
    # current whichever image script ran last. Cheap when there is nothing to
    # do, and a no-op without Pillow — the pages fall back to the originals.
    print("thumbnails:")
    thumbs.refresh_all()

    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(PUBLIC, OUT)

    # Rewrite everything copied out of public/ in place.
    for path in OUT.rglob("*"):
        if path.suffix == ".js":
            path.write_text(rewrite_js(path.read_text()))
        elif path.suffix == ".html":
            path.write_text(rewrite_html(path.read_text()))

    data = json.loads((ROOT / "data.json").read_text())
    api = OUT / "api"
    api.mkdir()
    shutil.copyfile(ROOT / "data.json", api / "data.json")
    # Fetched only by the /other/ pages; see extract.py.
    other_films = json.loads((ROOT / "other-films.json").read_text())
    shutil.copyfile(ROOT / "other-films.json", api / "other-films.json")

    # One file per film, fetched only by that film's own page. Exploded into
    # separate files rather than copied whole: a film page wants its own
    # summary, not the other two hundred, and these are static files on Pages
    # so there is no cost to having many of them.
    details = json.loads((ROOT / "film-details.json").read_text())
    detail_dir = api / "detail"
    detail_dir.mkdir()
    for slug, detail in details.items():
        (detail_dir / f"{slug}.json").write_text(
            json.dumps(detail, ensure_ascii=False), encoding="utf-8"
        )

    # One real directory per slug, built from the same shell the server serves.
    shells = {r: (PUBLIC / f"{r}.html").read_text() for r in ROUTES}
    counts = {}
    for route, items, key, title_of in (
        ("film", data["films"], "slug", lambda f: f"{f.get('title', '?')} ({f.get('year') or '—'}) — Screened"),
        ("show", data["shows"], "slug", lambda s: f"{s.get('name', '?')} — Screened"),
        ("character", data["characters"], "slug", lambda c: f"{c.get('name', '?')} — Screened"),
        ("director", data["directors"], "slug", lambda d: f"{d.get('name', '?')} — Screened"),
        ("year", data["years"], "year", lambda y: f"{y.get('year')} in film — Screened"),
        # Not in the list, but each has a page so a filmography can be browsed.
        (
            "other",
            other_films,
            "slug",
            lambda f: f"{f.get('title', '?')} ({f.get('year') or '—'}) — not in the list — Screened",
        ),
    ):
        n = 0
        for item in items:
            slug = str(item.get(key) or "").strip()
            if not slug:
                continue
            page = OUT / route / slug
            page.mkdir(parents=True, exist_ok=True)
            (page / "index.html").write_text(rewrite_html(shells[route], title_of(item)))
            n += 1
        counts[route] = n

    # Plain pages, not slug routes: each gets the same real-directory treatment
    # so /directors and /years answer 200 rather than 404.
    for name, source, page_title in STANDALONE:
        out = OUT / name
        # characters/ and shows/ already exist as image directories; the page
        # sits alongside the artwork rather than replacing it.
        out.mkdir(parents=True, exist_ok=True)
        (out / "index.html").write_text(
            rewrite_html((PUBLIC / source).read_text(), page_title)
        )

    (OUT / "static.js").write_text(STATIC_JS.replace("__BASE__", BASE))
    # Pages serves 404.html for any address without a file, which is how
    # profiles (/sam) and films added from Wikidata (/other/<slug>) are
    # reached: profile.js reads the address and shows the right one, or says
    # the page isn't there.
    (OUT / "404.html").write_text(rewrite_html((PUBLIC / "profile.html").read_text(), "Screened"))
    (OUT / ".nojekyll").write_text("")

    total = sum(counts.values()) + len(STANDALONE) + 1
    print(f"built {total} pages into {OUT.relative_to(ROOT)}/ at base {BASE}/")
    print("  " + ", ".join(f"{k}: {v}" for k, v in counts.items()))
    return 0


STATIC_JS = """\
// The published site: no Bun server and no Favorites.numbers, so nothing of
// Dan's can be changed here — friends read his ratings and notes, and keep
// their own through their accounts (community.js), which talk to Supabase.
//
// The pages already show Dan's notes as text on this copy; this takes care of
// the controls they share with the local site: the add and edit forms and the
// short-list pins are hidden, and his tier pickers become plain badges.
(() => {
  // Hidden, not removed. app.js finishes wiring these up after its data fetch
  // resolves — which is after this script runs — and setUpAddForm() throws on a
  // missing node, killing init() before it ever renders the film list.
  const style = document.createElement("style");
  style.textContent =
    ".add-toggle,.add-form,.edit-title,.edit-details,select.badge.is-add,.pin:not(.is-on)" +
    "{display:none!important}" +
    ".pin{pointer-events:none}" +
    "select.badge:disabled{opacity:1;cursor:default}";
  (document.head ?? document.documentElement).append(style);

  // Dan's tier on each card and film page. A friend's own picker (is-yours)
  // is left alone.
  const apply = () => {
    for (const select of document.querySelectorAll("select.badge:not(.is-yours):not(:disabled)")) {
      select.disabled = true;
    }
  };

  // Content renders after fetch, and re-renders on filter changes.
  new MutationObserver(apply).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  document.addEventListener("DOMContentLoaded", apply);
  apply();

  // Nothing should be able to POST to the local server's endpoints, which
  // aren't here. Requests elsewhere — Supabase, for accounts — go through.
  const inner = window.fetch;
  window.fetch = (input, init) => {
    const method = String(
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const target = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (target.origin === location.origin && method !== "GET" && method !== "HEAD") {
      return Promise.resolve(
        new Response(
          JSON.stringify({ ok: false, error: "Dan's list can only be changed on his own copy" }),
          { status: 405, headers: { "content-type": "application/json" } }
        )
      );
    }
    return inner(input, init);
  };
})();
"""

if __name__ == "__main__":
    raise SystemExit(main())
