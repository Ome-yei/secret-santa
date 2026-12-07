# Family Secret Santa

A private Secret Santa draw and wishlists for one family. Plain HTML/CSS/JS on GitHub Pages; data in Supabase.

- Everyone opens their own private link (`#p/<token>`); the organizer has a separate link (`#o/<token>`).
- All secrecy lives in the database: tables are locked, and the site can only call the `santa_*` functions in `db/schema.sql`, each of which checks the link token. The draw runs inside the database; no page ever receives the full list of matches.
- `js/config.js` holds the Supabase URL and *publishable* key, which are public by design.

Dev only: `npm install`, then `npm test` (database checks in an in-memory Postgres) or `npm run dev` (local preview with a sample family).
