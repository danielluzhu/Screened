#!/usr/bin/env python3
"""Copy Dan's ratings and notes from the sheet to his profile on the site.

Friends keep their lists in Supabase; Dan keeps his in Favorites.numbers. This
makes his profile match the sheet, so his ratings sit in the same table as
everyone else's (the People page counts them, and anything built on reviews
sees him), while the sheet stays the only place they are written.

    python3 scripts/community_sync.py --claim you@example.com
        once, after signing in to the site with that Google account: makes
        that account the owner's, at the address /dan (which shows the front
        page), and lets it remove anyone's review
    python3 scripts/community_sync.py            # sync from data.json
    python3 scripts/community_sync.py --dry-run  # say what would change

Reads data.json, so run extract.py (or anything that runs it) first. Only
rated films (S to F) and the short notes are copied; the spoiler analysis
stays on the film page. Films taken out of the sheet, or set back to
unrated, are removed from the profile.

Needs the project's service key, which bypasses every rule in schema.sql and
so is never committed. Put it in ~/.config/screened/supabase.env:

    SUPABASE_URL=https://<project>.supabase.co
    SUPABASE_SERVICE_ROLE_KEY=<the service_role key, Settings -> API>
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = Path.home() / ".config" / "screened" / "supabase.env"
TIERS = {"S", "A", "B", "C", "D", "E", "F"}
OWNER_HANDLE = "dan"
OWNER_NAME = "Dan"


def settings():
    env = dict(os.environ)
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                env.setdefault(key.strip(), value.strip().strip('"'))
    url, key = env.get("SUPABASE_URL"), env.get("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        sys.exit(f"Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in {ENV_FILE}")
    return url.rstrip("/"), key


def request(method, path, body=None, prefer=None):
    url, key = settings()
    headers = {"apikey": key, "Authorization": f"Bearer {key}"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    if prefer:
        headers["Prefer"] = prefer
    req = urllib.request.Request(url + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as err:
        sys.exit(f"{method} {path.split('?')[0]} failed: {err.code} {err.read().decode()[:300]}")
    return json.loads(raw) if raw else None


def find_user(email):
    page = 1
    while True:
        users = request("GET", f"/auth/v1/admin/users?page={page}&per_page=200").get("users", [])
        for user in users:
            if (user.get("email") or "").lower() == email.lower():
                return user
        if len(users) < 200:
            return None
        page += 1


def claim(email):
    user = find_user(email)
    if not user:
        sys.exit(f"No account for {email} yet. Sign in to the site with it first, then run this again.")
    meta = user.get("user_metadata") or {}
    # If this account already made a profile under another name, this turns
    # it into the owner's; its ratings stay attached.
    request(
        "POST",
        "/rest/v1/profiles?on_conflict=id",
        {
            "id": user["id"],
            "handle": OWNER_HANDLE,
            "name": OWNER_NAME,
            "avatar_url": meta.get("avatar_url") or meta.get("picture"),
            "is_owner": True,
        },
        prefer="resolution=merge-duplicates",
    )
    print(f"{email} is now the owner's account, at /{OWNER_HANDLE}.")


def owner_id():
    rows = request("GET", "/rest/v1/profiles?is_owner=eq.true&select=id,handle")
    if not rows:
        sys.exit("No owner yet: run with --claim <your Google email> first.")
    return rows[0]["id"]


def wanted_reviews():
    data = json.loads((ROOT / "data.json").read_text())
    out = {}
    for film in data["films"]:
        if film.get("tier") not in TIERS or not film.get("slug"):
            continue
        note = (film.get("critique") or "").strip() or None
        out[film["slug"]] = {"tier": film["tier"], "note": note[:5000] if note else None}
    return out


def sync(dry_run):
    uid = owner_id()
    want = wanted_reviews()
    have = {
        r["film_slug"]: {"tier": r["tier"], "note": r["note"]}
        for r in request("GET", f"/rest/v1/reviews?user_id=eq.{uid}&select=film_slug,tier,note")
    }

    changed = [slug for slug, row in want.items() if have.get(slug) != row]
    gone = sorted(set(have) - set(want))
    print(f"{len(want)} rated in the sheet; {len(changed)} to write, {len(gone)} to remove.")
    for slug in changed[:20]:
        print(f"  {'+' if slug not in have else '~'} {slug} {want[slug]['tier']}")
    for slug in gone[:20]:
        print(f"  - {slug}")
    if dry_run:
        print("dry run; nothing written")
        return

    if changed:
        request(
            "POST",
            "/rest/v1/reviews?on_conflict=user_id,film_slug",
            [{"user_id": uid, "film_slug": slug, **want[slug]} for slug in changed],
            prefer="resolution=merge-duplicates,return=minimal",
        )
    for i in range(0, len(gone), 50):
        chunk = ",".join(gone[i : i + 50])
        request(
            "DELETE",
            f"/rest/v1/reviews?user_id=eq.{uid}&film_slug=in.({urllib.parse.quote(chunk)})",
        )
    print("synced")


def main():
    args = sys.argv[1:]
    if args[:1] == ["--claim"]:
        if len(args) != 2:
            sys.exit("usage: community_sync.py --claim <google email>")
        claim(args[1])
        return 0
    sync(dry_run="--dry-run" in args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
