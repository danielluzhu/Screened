// The Supabase project behind accounts (see supabase/schema.sql and the
// Readme). Both values are public by design: the key only allows what the
// schema's row-level security allows. Left blank, accounts are switched off
// and the site is the read-only list it always was.
window.SCREENED_SUPABASE = {
  url: "",
  anonKey: "",
};
