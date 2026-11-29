// A person's profile, at /<handle>: their ratings laid out the way the front
// page lays out Dan's, by tier. On your own profile there's a box to add films.
//
// Also the page GitHub Pages falls back to (404.html) for any address it has no
// file for, so two kinds of address arrive here: a handle, and /other/<slug>
// for a film someone added from Wikidata, which has no page built for it. The
// second is handed to other.js, which knows to look the film up.
//
// In a closure: other.js may be loaded into this same page, and it declares
// its own el, text and toast.
(function () {
  const el = (id) => document.getElementById(id);
  const BASE = window.SITE_BASE ?? "";

  function text(tag, cls, value) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value != null) node.textContent = value;
    return node;
  }

  function toast(message, kind = "info") {
    const node = el("toast");
    node.textContent = message;
    node.dataset.kind = kind;
    node.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => (node.hidden = true), kind === "error" ? 6000 : 2200);
  }

  function notFound(message) {
    const main = el("main");
    main.replaceChildren(text("p", "empty", message));
    const back = text("a", "back", "← Back to all films");
    back.href = `${BASE}/`;
    main.append(back);
  }

  // Everything a rating could point at: Dan's list, the directors' other films,
  // and films people have added. Keyed by slug.
  async function loadCatalog() {
    const [a, b] = await Promise.all([fetch("/Screened/api/data.json?v=c08f41f72a"), fetch("/Screened/api/other-films.json")]);
    if (!a.ok) throw new Error(`HTTP ${a.status}`);
    const data = await a.json();
    const others = b.ok ? await b.json() : [];
    const bySlug = new Map();
    for (const f of others) {
      bySlug.set(f.slug, {
        slug: f.slug,
        title: f.title,
        year: f.year,
        directors: (f.directors ?? []).map((d) => d.name),
        href: `/Screened/other/${f.slug}`,
      });
    }
    for (const f of data.films) {
      bySlug.set(f.slug, {
        slug: f.slug,
        title: f.title,
        year: f.year,
        nativeTitle: f.nativeTitle,
        country: f.country,
        directors: f.directors ?? [],
        poster: f.poster,
        href: `/Screened/film/${f.slug}`,
      });
    }
    return bySlug;
  }

  const fromDb = (f) => ({
    slug: f.slug,
    title: f.title,
    year: f.year,
    nativeTitle: f.native_title,
    directors: (f.directors ?? []).map((d) => d.name),
    href: `/Screened/other/${f.slug}`,
  });

  // The front page's card, without its editing controls.
  function filmTile(film, review) {
    const card = text("article", "tile");
    const link = text("a", "art-link");
    link.href = film.href;
    link.tabIndex = -1;
    link.setAttribute("aria-hidden", "true");
    if (film.poster) {
      const img = document.createElement("img");
      img.className = "tile-art";
      thumbSrc(img, `/Screened/posters/${film.poster}`);
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      link.append(img);
    } else {
      // No poster for films outside Dan's list: the title stands in for one.
      const blank = text("div", "tile-art is-blank");
      blank.append(text("span", "tile-blank-title", film.title));
      link.append(blank);
    }
    card.append(link, window.community.tierBadge(review.tier));

    const overlay = text("div", "tile-overlay");
    const title = text("div", "title");
    const label = text("a", "title-text", film.title);
    label.href = film.href;
    title.append(label);
    overlay.append(title);
    if (film.nativeTitle) overlay.append(text("div", "native", film.nativeTitle));
    const meta = [film.year, film.country, ...(film.directors ?? [])].filter(Boolean).join(" · ");
    if (meta) overlay.append(text("div", "meta", meta));
    if (review.note) {
      card.title = review.note.length > 200 ? `${review.note.slice(0, 200)}…` : review.note;
    }
    card.append(overlay);
    return card;
  }

  function renderTiers(host, rated) {
    host.replaceChildren();
    if (!rated.length) {
      host.append(text("p", "empty", "Nothing rated yet."));
      return;
    }
    const { TIERS, MEANING } = window.community;
    for (const tier of TIERS) {
      const inTier = rated.filter((r) => r.review.tier === tier);
      if (!inTier.length) continue;
      const section = text("section", "tier-group");
      const head = text("h2", "tier-head");
      head.append(
        window.community.tierBadge(tier),
        text("span", null, `tier ${tier}`),
        text("span", "tier-meaning", `— ${MEANING[tier]}`),
        text("span", "tier-count", `${inTier.length} ${inTier.length === 1 ? "film" : "films"}`)
      );
      const grid = text("div", "grid is-tiles");
      inTier
        .sort((a, b) => a.film.title.localeCompare(b.film.title))
        .forEach((r) => grid.append(filmTile(r.film, r.review)));
      section.append(head, grid);
      host.append(section);
    }
  }

  // --- adding a film: the catalog first, then Wikidata ----------------------
  function addBox(catalog, onAdded) {
    const box = text("section", "add-rating");
    const head = text("h2", "section-head", "Rate a film");
    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = "Search for a film…";
    input.setAttribute("aria-label", "Search for a film to rate");
    input.autocomplete = "off";
    const results = text("ul", "add-results");
    box.append(head, input, results);

    const choose = (film) => {
      // A small inline form under the chosen film: a tier, then Save.
      results.replaceChildren();
      const li = text("li", "add-chosen");
      li.append(text("span", "add-title", label(film)));
      const select = document.createElement("select");
      select.className = "badge is-yours";
      select.setAttribute("aria-label", `Your rating for ${film.title}`);
      select.append(new Option("–", "", true, true));
      for (const t of window.community.TIERS) select.append(new Option(t, t));
      select.addEventListener("change", () => (select.dataset.tier = select.value));
      const save = text("button", "primary", "Add");
      save.type = "button";
      save.addEventListener("click", async () => {
        if (!select.value) return toast("Pick a tier first", "error");
        save.disabled = true;
        try {
          if (film.fromWikidata) await window.community.addToCatalog(film);
          await window.community.saveReview(film, { tier: select.value, note: "" }, false);
          toast(`${film.title} → ${select.value}`);
          input.value = "";
          results.replaceChildren();
          onAdded();
        } catch (err) {
          // 23505 here is the review, not the film: it's already rated.
          toast(
            err.code === "23505" ? `You've already rated ${film.title}` : `Couldn't add it: ${err.message}`,
            "error"
          );
        } finally {
          save.disabled = false;
        }
      });
      li.append(select, save);
      results.append(li);
      select.focus();
    };

    const label = (f) => `${f.title}${f.year ? ` (${f.year})` : ""}`;
    const option = (film, extra) => {
      const li = text("li");
      const button = text("button", "add-option", label(film));
      button.type = "button";
      if (extra) button.append(text("span", "hint", ` ${extra}`));
      button.addEventListener("click", () => choose(film));
      li.append(button);
      return li;
    };

    let timer;
    let seq = 0;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(search, 200);
    });

    async function search() {
      const q = input.value.trim();
      const mine = ++seq;
      results.replaceChildren();
      if (q.length < 2) return;
      const needle = q.toLowerCase();
      const local = [...catalog.values()]
        .filter((f) => f.title.toLowerCase().includes(needle))
        .sort((a, b) => a.title.toLowerCase().indexOf(needle) - b.title.toLowerCase().indexOf(needle))
        .slice(0, 8);
      let added = [];
      try {
        added = (await window.community.searchCatalog(q)).map(fromDb);
      } catch {}
      if (mine !== seq) return;
      const seen = new Set(local.map((f) => f.slug));
      const all = [...local, ...added.filter((f) => !seen.has(f.slug))].slice(0, 10);
      for (const f of all) results.append(option(f, f.directors?.length ? `· ${f.directors[0]}` : ""));

      // Not finding it is the common case for anything outside Dan's world.
      const more = text("li");
      const look = text("button", "add-option is-lookup", `Not here? Look up “${q}” on Wikidata`);
      look.type = "button";
      look.addEventListener("click", () => lookUp(q, more));
      more.append(look);
      results.append(more);
    }

    async function lookUp(q, row) {
      row.replaceChildren(text("span", "hint", "Looking it up…"));
      try {
        const found = await window.community.lookUpFilms(q);
        row.remove();
        if (!found.length) {
          results.append(text("li", "hint", `No films called “${q}” on Wikidata.`));
          return;
        }
        for (const f of found) {
          // Already in a catalog under the same slug: rate that one instead.
          const known = catalog.get(f.slug);
          results.append(
            known
              ? option(known, "· in the catalog")
              : option({ ...f, fromWikidata: true, directors: f.directors }, f.directors[0] ? `· ${f.directors[0].name}` : "")
          );
        }
      } catch (err) {
        row.replaceChildren(text("span", "hint", `Couldn't reach Wikidata (${err.message}).`));
      }
    }

    return box;
  }

  async function showProfile(handle) {
    const c = window.community;
    if (!c?.enabled) return notFound("Profiles aren't switched on for this site yet.");
    await c.ready;

    let person;
    try {
      person = await c.profileByHandle(handle);
    } catch (err) {
      return notFound(`Couldn't load the profile (${err.message}).`);
    }
    if (!person) return notFound(`No one here goes by “${handle}”.`);
    // Dan's profile is the front page.
    if (person.is_owner) return location.replace(`${BASE}/`);

    document.title = `${person.name} — Screened`;
    const catalog = await loadCatalog();

    const main = el("main");
    const header = text("section", "profile-head");
    const who = text("div", "profile-who");
    const name = text("h1", null, person.name);
    const sub = text("p", "hint");
    who.append(name, sub);
    header.append(c.avatar(person, "lg"), who);
    const tiers = text("div", "profile-tiers");
    main.replaceChildren(header);

    const refresh = async () => {
      const reviews = await c.reviewsBy(person.id);
      const missing = reviews.map((r) => r.film_slug).filter((s) => !catalog.has(s));
      for (const f of await c.catalogFilms(missing)) catalog.set(f.slug, fromDb(f));
      const rated = reviews
        .filter((r) => catalog.has(r.film_slug))
        .map((r) => ({ review: r, film: catalog.get(r.film_slug) }));
      sub.textContent = `@${person.handle} · ${rated.length} ${rated.length === 1 ? "film" : "films"} rated`;
      renderTiers(tiers, rated);
    };

    // Your own profile gets the add box; it follows sign-in and sign-out.
    let box = null;
    const paintOwn = () => {
      const own = c.state.profile?.id === person.id;
      if (own && !box) {
        box = addBox(catalog, refresh);
        header.after(box);
      } else if (!own && box) {
        box.remove();
        box = null;
      }
    };
    c.onChange(paintOwn);
    paintOwn();

    main.append(tiers);
    try {
      await refresh();
    } catch (err) {
      tiers.replaceChildren(text("p", "empty", `Couldn't load ratings (${err.message}).`));
    }
  }

  function init() {
    const rest = decodeURIComponent(location.pathname.slice(BASE.length)).replace(/^\/+|\/+$/g, "");

    // A film added from Wikidata has no page of its own on GitHub Pages.
    if (rest.startsWith("other/")) {
      const script = document.createElement("script");
      script.src = `${BASE}/other.js${window.SITE_VERSION ?? ""}`;
      document.body.append(script);
      return;
    }
    if (!rest || rest.includes("/") || !/^[a-z0-9-]+$/i.test(rest)) {
      return notFound("That page isn't part of the site.");
    }
    showProfile(rest.toLowerCase());
  }

  init();
})();
