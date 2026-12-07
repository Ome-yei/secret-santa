// Shared helper: a fresh in-memory Postgres with db/schema.sql applied (dev/test only).
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';

export async function freshDb() {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin;`);
  const schema = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');
  const res = await db.exec(schema);
  const link = res.at(-1).rows[0].organizer_link;
  const otoken = link.split('#o/')[1];
  // call a public function with named args, like PostgREST does
  const call = async (fn, args = {}) => {
    const keys = Object.keys(args);
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
    const r = await db.query(sql, keys.map(k => args[k]));
    return r.rows[0].r;
  };
  return { db, call, otoken, link };
}
