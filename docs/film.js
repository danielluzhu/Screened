const el = (id) => document.getElementById(id);

const TIERS = ["S", "A", "B", "C", "D", "E", "F", "?"];
const TIER_MEANING = {
  S: "Evangelize",
  A: "Great film",
  B: "Good",
  C: "Something missing that does not let me enjoy",
  D: "Would advise against watching without disclaimer",
  E: "Could not finish",
  F: "Waste of time",
  "?": "Unrated",
};

// The published copy (build_static.py marks its pages). Everything there is
// read by friends, not written: Dan's rating, lists and notes are shown, not
// offered for editing — those change in the sheet, on the local site.
const READ_ONLY = document.documentElement.dataset.site === "public";

let toastTimer;
function toast(message, kind = "info") {
  const node = el("toast");
  node.textContent = message;
  node.dataset.kind = kind;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), kind === "error" ? 6000 : 2200);
}

const slugify = (name) =>
  String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "film";

function text(tag, cls, value) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (value != null) node.textContent = value;
  return node;
}

function row(label, value) {
  if (value == null || value === "" || (Array.isArray(value) && !value.length)) return null;
  const dt = text("dt", null, label);
  const dd = text("dd", null, Array.isArray(value) ? value.join(", ") : String(value));
  return [dt, dd];
}

async function post(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!res.ok || !result.ok) throw new Error(result.error || `HTTP ${res.status}`);
  return result;
}

