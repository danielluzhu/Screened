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
