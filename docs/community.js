// Accounts: signing in with Google, everyone's profile, and everyone's ratings
// and notes on a film. Backed by Supabase (supabase/schema.sql), at the address
// in community-config.js. With that blank, nothing here runs and the site is
// the read-only list it always was.
//
// Dan's own ratings and notes are not written here. They live in the sheet and
// scripts/community_sync.py copies them to his profile, so a friend's account
// can add their own notes but never touch his.
//
// Loaded on every page after site.js; kept in a closure because the pages
// share one global scope. The pages reach it through window.community.
(function () {
  const CONFIG = window.SCREENED_SUPABASE ?? {};
  const BASE = window.SITE_BASE ?? "";
  const enabled = Boolean(CONFIG.url && CONFIG.anonKey);

  // The local site can change Dan's list, so with accounts on it's locked like
  // the published one unless Dan is signed in. The page scripts decide whether
  // to show editors as they load, before Supabase can say who's signed in, so
  // this guesses from what Supabase keeps in localStorage — the session's user
  // against the owner id saved last time — and reloads if the guess was wrong.
  const LOCAL = document.documentElement.dataset.site !== "public";
  const OWNER_KEY = "screened-owner-id";
  const SESSION_KEY = enabled ? `sb-${new URL(CONFIG.url).hostname.split(".")[0]}-auth-token` : "";
  const stored = (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const unlocked = (() => {
    if (!LOCAL || !enabled) return LOCAL;
    try {
      const owner = stored(OWNER_KEY);
      return Boolean(owner) && JSON.parse(stored(SESSION_KEY))?.user?.id === owner;
    } catch {
      return false;
    }
  })();
  if (LOCAL && !unlocked) {
    document.documentElement.dataset.site = "public";
    const script = document.createElement("script");
    script.src = `${BASE}/static.js${window.SITE_VERSION ?? ""}`;
    document.head.append(script);
  }

  // A signed-in friend who comes to the home page from outside the site lands
  // on their own list instead of Dan's. Following "Films" or the wordmark from
  // inside the site still shows Dan's, so his list is always one click away.
  // Their handle is kept beside the session so this can happen before the
  // page draws Dan's list, rather than after Supabase answers.
  const HOME_KEY = "screened-home";
  const onHome = () =>
    location.pathname.replace(/\/+$/, "") === BASE && !location.hash && !location.search;
  const fromOutside = (() => {
    try {
      return !document.referrer || new URL(document.referrer).origin !== location.origin;
    } catch {
      return true;
    }
  })();
  const goHome = (handle) => {
    if (handle && onHome() && fromOutside) location.replace(`${BASE}/${handle}`);
  };
  if (enabled) {
    try {
      const home = JSON.parse(stored(HOME_KEY));
      const user = JSON.parse(stored(SESSION_KEY))?.user;
      if (home && user && !user.is_anonymous && home.id === user.id) goHome(home.handle);
    } catch {}
  }

  // Once the real answer is in: remember whose list is home for whoever is
  // signed in, and go there if this visit should have.
  function checkHome() {
    const profile = state.profile;
    const own = profile && !profile.is_owner && !state.session?.user?.is_anonymous;
    try {
      if (own) localStorage.setItem(HOME_KEY, JSON.stringify({ id: profile.id, handle: profile.handle }));
      else localStorage.removeItem(HOME_KEY);
    } catch {}
    if (own) goHome(profile.handle);
  }

  // Once the real answer is in: remember Dan's id, and reload if the page was
  // built for the wrong person — on the first sign-in, or after signing out.
  function checkLock() {
    if (!LOCAL || !enabled) return;
    const owner = state.profile?.is_owner ? state.profile.id : null;
    try {
      if (owner) localStorage.setItem(OWNER_KEY, owner);
    } catch {}
    if (Boolean(owner) === unlocked) {
      try {
        sessionStorage.removeItem("screened-relocked");
      } catch {}
      return;
    }
    // Once per page: if the guess somehow keeps coming out wrong, stay locked
    // rather than reload forever.
    try {
      if (sessionStorage.getItem("screened-relocked") === location.href) return;
      sessionStorage.setItem("screened-relocked", location.href);
    } catch {
      return;
    }
    location.reload();
  }

  // The site's scale, minus "?" — a friend's rating is a rating or nothing.
  const TIERS = ["S", "A", "B", "C", "D", "E", "F"];
  const MEANING = {
    S: "Evangelize",
    A: "Great film",
    B: "Good",
    C: "Something missing that does not let me enjoy",
    D: "Would advise against watching without disclaimer",
    E: "Could not finish",
    F: "Waste of time",
  };

  // Handles are profile URLs (/sam), so none may shadow a page. Mirrors the
  // handle_reserved check in schema.sql, which is what actually enforces it.
  const RESERVED = new Set(
    (
      "dan admin api film films other show shows character characters director " +
      "directors year years shortlist franchises suggestions people posters thumbs " +
      "logos portraits fonts login logout settings me u screened index static profile " +
      "privacy terms"
    ).split(" ")
  );

  // Same as numbers_io.slug and the pages' slugify, so a film's slug is the
  // same whichever catalog it came from.
  const slugify = (name) =>
    String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "film";

  function text(tag, cls, value) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value != null) node.textContent = value;
    return node;
  }

  function toast(message, kind = "info") {
    const node = document.getElementById("toast");
    if (!node) return;
    node.textContent = message;
    node.dataset.kind = kind;
    node.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => (node.hidden = true), kind === "error" ? 6000 : 2200);
  }

  const profileUrl = (p) => (p.is_owner ? `${BASE}/` : `${BASE}/${p.handle}`);

  function avatar(p, size = "sm") {
    if (p?.avatar_url) {
      const img = document.createElement("img");
      img.className = `avatar is-${size}`;
      img.src = p.avatar_url;
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.loading = "lazy";
      // A Google picture that has gone away shouldn't leave a broken image.
      img.addEventListener("error", () => img.replaceWith(initial(p, size)), { once: true });
      return img;
    }
    return initial(p, size);
  }

  function initial(p, size) {
    const node = text("span", `avatar is-${size} is-initial`, (p?.name ?? "?").trim().charAt(0));
    node.setAttribute("aria-hidden", "true");
    return node;
  }

  // --- the client and who's signed in --------------------------------------
  const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
  let clientPromise = null;
  function client() {
    clientPromise ??= import(SUPABASE_JS).then(({ createClient }) =>
      createClient(CONFIG.url, CONFIG.anonKey, {
        auth: { flowType: "pkce", detectSessionInUrl: true, persistSession: true },
      })
    );
    return clientPromise;
  }

  const state = { session: null, profile: null };
  const listeners = new Set();
  const emit = () => listeners.forEach((fn) => fn(state));

  // A visitor without an account who has liked or posted something has an
  // anonymous session: an id the database can hold them to, and no profile.
  const uid = () => state.session?.user?.id ?? null;
  const named = () => Boolean(state.session && !state.session.user?.is_anonymous);

  // The first like, note or reply from someone not signed in starts their
  // anonymous session. It's kept in the browser like any other, so they can
  // take back their likes and remove their own notes later.
  let anonymous = null;
  async function ensureSession() {
    if (state.session) return state.session;
    anonymous ??= client()
      .then((sb) => sb.auth.signInAnonymously())
      .then(({ data, error }) => {
        if (error) throw error;
        state.session = data.session;
        return data.session;
      })
      .finally(() => (anonymous = null));
    return anonymous;
  }

  async function loadProfile(sb, user) {
    const { data, error } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (error) throw error;
    return data;
  }

  async function start() {
    const sb = await client();
    const { data } = await sb.auth.getSession();
    state.session = data.session;
    state.profile = state.session ? await loadProfile(sb, state.session.user) : null;

    // The sign-in round trip comes back with ?code=… on the URL; once the
    // session is made, take it off so a reload or a shared link stays clean.
    const url = new URL(location.href);
    if (url.searchParams.has("code")) {
      url.searchParams.delete("code");
      history.replaceState(history.state, "", url);
    }

    sb.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "TOKEN_REFRESHED") {
        state.session = session;
        return;
      }
      // Deferred: Supabase holds a lock for the length of this callback, and a
      // query made inside it waits on that same lock.
      setTimeout(async () => {
        state.session = session;
        state.profile = session ? await loadProfile(sb, session.user).catch(() => null) : null;
        checkLock();
        checkHome();
        emit();
      });
    });
    return state;
  }

  const ready = enabled
    ? start()
        .then((st) => (checkLock(), checkHome(), st))
        .catch((err) => {
          console.warn("accounts unavailable:", err);
          return null;
        })
    : Promise.resolve(null);

  async function signIn() {
    const sb = await client();
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: location.href.split("#")[0] },
    });
    if (error) toast(`Couldn't sign in: ${error.message}`, "error");
  }

  async function signOut() {
    const sb = await client();
    await sb.auth.signOut();
  }

  // --- the masthead control -------------------------------------------------
  function mountAccount() {
    const wrap = document.querySelector(".masthead > .wrap");
    if (!wrap) return;
    const box = text("div", "account");
    wrap.append(box);

    const paint = () => {
      box.replaceChildren();
      if (!named()) {
        const button = text("button", "account-button", "Sign in");
        button.type = "button";
        button.addEventListener("click", signIn);
        box.append(button);
        return;
      }
      if (!state.profile) {
        const button = text("button", "account-button", "Finish signing up");
        button.type = "button";
        button.addEventListener("click", setUpProfile);
        box.append(button);
        return;
      }
      const me = text("a", "account-me");
      me.href = profileUrl(state.profile);
      me.title = "Your profile";
      me.append(avatar(state.profile), text("span", "account-name", state.profile.name));
      const out = text("button", "account-out", "Sign out");
      out.type = "button";
      out.addEventListener("click", signOut);
      box.append(me, out);
    };

    ready.then((s) => {
      if (!s) return box.remove();
      paint();
      // Just back from Google with no profile yet: ask for a name straight away.
      if (state.session && !state.profile) setUpProfile();
    });
    listeners.add(paint);
  }

  // --- first sign-in: pick a name and a handle -------------------------------
  function setUpProfile() {
    if (document.querySelector("dialog.setup")) return;
    const meta = state.session?.user?.user_metadata ?? {};
    const suggested = meta.full_name || meta.name || "";

    const dialog = text("dialog", "setup");
    const form = text("form", "setup-form");
    form.method = "dialog";
    form.append(
      text("h2", null, "Make your profile"),
      text(
        "p",
        "hint",
        "Your ratings and notes show on your profile and on each film's page, under your name."
      )
    );

    const name = document.createElement("input");
    name.required = true;
    name.maxLength = 40;
    name.value = suggested;
    const handle = document.createElement("input");
    handle.required = true;
    handle.maxLength = 24;
    handle.pattern = "[a-z0-9][a-z0-9\\-]{1,23}";
    handle.value = slugify(suggested.split(" ")[0] || "").slice(0, 24);
    handle.autocapitalize = "none";
    handle.spellcheck = false;
    const where = text("p", "hint setup-url");
    const showUrl = () => (where.textContent = `${location.host}${BASE}/${handle.value || "…"}`);
    handle.addEventListener("input", () => {
      handle.value = handle.value.toLowerCase().replace(/[^a-z0-9-]/g, "");
      showUrl();
    });
    showUrl();

    const field = (label, input) => {
      const wrap = text("label", "setup-field");
      wrap.append(text("span", null, label), input);
      return wrap;
    };
    const error = text("p", "setup-error");
    const save = text("button", "primary", "Save");
    save.type = "submit";
    const later = text("button", "ghost", "Not now");
    later.type = "button";
    later.addEventListener("click", () => dialog.close());
    const actions = text("div", "setup-actions");
    actions.append(save, later);
    form.append(field("Name", name), field("Profile address", handle), where, error, actions);
    dialog.append(form);
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.textContent = "";
      const h = handle.value.trim();
      if (RESERVED.has(h)) {
        error.textContent = `"${h}" is taken by a page on the site; pick another.`;
        return;
      }
      save.disabled = true;
      try {
        const sb = await client();
        const row = {
          id: state.session.user.id,
          handle: h,
          name: name.value.trim(),
          avatar_url: meta.avatar_url || meta.picture || null,
        };
        const { data, error: err } = await sb.from("profiles").insert(row).select().single();
        if (err) {
          error.textContent =
            err.code === "23505"
              ? `"${h}" is already someone's address; pick another.`
              : err.code === "23514"
                ? "Use 2–24 lowercase letters, numbers or dashes."
                : err.message;
          return;
        }
        state.profile = data;
        checkHome();
        emit();
        dialog.close();
        toast(`Welcome, ${data.name}`);
      } finally {
        save.disabled = false;
      }
    });
  }

  // --- everyone's ratings on a film ------------------------------------------
  // `film` is { slug, title }. The page hands over an empty section and this
  // fills it once the reviews arrive; skipOwner leaves out Dan's row on a page
  // that already shows his rating and notes up top, and ownerThread is where
  // that page wants the likes and replies on his notes instead.
  async function mountReviews(
    section,
    film,
    { heading = "Ratings", skipOwner = false, ownerThread = null } = {}
  ) {
    const s = await ready;
    if (!s) return section.remove();
    section.classList.add("community");

    const paint = async () => {
      let found;
      try {
        found = await reviewsOf(film.slug);
      } catch (err) {
        section.replaceChildren(text("p", "hint", `Couldn't load notes (${err.message}).`));
        return;
      }
      const { rows } = found;
      const mine = rows.find((r) => r.user_id === uid()) ?? null;
      const owner = rows.find((r) => r.profile?.is_owner);
      const others = rows.filter((r) => r !== mine && !(skipOwner && r === owner));

      if (ownerThread) {
        ownerThread.replaceChildren();
        if (owner) ownerThread.append(...engagement(film, owner, found, paint));
      }

      const head = text("h2", "section-head", heading);
      if (others.length) head.append(text("span", "section-count", String(others.length)));
      section.replaceChildren(head, yourReview(film, mine, found, paint));

      if (!others.length) {
        section.append(text("p", "hint", "No one else has written about this yet."));
        return;
      }
      const list = text("ul", "reviews");
      for (const row of others) list.append(reviewItem(film, row, found, paint));
      section.append(list);
    };

    listeners.add(paint);
    await paint();
  }

  // A film's reviews with everything hung off them: who wrote each (no
  // profile means anonymous), its likes, and its replies and their authors.
  async function reviewsOf(slug) {
    const sb = await client();
    const { data: rows, error } = await sb
      .from("reviews")
      .select("id, user_id, tier, note, updated_at")
      .eq("film_slug", slug)
      .order("updated_at", { ascending: false });
    if (error) throw error;
    const ids = rows.map((r) => r.id);
    const [likes, replies] = ids.length
      ? await Promise.all([
          sb.from("note_likes").select("review_id, user_id").in("review_id", ids),
          sb
            .from("replies")
            .select("id, review_id, user_id, body, created_at")
            .in("review_id", ids)
            .order("created_at", { ascending: true }),
        ])
      : [{ data: [] }, { data: [] }];
    if (likes.error) throw likes.error;
    if (replies.error) throw replies.error;

    const people = [...new Set([...rows, ...replies.data].map((r) => r.user_id))];
    const profiles = {};
    if (people.length) {
      const { data, error: err } = await sb
        .from("profiles")
        .select("id, handle, name, avatar_url, is_owner")
        .in("id", people);
      if (err) throw err;
      for (const p of data) profiles[p.id] = p;
    }
    for (const r of rows) r.profile = profiles[r.user_id] ?? null;
    for (const r of replies.data) r.profile = profiles[r.user_id] ?? null;
    return { rows, likes: likes.data, replies: replies.data };
  }

  function tierBadge(tier) {
    const badge = text("span", "badge", tier);
    badge.dataset.tier = tier;
    badge.title = MEANING[tier] ?? tier;
    return badge;
  }

  function when(iso) {
    const date = new Date(iso);
    return date.toLocaleDateString(undefined, {
      year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
      month: "short",
      day: "numeric",
    });
  }

  // Name and picture, linking to the profile; plain "Anonymous" without one.
  const ANONYMOUS = { name: "Anonymous" };
  function author(p, cls = "review-who") {
    const who = text(p ? "a" : "span", `${cls}${p ? "" : " is-anonymous"}`);
    if (p) who.href = profileUrl(p);
    who.append(avatar(p ?? ANONYMOUS), text("span", "review-name", (p ?? ANONYMOUS).name));
    return who;
  }

  function removeButton(label, confirmText, run, refresh) {
    const remove = text("button", "review-remove", label);
    remove.type = "button";
    remove.addEventListener("click", async () => {
      if (!confirm(confirmText)) return;
      const sb = await client();
      const { error } = await run(sb);
      if (error) return toast(`Couldn't remove it: ${error.message}`, "error");
      toast("Removed");
      refresh();
    });
    return remove;
  }

  function reviewItem(film, row, found, refresh) {
    const p = row.profile;
    const li = text("li", "review");
    const top = text("div", "review-top");
    top.append(author(p));
    if (row.tier) top.append(tierBadge(row.tier), text("span", "review-meaning", MEANING[row.tier] ?? ""));
    top.append(text("time", "review-when", when(row.updated_at)));

    // The owner can take down anything posted on the site.
    if (state.profile?.is_owner) {
      const whose = p ? `${p.name}'s` : "this anonymous";
      top.append(
        removeButton(
          "Remove",
          `Remove ${whose} ${row.tier ? "rating" : "note"} on ${film.title}?`,
          (sb) => sb.from("reviews").delete().eq("id", row.id),
          refresh
        )
      );
    }
    li.append(top);
    if (row.note) li.append(noteBody(row.note));
    li.append(...engagement(film, row, found, refresh));
    return li;
  }

  // Under a note: its likes and a way to reply, then the replies.
  function engagement(film, row, found, refresh) {
    const likes = found.likes.filter((l) => l.review_id === row.id);
    const replies = found.replies.filter((r) => r.review_id === row.id);
    const bar = text("div", "note-actions");

    const liked = likes.some((l) => l.user_id === uid());
    bar.append(
      likeButton({
        liked,
        count: likes.length,
        label: `${row.profile?.name ?? "this anonymous"} note`,
        toggle: async (sb, on) =>
          on
            ? sb.from("note_likes").insert({ review_id: row.id })
            : sb.from("note_likes").delete().eq("review_id", row.id).eq("user_id", uid()),
        done: refresh,
      })
    );

    const thread = text("div", "replies");
    for (const reply of replies) thread.append(replyItem(film, reply, refresh));

    const replyButton = text("button", "note-action", "Reply");
    replyButton.type = "button";
    replyButton.addEventListener("click", () => {
      replyButton.hidden = true;
      const form = replyForm(row, refresh, () => (replyButton.hidden = false));
      thread.append(form);
      form.querySelector("textarea").focus();
    });
    bar.append(replyButton);
    return [bar, thread];
  }

  function replyItem(film, reply, refresh) {
    const item = text("div", "reply");
    const top = text("div", "review-top");
    top.append(author(reply.profile), text("time", "review-when", when(reply.created_at)));
    if (reply.user_id === uid() || state.profile?.is_owner) {
      top.append(
        removeButton(
          "Remove",
          reply.user_id === uid() ? "Remove your reply?" : "Remove this reply?",
          (sb) => sb.from("replies").delete().eq("id", reply.id),
          refresh
        )
      );
    }
    item.append(top, noteBody(reply.body));
    return item;
  }

  function replyForm(row, refresh, cancelled) {
    const form = text("div", "reply-form");
    const area = document.createElement("textarea");
    area.rows = 2;
    area.maxLength = 2000;
    area.placeholder = named() ? "Your reply" : "Your reply — posted as Anonymous";
    const post = text("button", "primary", "Reply");
    post.type = "button";
    const cancel = text("button", "ghost", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", () => {
      form.remove();
      cancelled();
    });
    post.addEventListener("click", async () => {
      const body = area.value.trim();
      if (!body) return area.focus();
      post.disabled = true;
      try {
        await ensureSession();
        const sb = await client();
        const { error } = await sb.from("replies").insert({ review_id: row.id, body });
        if (error) throw error;
        toast("Reply posted");
        refresh();
      } catch (err) {
        toast(`Couldn't post it: ${err.message}`, "error");
        post.disabled = false;
      }
    });
    const actions = text("div", "critique-actions");
    actions.append(post, cancel);
    form.append(area, actions);
    return form;
  }

  // A heart and a count. Liking signs a visitor in anonymously if need be.
  function likeButton({ liked, count, label, toggle, done, cls = "note-action like" }) {
    const button = text("button", `${cls}${liked ? " is-on" : ""}`);
    button.type = "button";
    button.setAttribute("aria-pressed", String(liked));
    button.title = liked ? "Unlike" : "Like";
    button.setAttribute("aria-label", `${liked ? "Unlike" : "Like"} ${label}`);
    button.append(text("span", "like-heart", liked ? "♥" : "♡"));
    button.append(text("span", "like-count", count ? String(count) : "Like"));
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await ensureSession();
        const sb = await client();
        const { error } = await toggle(sb, !liked);
        // 23505: already liked, from another tab. Either way it's liked.
        if (error && error.code !== "23505") throw error;
        done();
      } catch (err) {
        toast(`Couldn't do that: ${err.message}`, "error");
        button.disabled = false;
      }
    });
    return button;
  }

  // The film's own like, for the top of its page.
  async function mountFilmLike(box, film) {
    const s = await ready;
    if (!s) return box.remove();
    const paint = async () => {
      const sb = await client();
      const { data, error } = await sb.from("film_likes").select("user_id").eq("film_slug", film.slug);
      if (error) return box.replaceChildren();
      const liked = data.some((l) => l.user_id === uid());
      box.replaceChildren(
        likeButton({
          liked,
          count: data.length,
          label: film.title,
          cls: "film-like",
          toggle: async (client, on) =>
            on
              ? client.from("film_likes").insert({ film_slug: film.slug })
              : client.from("film_likes").delete().eq("film_slug", film.slug).eq("user_id", uid()),
          done: paint,
        })
      );
    };
    listeners.add(paint);
    await paint();
  }

  // Notes are plain text; paragraphs are blank-line separated.
  function noteBody(note) {
    const body = text("div", "review-note");
    for (const para of note.split(/\n{2,}/)) {
      if (para.trim()) body.append(text("p", null, para.trim()));
    }
    return body;
  }

  // Your own note: a rating and note with an account, a note on its own
  // without one, posted as Anonymous.
  function yourReview(film, mine, found, refresh) {
    const box = text("div", "your-review");
    if (named() && !state.profile) {
      const button = text("button", "account-button", "Finish signing up");
      button.type = "button";
      button.addEventListener("click", setUpProfile);
      box.append(button, text("span", "hint", " to add your own rating and notes."));
      return box;
    }

    // Dan's rating and notes are the sheet's, copied in by community_sync.py;
    // a second copy typed here would be overwritten on the next publish.
    if (state.profile?.is_owner) {
      box.append(text("span", "hint", "Your own rating and notes come from the sheet."));
      return box;
    }

    const rated = Boolean(state.profile);
    box.classList.add("critique");
    const row = text("div", "your-review-head");
    row.append(avatar(state.profile ?? ANONYMOUS));
    let select = null;
    if (rated) {
      row.append(text("span", "review-name", "Your rating"));
      select = document.createElement("select");
      select.className = "badge is-yours";
      select.setAttribute("aria-label", `Your rating for ${film.title}`);
      select.append(new Option("–", "", !mine?.tier, !mine?.tier));
      for (const t of TIERS) select.append(new Option(t, t, false, mine?.tier === t));
      select.dataset.tier = mine?.tier ?? "";
      const meaning = text("span", "review-meaning", MEANING[mine?.tier] ?? "Pick a tier");
      select.addEventListener("change", () => {
        select.dataset.tier = select.value;
        meaning.textContent = MEANING[select.value] ?? "Pick a tier";
      });
      row.append(select, meaning);
    } else {
      row.append(text("span", "review-name", mine ? "Your note, as Anonymous" : "Leave a note"));
      const rate = text("button", "link-button", "Sign in to rate it too");
      rate.type = "button";
      rate.addEventListener("click", signIn);
      row.append(rate);
    }

    const area = document.createElement("textarea");
    area.rows = 3;
    area.maxLength = 5000;
    area.placeholder = rated
      ? `Your notes on ${film.title} (optional, no spoilers).`
      : `Your notes on ${film.title}, posted as Anonymous (no spoilers).`;
    area.value = mine?.note ?? "";

    const actions = text("div", "critique-actions");
    const save = text("button", "primary", mine ? "Save" : rated ? "Add rating" : "Post note");
    save.type = "button";
    actions.append(save);
    if (mine) {
      const remove = text("button", "ghost", "Remove");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        if (!confirm(`Remove your ${mine.tier ? "rating" : "note"} on ${film.title}?`)) return;
        const sb = await client();
        const { error } = await sb.from("reviews").delete().eq("id", mine.id);
        if (error) return toast(`Couldn't remove it: ${error.message}`, "error");
        toast("Removed");
        refresh();
      });
      actions.append(remove);
    }

    save.addEventListener("click", async () => {
      if (rated && !select.value) {
        toast("Pick a tier first", "error");
        select.focus();
        return;
      }
      if (!rated && !area.value.trim()) return area.focus();
      save.disabled = true;
      try {
        await ensureSession();
        await saveReview(film, { tier: select?.value || null, note: area.value }, Boolean(mine));
        toast(rated ? `${film.title} → ${select.value}` : "Note posted");
        refresh();
      } catch (err) {
        toast(`Couldn't save: ${err.message}`, "error");
      } finally {
        save.disabled = false;
      }
    });

    box.append(row, area, actions);
    if (mine) box.append(...engagement(film, mine, found, refresh));
    return box;
  }

  // Insert or update. Not an upsert: the schema lets a person update only the
  // tier and note of a row, and an upsert would also rewrite the key.
  async function saveReview(film, { tier, note }, exists) {
    const sb = await client();
    const body = { tier, note: note.trim() || null };
    const { error } = exists
      ? await sb.from("reviews").update(body).eq("user_id", uid()).eq("film_slug", film.slug)
      : await sb.from("reviews").insert({ film_slug: film.slug, ...body });
    if (error) throw error;
  }

  // --- looking a film up on Wikidata -----------------------------------------
  // For a film nobody has in the catalog yet. Same film types autofill.py
  // accepts, so a search for "Heat" offers the Michael Mann film and not the
  // physics.
  const FILM_TYPES = new Set([
    "Q1054574", "Q11424", "Q130232", "Q1361932", "Q157443", "Q17517379", "Q188473",
    "Q200092", "Q202866", "Q20650540", "Q226730", "Q24862", "Q29168811", "Q319221",
    "Q471839", "Q506240", "Q52207310", "Q842256", "Q93204", "Q959790",
  ]);

  async function wikidata(params) {
    const url = new URL("https://www.wikidata.org/w/api.php");
    for (const [k, v] of Object.entries({ ...params, format: "json", origin: "*" })) {
      url.searchParams.set(k, v);
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Wikidata answered ${res.status}`);
    return res.json();
  }

  const claimIds = (claims, prop) =>
    (claims?.[prop] ?? []).map((c) => c.mainsnak?.datavalue?.value?.id).filter(Boolean);

  function firstYear(claims) {
    const years = (claims?.P577 ?? [])
      .map((c) => c.mainsnak?.datavalue?.value?.time)
      .map((t) => (t ? Number(t.slice(1, 5)) : null))
      .filter(Boolean);
    return years.length ? Math.min(...years) : null;
  }

  async function lookUpFilms(query) {
    const found = await wikidata({
      action: "wbsearchentities",
      search: query,
      language: "en",
      uselang: "en",
      type: "item",
      limit: "20",
    });
    const ids = (found.search ?? []).map((hit) => hit.id);
    if (!ids.length) return [];
    const ents = (
      await wikidata({ action: "wbgetentities", ids: ids.join("|"), props: "claims|labels", languages: "en" })
    ).entities;
    const films = ids
      .map((id) => ents[id])
      .filter((e) => e && claimIds(e.claims, "P31").some((t) => FILM_TYPES.has(t)))
      .slice(0, 8);

    const directorIds = [...new Set(films.flatMap((e) => claimIds(e.claims, "P57")))].slice(0, 50);
    const names = {};
    if (directorIds.length) {
      const people = (
        await wikidata({ action: "wbgetentities", ids: directorIds.join("|"), props: "labels", languages: "en" })
      ).entities;
      for (const [id, e] of Object.entries(people)) names[id] = e.labels?.en?.value;
    }

    return films
      .map((e) => {
        const title = e.labels?.en?.value;
        const year = firstYear(e.claims);
        const directors = claimIds(e.claims, "P57")
          .map((id) => names[id])
          .filter(Boolean)
          .map((name) => ({ name, slug: slugify(name) }));
        return title ? { qid: e.id, title, year, directors, slug: slugify(`${title} ${year ?? ""}`) } : null;
      })
      .filter(Boolean);
  }

  // Put a looked-up film in the shared catalog, if no one has yet.
  async function addToCatalog(film) {
    const sb = await client();
    const { error } = await sb.from("films").insert({
      slug: film.slug,
      title: film.title,
      year: film.year,
      qid: film.qid,
      directors: film.directors,
    });
    // 23505: already there, under that slug or that Wikidata item. Either way
    // the film is in the catalog, which is all that was wanted.
    if (error && error.code !== "23505") throw error;
  }

  async function catalogFilms(slugs) {
    if (!slugs.length) return [];
    const sb = await client();
    const { data, error } = await sb.from("films").select("*").in("slug", slugs);
    if (error) throw error;
    return data;
  }

  async function searchCatalog(query) {
    const sb = await client();
    const { data, error } = await sb.from("films").select("*").ilike("title", `%${query}%`).limit(8);
    if (error) throw error;
    return data;
  }

  async function profileByHandle(handle) {
    const sb = await client();
    const { data, error } = await sb.from("profiles").select("*").eq("handle", handle).maybeSingle();
    if (error) throw error;
    return data;
  }

  async function reviewsBy(userId) {
    const sb = await client();
    const { data, error } = await sb
      .from("reviews")
      .select("film_slug, tier, note, updated_at")
      .eq("user_id", userId);
    if (error) throw error;
    return data;
  }

  async function people() {
    const sb = await client();
    const { data, error } = await sb.from("people").select("*").order("rated", { ascending: false });
    if (error) throw error;
    return data;
  }

  window.community = {
    enabled,
    ready,
    state,
    TIERS,
    MEANING,
    onChange: (fn) => listeners.add(fn),
    signIn,
    setUpProfile,
    avatar,
    profileUrl,
    tierBadge,
    noteBody,
    mountReviews,
    mountFilmLike,
    saveReview,
    lookUpFilms,
    addToCatalog,
    catalogFilms,
    searchCatalog,
    profileByHandle,
    reviewsBy,
    people,
  };

  // Until accounts are set up there are no people to show.
  if (!enabled) {
    for (const tab of document.querySelectorAll('.tab[href$="/people"]')) tab.remove();
  }

  if (enabled) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mountAccount);
    } else {
      mountAccount();
    }
  }
})();