// Short list and Currently watching, as on/off buttons beside the rating. The
// poster grid has the same controls, but on a touch screen they only show
// once switched on, so this page is where a phone switches them.
function listToggle(film, { field, url, label, on, off }) {
  if (READ_ONLY) {
    if (!film[field]) return "";
    const tag = text("span", "chip-toggle is-on is-static", label);
    return tag;
  }
  const button = text("button", "chip-toggle", label);
  button.type = "button";
  const sync = () => {
    button.classList.toggle("is-on", Boolean(film[field]));
    button.setAttribute("aria-pressed", String(Boolean(film[field])));
  };
  sync();
  button.addEventListener("click", async () => {
    const next = !film[field];
    button.disabled = true;
    try {
      await post(url, { title: film.title, year: film.year, on: next });
      film[field] = next;
      sync();
      toast(next ? on : off);
    } catch (err) {
      toast(`Couldn't save: ${err.message}`, "error");
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

let LOGOS = {};

function streamingRow(item) {
  const services = item.streaming ?? [];
  if (!services.length) return null;
  const box = text("section", "streaming");
  box.append(text("h2", null, "Where to watch"));
  const list = text("div", "services");
  for (const service of services) {
    const link = text("a", "service");
    link.href = service.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = `Open on ${service.name}`;
    link.dataset.service = service.name;
    const file = (LOGOS ?? {})[service.name];
    if (file) {
      const logo = document.createElement("img");
      logo.className = "service-logo";
      logo.src = `/Screened/logos/${file}`;
      logo.alt = "";
      link.append(logo, text("span", "sr-only", service.name));
    } else {
      link.append(text("span", null, service.name));
    }
    list.append(link);
  }
  box.append(list);
  box.append(
    text(
      "p",
      "hint",
      "From Wikidata — the title has a page on these services. Availability varies by country and changes often."
    )
  );
  return box;
}

// Wikipedia's account of the film and how it was received. Quoted, credited,
// and kept clear of Dan's notes and Full analysis, which are the sheet's own
// words — the two should never be mistaken for each other. The story goes
// under Summary and the reception under Reception, beside the scores, since
// that is what it is about. Entries written before summaries.py split them
// carry only the joined text, which goes under Summary whole.
function wikiText(body, entry) {
  const box = text("div", "summary");
  box.append(text("p", "summary-text", body));
  const credit = text("p", "summary-credit");
  // Films with no English article are translated from another Wikipedia,
  // and say so.
  credit.append(document.createTextNode(entry.language ? "Translated from " : "From "));
  const link = text("a", null, entry.article || "Wikipedia");
  link.href = entry.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  credit.append(link);
  const wiki = entry.language ? `${entry.language} Wikipedia` : "Wikipedia";
  credit.append(document.createTextNode(` on ${wiki}, CC BY-SA 4.0.`));
  box.append(credit);
  return box;
}

function storyText(film) {
  const entry = film.summary;
  const body = entry?.story || entry?.summary;
  return body ? wikiText(body, entry) : null;
}

function receptionText(film) {
  const entry = film.summary;
  return entry?.story && entry.reception ? wikiText(entry.reception, entry) : null;
}

// A section folded shut until opened: the summary line is the heading.
function fold(label, cls, ...children) {
  const parts = children.filter(Boolean);
  if (!parts.length) return null;
  const details = document.createElement("details");
  details.className = `fold ${cls}`;
  const summary = document.createElement("summary");
  summary.append(text("span", "spoiler-label", label));
  details.append(summary, text("div", "fold-body"));
  details.lastChild.append(...parts);
  return details;
}

// "1196984" -> "1.2M". Vote counts are context for how settled a score is,
// not figures anyone reads digit by digit.
function votes(count) {
  if (!count) return null;
  if (count >= 1e6) return `${(count / 1e6).toFixed(1).replace(/\.0$/, "")}M votes`;
  if (count >= 1e3) return `${Math.round(count / 1e3)}K votes`;
  return `${count} ${count === 1 ? "vote" : "votes"}`;
}

function scoreCard(name, url, value, scale, sub, note) {
  const card = text(url ? "a" : "div", "score-card");
  if (url) {
    card.href = url;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
  }
  card.append(text("span", "score-site", name));
  const line = text("span", "score-value");
  line.append(text("strong", null, value));
  if (scale) line.append(text("span", "score-scale", scale));
  card.append(line);
  if (sub) card.append(text("span", "score-sub", sub));
  if (note) card.append(text("span", "score-note", note));
  return card;
}

// What everyone else thought, under Reception. Reads smaller than my rating
// above on purpose — this is a list of my ratings, and these are here as context,
// not as a correction.
//
// Each score keeps its own scale rather than being normalised to one bar:
// IMDb's 10-point mean, a Tomatometer that is the share of critics who liked
// it at all, and Letterboxd's 5 stars are three different measurements, and
// rescaling them to look comparable would imply they measure the same thing.
function scoresBox(film) {
  const scores = film.scores;
  if (!scores) return null;
  const { imdb, rottenTomatoes: rt, letterboxd: lb } = scores;
  if (!imdb && !rt && !lb) return null;

  const box = text("div", "scores");
  const row = text("div", "score-row");

  if (imdb?.score != null) {
    row.append(scoreCard("IMDb", imdb.url, imdb.score.toFixed(1), "/10", votes(imdb.votes)));
  }
  if (rt && (rt.critics != null || rt.audience != null)) {
    // The Tomatometer leads because it is the one people mean by "the RT
    // score"; the audience number is the more interesting half often enough
    // to keep, so it sits underneath rather than in its own card.
    const critics = rt.critics != null ? `${rt.critics}%` : "—";
    const audience = rt.audience != null ? `Audience ${rt.audience}%` : null;
    row.append(scoreCard("Rotten Tomatoes", rt.url, critics, null, audience, "Tomatometer"));
  }
  if (lb?.score != null) {
    row.append(scoreCard("Letterboxd", lb.url, lb.score.toFixed(2), "/5", votes(lb.votes)));
  }

  box.append(row);
  if (scores.fetched) {
    box.append(text("p", "hint", `Read ${scores.fetched}. Scores move; this is a snapshot.`));
  }
  return box;
}

// The trailer, as YouTube's own player. Nothing is hosted here — trailers.json
// holds a video id and who posted it, and the embed below is the studios' own
// way of handing the video out.
//
// It loads as a still that swaps itself for the player on click. An iframe
// dropped straight into the page would pull about a megabyte of YouTube player
// on every film page, whether or not anyone plays it, and would let YouTube set
// cookies for a visitor who only came to read a critique. The still costs one
// image; -nocookie and rel=0 keep the rest as quiet as an embed gets.
function trailerBox(film) {
  const trailer = film.trailer;
  if (!trailer?.id) return null;

  const box = text("section", "trailer");
  box.append(text("h2", null, "Trailer"));

  const frame = text("div", "trailer-frame");
  const play = document.createElement("button");
  play.type = "button";
  play.className = "trailer-play";
  play.setAttribute("aria-label", `Play the trailer for ${film.title}`);

  const still = document.createElement("img");
  still.className = "trailer-still";
  still.src = `https://i.ytimg.com/vi/${trailer.id}/hqdefault.jpg`;
  still.alt = "";
  still.loading = "lazy";
  play.append(still, text("span", "trailer-triangle"));

  play.addEventListener("click", () => {
    const player = document.createElement("iframe");
    player.className = "trailer-player";
    player.src = `https://www.youtube-nocookie.com/embed/${trailer.id}?autoplay=1&rel=0`;
    player.title = `${film.title} trailer`;
    player.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
    player.allowFullscreen = true;
    player.referrerPolicy = "strict-origin-when-cross-origin";
    frame.replaceChildren(player);
    // Playing opens the frame out to most of the screen, then brings it into
    // view whole; "Smaller" in the credit line puts it back.
    box.classList.add("is-wide");
    shrink.hidden = false;
    frame.addEventListener("transitionend", centre, { once: true });
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) centre();
  });
  const centre = () => frame.scrollIntoView({ block: "center", behavior: "smooth" });

  const shrink = text("button", "trailer-shrink", "Smaller");
  shrink.type = "button";
  shrink.hidden = true;
  shrink.addEventListener("click", () => {
    box.classList.toggle("is-wide");
    shrink.textContent = box.classList.contains("is-wide") ? "Smaller" : "Wider";
  });

  frame.append(play);
  box.append(frame);

  // Who posted it, so a trailer from a retro-trailer channel rather than the
  // distributor is visible as such rather than passing for official.
  const credit = text("p", "trailer-credit");
  const link = text("a", null, trailer.channel || "YouTube");
  link.href = trailer.url || `https://www.youtube.com/watch?v=${trailer.id}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  credit.append(document.createTextNode("On YouTube, from "), link, document.createTextNode("."));
  credit.append(shrink);
  box.append(credit);
  return box;
}

function render(film, data) {
  document.title = `${film.title} — Screened`;
  const main = el("main");
  main.replaceChildren();

  // The hero: the poster, blurred and dimmed, as a backdrop behind the sharp
  // poster, title, rating and facts. Poster beside the text on a wide screen,
  // above it on a phone.
  const hero = text("section", "hero");
  const head = text("div", "film-head");
  if (film.poster) {
    // The blur hides any softness, so the small thumbnail does; it falls back
    // to the original for a poster thumbs.py hasn't reached yet.
    const backdrop = document.createElement("img");
    backdrop.className = "hero-backdrop";
    backdrop.alt = "";
    backdrop.setAttribute("aria-hidden", "true");
    backdrop.addEventListener("error", () => (backdrop.src = `/Screened/posters/${film.poster}`), {
      once: true,
    });
    backdrop.src = `/Screened/thumbs/posters/${film.poster}.webp`;
    hero.append(backdrop);

    const img = document.createElement("img");
    img.className = "film-poster";
    // The page's own subject: paint the small copy at once, then sharpen.
    thumbSrc(img, `/Screened/posters/${film.poster}`, { priority: true });
    img.alt = `${film.title} poster`;
    head.append(img);
  }

  const heading = text("div", "film-heading");
  heading.append(text("h1", null, film.title));
  if (film.nativeTitle) heading.append(text("p", "native-big", film.nativeTitle));

  // Rating is editable here too, so a critique and its score stay together.
  const rating = text("div", "rating-row");
  const select = document.createElement(READ_ONLY ? "span" : "select");
  select.className = "badge";
  select.dataset.tier = film.tier;
  if (READ_ONLY) select.textContent = film.tier;
  select.setAttribute("aria-label", `Rating for ${film.title}`);
  if (!READ_ONLY) for (const t of TIERS) select.append(new Option(t, t, false, t === film.tier));
  const meaning = text("span", "rating-meaning", TIER_MEANING[film.tier] ?? "");
  select.addEventListener("change", async () => {
    const previous = film.tier;
    try {
      await post("/Screened/api/rating", { title: film.title, year: film.year, tier: select.value });
      film.tier = select.value;
      select.dataset.tier = select.value;
      meaning.textContent = TIER_MEANING[select.value] ?? "";
      toast(`${film.title} → ${select.value}`);
    } catch (err) {
      select.value = previous;
      toast(`Couldn't save rating: ${err.message}`, "error");
    }
  });
  rating.append(select, meaning);
  rating.append(
    listToggle(film, {
      field: "shortlisted",
      url: "/Screened/api/film/shortlist",
      label: "Short list",
      on: `${film.title} → short list`,
      off: `${film.title} off the short list`,
    }),
    listToggle(film, {
      field: "watching",
      url: "/Screened/api/film/watching",
      label: "Watching",
      on: `${film.title} → currently watching`,
      off: `${film.title} no longer watching`,
    })
  );
  // Anyone can like the film, account or not.
  if (window.community?.enabled) {
    const like = text("span", "film-like-box");
    rating.append(like);
    window.community.mountFilmLike?.(like, film);
  }
  heading.append(rating);

  const franchiseNames = film.franchises ?? [];
  const body = text("div", "hero-body");
  body.append(heading, facts(film, data));
  head.append(body);
  hero.append(head);
  main.append(hero);

  // Trailer and Dan's notes open; Summary and Reception folded shut, so the
  // page opens on the film and his take on it, and the rest is there when
  // wanted.
  const preview = trailerBox(film);
  if (preview) main.append(preview);

  // Notes: short. Analysis: long, spoilers, folded away again inside.
  const notesBox = (READ_ONLY ? readNote : editor)({
    cls: "critique inner",
    heading: null,
    rows: 5,
    value: film.critique,
    placeholder: `A line or two on ${film.title} — no spoilers.`,
    field: "critique",
    film,
  });

  const details = document.createElement("details");
  details.className = "spoilers";
  const summary = document.createElement("summary");
  summary.append(text("span", "spoiler-label", "Full analysis"));
  summary.append(text("span", "spoiler-warn", "spoilers"));
  if (film.analysis) summary.append(text("span", "spoiler-has", "written"));
  details.append(summary);
  details.append(
    (READ_ONLY ? readNote : editor)({
      cls: "critique inner",
      heading: null,
      rows: 14,
      value: film.analysis,
      placeholder: `The whole argument about ${film.title} — assume the reader has seen it.`,
      field: "analysis",
      film,
    })
  );

  // On the published copy Dan's notes are a comment that can't be edited,
  // and a film he hasn't written about has no notes section at all.
  // Likes and replies on Dan's notes, filled in by community.js.
  const ownerThread = window.community?.enabled ? text("div", "owner-thread") : null;
  const notes = READ_ONLY
    ? film.critique || film.analysis
      ? fold("Dan's notes", "notes", danComment(film, film.analysis ? details : null, ownerThread))
      : null
    : fold("Dan's notes", "notes", notesBox, details, ownerThread);
  if (notes && (film.critique || film.analysis)) {
    notes.firstChild.append(text("span", "spoiler-has", "written"));
  }
  // Open from the start: the notes are what the page is for. The analysis
  // inside stays folded, for its spoilers.
  if (notes) {
    notes.open = true;
    main.append(notes);
  }

  // Everyone else's ratings and notes, from their accounts or anonymous.
  // Dan's own are already above, so his row is left out of the list.
  if (window.community?.enabled) {
    const community = text("section", "community");
    main.append(community);
    window.community.mountReviews?.(community, film, {
      heading: "Everyone else",
      skipOwner: true,
      ownerThread,
    });
  }

  const overview = fold("Summary", "overview", storyText(film));
  if (overview) main.append(overview);

  // My rating is up top; the outside world's is here, with what critics said.
  const reception = fold("Reception", "reception", receptionText(film), scoresBox(film));
  if (reception) main.append(reception);

  const watch = streamingRow(film);
  if (watch) main.append(watch);

  // Other films in the same franchise, as context for the critique.
  const related = (data.franchises ?? []).filter((f) => franchiseNames.includes(f.name));
  if (related.length) {
    const box = text("section", "related");
    box.append(text("h2", null, "In the same franchise"));
    const list = document.createElement("ul");
    for (const series of related) {
      for (const other of series.films) {
        if (other.slug === film.slug) continue;
        const li = document.createElement("li");
        const link = text("a", null, `${other.title}${other.year ? ` (${other.year})` : ""}`);
        link.href = `/Screened/film/${other.slug}`;
        const badge = text("span", "badge", other.tier);
        badge.dataset.tier = other.tier;
        badge.title = TIER_MEANING[other.tier] ?? other.tier;
        li.append(badge, link);
        list.append(li);
      }
    }
    if (list.childElementCount) {
      box.append(list);
      main.append(box);
    }
  }
}

