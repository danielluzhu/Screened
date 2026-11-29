// Dan's list, locked for reading. The published site always runs this; the
// local site runs it too (community.js adds it) unless Dan is signed in, so
// nobody but him sees a way to change his notes, ratings or lists.
//
// The pages already show his notes as text when data-site="public"; this
// takes care of the controls they share with the local site: the add and edit
// forms and the short-list and watching marks are hidden, and his tier pickers
// become plain badges. Friends keep their own ratings through their accounts
// (community.js), which talk to Supabase.
(() => {
  document.documentElement.dataset.site = "public";

  // Hidden, not removed. app.js finishes wiring these up after its data fetch
  // resolves — which is after this script runs — and setUpAddForm() throws on a
  // missing node, killing init() before it ever renders the film list.
  const style = document.createElement("style");
  style.textContent =
    ".add-toggle,.add-form,.edit-title,.edit-details,select.badge.is-add,.pin" +
    "{display:none!important}" +
    "select.badge:disabled{opacity:1;cursor:default;appearance:none;background-image:none}";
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

  // Nothing should be able to POST to the site's own endpoints. Requests
  // elsewhere — Supabase, for accounts — go through.
  const inner = window.fetch;
  window.fetch = (input, init) => {
    const method = String(
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const target = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (target.origin === location.origin && method !== "GET" && method !== "HEAD") {
      return Promise.resolve(
        new Response(
          JSON.stringify({ ok: false, error: "Only Dan can change his list" }),
          { status: 405, headers: { "content-type": "application/json" } }
        )
      );
    }
    return inner(input, init);
  };
})();
