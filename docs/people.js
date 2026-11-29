// Everyone with a profile, most films rated first. Dan's card leads to the
// front page, which is his profile.
const el = (id) => document.getElementById(id);

function text(tag, cls, value) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (value != null) node.textContent = value;
  return node;
}

function card(person) {
  const c = window.community;
  const link = text("a", "person");
  link.href = c.profileUrl(person);
  const who = text("div", "person-who");
  who.append(text("span", "person-name", person.name));
  who.append(
    text(
      "span",
      "hint",
      `${person.is_owner ? "Made this site" : `@${person.handle}`} · ` +
        `${person.rated} ${person.rated === 1 ? "film" : "films"}`
    )
  );
  link.append(c.avatar(person, "md"), who);
  return link;
}

async function init() {
  const main = el("main");
  const c = window.community;
  if (!c?.enabled) {
    main.replaceChildren(text("p", "empty", "Profiles aren't switched on for this site yet."));
    return;
  }
  await c.ready;
  let everyone;
  try {
    everyone = await c.people();
  } catch (err) {
    main.replaceChildren(text("p", "empty", `Couldn't load people (${err.message}).`));
    return;
  }
  // Dan first, then by how much each person has rated.
  everyone.sort((a, b) => b.is_owner - a.is_owner || b.rated - a.rated);
  const grid = text("div", "people");
  for (const person of everyone) grid.append(card(person));

  const intro = text("p", "page-lede", "Everyone rating films here. Open a profile to see their list.");
  main.replaceChildren(text("h1", null, "People"), intro);
  if (!c.state.session) {
    const join = text("p", "hint");
    const button = text("button", "account-button", "Sign in");
    button.type = "button";
    button.addEventListener("click", c.signIn);
    join.append(button, " with Google to make your own list.");
    main.append(join);
  }
  main.append(grid);
}

init();