// --- facts, and the form that edits them ---------------------------------
// Year, director, country and genre come from Wikidata via scripts/autofill.py,
// which leaves anything ambiguous blank — so they need to be fixable by hand.

function factsList(film) {
  const dl = text("dl", "film-facts");

  // Year links to that year's page.
  if (film.year) {
    dl.append(text("dt", null, "Year"));
    const dd = document.createElement("dd");
    const link = text("a", "year-link", String(film.year));
    link.href = `/Screened/year/${film.year}`;
    dd.append(link);
    dl.append(dd);
  }

  // Directors link to their own pages, so they need real anchors.
  if ((film.directors ?? []).length) {
    dl.append(text("dt", null, film.directors.length > 1 ? "Directors" : "Director"));
    const dd = document.createElement("dd");
    film.directors.forEach((name, i) => {
      if (i) dd.append(text("span", null, ", "));
      const link = text("a", "director-link", name);
      link.href = `/Screened/director/${slugify(name)}`;
      dd.append(link);
    });
    dl.append(dd);
  }

  for (const pair of [
    row("Country", film.country),
    row("Genres", film.genres),
    row("Franchise", film.franchises ?? []),
    row("Note", film.note),
  ]) {
    if (pair) dl.append(...pair);
  }
  return dl;
}

function field(label, value, hint, cls = "") {
  const wrap = text("label", `detail-field ${cls}`.trim());
  wrap.append(text("span", "detail-label", label));
  const input = document.createElement("input");
  input.type = "text";
  input.value = value ?? "";
  wrap.append(input);
  if (hint) wrap.append(text("span", "hint", hint));
  return { wrap, input };
}

function detailsForm(film, data, done) {
  const form = document.createElement("form");
  form.className = "details-form";

  const year = field("Year", film.year ?? "", "Blank if unknown", "narrow");
  year.input.type = "number";
  year.input.min = 1880;
  year.input.max = 2100;
  year.input.placeholder = "e.g. 2019";

  const director = field("Director", film.director ?? "", "Comma-separated for co-directors");
  const country = field("Country of origin", film.country ?? "");
  const genre = field("Genre", (film.genres ?? []).join(", "), "Comma-separated");

  // Countries are typed by hand across the sheet, so offer what's already used.
  const list = document.createElement("datalist");
  list.id = "country-options";
  for (const name of [...new Set((data.films ?? []).map((f) => f.country).filter(Boolean))].sort()) {
    list.append(new Option(name, name));
  }
  country.input.setAttribute("list", list.id);
  form.append(list);

  form.append(year.wrap, director.wrap, country.wrap, genre.wrap);

  // Genres drive the filter on the front page, so keep the vocabulary tight by
  // offering the ones already in use; clicking adds or removes one.
  const chips = text("div", "genre-chips");
  const current = () => genre.input.value.split(",").map((g) => g.trim()).filter(Boolean);
  for (const name of (data.genres ?? []).slice(0, 14)) {
    const chip = text("button", "chip", name);
    chip.type = "button";
    const sync = () => chip.classList.toggle("is-on", current().some((g) => g.toLowerCase() === name.toLowerCase()));
    chip.addEventListener("click", () => {
      const kept = current().filter((g) => g.toLowerCase() !== name.toLowerCase());
      genre.input.value = (kept.length === current().length ? [...kept, name] : kept).join(", ");
      genre.input.dispatchEvent(new Event("input"));
    });
    genre.input.addEventListener("input", sync);
    sync();
    chips.append(chip);
  }
  if (chips.childElementCount) genre.wrap.append(chips);

  const actions = text("div", "detail-actions");
  const save = text("button", "primary", "Save");
  save.type = "submit";
  const cancel = text("button", "ghost", "Cancel");
  cancel.type = "button";
  const status = text("span", "hint", "");
  actions.append(save, cancel, status);
  form.append(actions);

  cancel.addEventListener("click", () => done(null));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    // Send only what actually changed, so an untouched field is never rewritten.
    const payload = { title: film.title, year: film.year };
    const nextYear = year.input.value.trim();
    if (nextYear !== String(film.year ?? "")) payload.newYear = nextYear === "" ? null : Number(nextYear);
    if (director.input.value.trim() !== (film.director ?? "")) payload.director = director.input.value.trim();
    if (country.input.value.trim() !== (film.country ?? "")) payload.country = country.input.value.trim();
    if (genre.input.value.trim() !== (film.genres ?? []).join(", ")) payload.genre = genre.input.value.trim();

    if (Object.keys(payload).length === 2) {
      done(null);
      return;
    }

    save.disabled = true;
    cancel.disabled = true;
    status.textContent = "Saving…";
    try {
      const result = await post("/Screened/api/film/details", payload);
      toast("Details saved");
      done(result);
    } catch (err) {
      status.textContent = "";
      save.disabled = false;
      cancel.disabled = false;
      toast(`Couldn't save: ${err.message}`, "error");
    }
  });

  return form;
}

function facts(film, data) {
  const section = text("section", "facts");

  const read = () => {
    const dl = factsList(film);
    const edit = text("button", "edit-details", "✎ Edit details");
    edit.type = "button";
    edit.addEventListener("click", () => {
      section.replaceChildren(detailsForm(film, data, finish));
      section.querySelector("input")?.focus();
    });
    section.replaceChildren(
      dl.childElementCount ? dl : text("p", "hint", "Nothing recorded yet."),
      edit
    );
  };

  // A year change moves the film's page, so re-read everything and follow it.
  const finish = async (result) => {
    if (!result) return read();
    try {
      const res = await fetch("/Screened/api/data.json?v=200a32789d");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const fresh = await res.json();
      LOGOS = fresh.serviceLogos ?? {};
      const updated =
        fresh.films.find((f) => f.title === film.title && f.year === result.year) ??
        fresh.films.find((f) => f.slug === film.slug);
      if (!updated) return read();
      if (updated.slug !== film.slug) history.replaceState({}, "", `/Screened/film/${updated.slug}`);
      // The index no longer carries summary/trailer/scores, and a year edit
      // moves the film to a new slug, so re-read the detail under whichever
      // slug it now has rather than dropping those sections off the page.
      Object.assign(updated, await loadDetail(updated.slug));
      render(updated, fresh);
    } catch (err) {
      toast(`Saved, but couldn't refresh the page: ${err.message}`, "error");
      read();
    }
  };

  read();
  return section;
}

// Dan's notes as text, for the published copy: the same paragraphs the
// editor would hold, with no box to type in.
function readNote({ cls, value, field }) {
  const section = text("section", `${cls} is-read`);
  if (!value) {
    section.append(text("p", "hint", field === "analysis" ? "No analysis yet." : "No notes yet."));
    return section;
  }
  for (const para of value.split(/\n{2,}/)) {
    if (para.trim()) section.append(text("p", "note-text", para.trim()));
  }
  return section;
}

// Dan's notes on the published copy, set like a friend's review: who wrote
// it and the rating, then the notes, with the analysis folded inside.
function danComment(film, analysis, thread) {
  const card = text("article", "dan-comment");
  const top = text("div", "review-top");
  const who = text("a", "review-who");
  who.href = "/Screened/";
  const owner = { name: "Dan" };
  let face = window.community?.avatar(owner) ?? text("span", "avatar is-sm is-initial", "D");
  who.append(face, text("span", "review-name", "Dan"));
  const badge = text("span", "badge", film.tier);
  badge.dataset.tier = film.tier;
  top.append(who, badge, text("span", "review-meaning", TIER_MEANING[film.tier] ?? ""));
  card.append(top);

  if (film.critique) {
    const body = text("div", "review-note");
    for (const para of film.critique.split(/\n{2,}/)) {
      if (para.trim()) body.append(text("p", null, para.trim()));
    }
    card.append(body);
  }
  if (analysis) card.append(analysis);
  if (thread) card.append(thread);

  // His Google picture, once accounts are on and he has signed in.
  if (window.community?.enabled)
    window.community
      .profileByHandle("dan")
        .then((p) => {
        if (!p?.avatar_url) return;
        const img = window.community.avatar(p);
        face.replaceWith(img);
        face = img;
      })
      .catch(() => {});
  return card;
}

// One editor, used for both the open notes and the hidden analysis.
function editor({ cls, heading, rows, value, placeholder, field, film }) {
  const section = text("section", cls);
  if (heading) section.append(text("h2", null, heading));

  const area = document.createElement("textarea");
  area.id = `${field}-text`;
  area.rows = rows;
  area.placeholder = placeholder;
  area.value = value ?? "";
  section.append(area);

  const actions = text("div", "critique-actions");
  const save = text("button", "primary", "Save");
  save.type = "button";
  const status = text("span", "hint", value ? "Saved" : "Not written yet");
  actions.append(save, status);
  section.append(actions);

  let saved = area.value;
  const commit = async () => {
    const next = area.value.trim();
    if (next === saved.trim()) return;
    save.disabled = true;
    status.textContent = "Saving…";
    try {
      await post("/Screened/api/film/critique", { title: film.title, year: film.year, [field]: next });
      saved = next;
      film[field] = next;
      status.textContent = "Saved";
      toast(field === "analysis" ? "Analysis saved" : "Notes saved");
    } catch (err) {
      status.textContent = "Not saved";
      toast(`Couldn't save: ${err.message}`, "error");
    } finally {
      save.disabled = false;
    }
  };
  save.addEventListener("click", commit);
  // Blur-save so a half-written thought isn't lost on navigation.
  area.addEventListener("blur", commit);
  area.addEventListener("input", () => {
    status.textContent = area.value.trim() === saved.trim() ? "Saved" : "Unsaved changes";
  });
  window.addEventListener("beforeunload", (e) => {
    // The page re-renders after a details edit; ignore the detached editors.
    if (area.isConnected && area.value.trim() !== saved.trim()) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  return section;
}

// summary, trailer and scores live in their own per-film file rather than in
// the index every page fetches — they were about three quarters of it, and no
// other page reads them. A film with none of the three has no file at all,
// which is a page without those sections rather than an error, so this never
// rejects.
async function loadDetail(slug) {
  try {
    const res = await fetch(`/Screened/api/detail/${slug}.json`);
    if (!res.ok) return {};
    return await res.json();
  } catch {
    return {};
  }
}

async function init() {
  const slug = decodeURIComponent(location.pathname.replace(/^\/Screened\/film\/?/, "").replace(/\/$/, "")).trim();
  let data;
  let detail = {};
  try {
    // Asked for together: the detail file doesn't depend on the index, so
    // waiting for one before starting the other would cost a round trip.
    const [res, loaded] = await Promise.all([fetch("/Screened/api/data.json?v=200a32789d"), loadDetail(slug)]);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
    LOGOS = data.serviceLogos ?? {};
    detail = loaded;
  } catch (err) {
    el("main").replaceChildren(text("p", "empty", `Couldn't load the data (${err.message}).`));
    return;
  }

  const film = data.films.find((f) => f.slug === slug);
  if (!film) {
    const main = el("main");
    main.replaceChildren(text("p", "empty", `No film found for "${slug}".`));
    const back = text("a", "back", "← Back to all films");
    back.href = "/Screened/";
    main.append(back);
    return;
  }
  Object.assign(film, detail);
  render(film, data);
}

init();
