// Local preview: serves the site and fakes Supabase's /rest/v1/rpc API with an in-memory Postgres
// running the real db/schema.sql. Seeds a sample family and prints everyone's links.
// Dev-only: `npm run dev` then open the printed links. Nothing here talks to the real Supabase.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb } from './pgdb.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const PORT = Number(process.env.PORT || 5510);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

const { call, otoken, db } = await freshDb();
const seed = process.env.SEED || 'drawn';
let st;
for (const n of ['Ana R.', 'Carlos', 'Lucía', 'Mateo', 'Rosa', 'Tío Beto']) st = await call('santa_org_add_person', { p_otoken: otoken, p_name: n });
const id = n => st.people.find(p => p.name === n);
await call('santa_org_add_exclusion', { p_otoken: otoken, p_a: id('Carlos').id, p_b: id('Ana R.').id });
await call('santa_org_set_details', { p_otoken: otoken, p_budget: 50, p_date: '2026-12-24' });
const items = { 'Mateo': [['Running shoes', 'https://example.com/shoes', 90, 'Size 10, any colour but white'], ['A good hot sauce', null, 15, 'The spicier the better']],
  'Rosa': [['Fuzzy slippers', 'https://example.com/slippers', 30, 'Size 8, something warm'], ['Puzzle, 1000 pieces', null, 20, 'Flowers or birds'], ['Hand cream', null, 12, 'Unscented, please']],
  'Carlos': [['Socks', null, 15, 'Size 11, wool'], ['Coffee beans', null, 18, 'Dark roast']] };
for (const [n, list] of Object.entries(items)) for (const [nm, u, p, d] of list) await call('santa_add_item', { p_token: id(n).token, p_name: nm, p_url: u, p_price: p, p_notes: d });
if (seed !== 'before') st = await call('santa_org_draw', { p_otoken: otoken });

const ALLOWED = /^santa_[a-z_]+$/;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'POST' && u.pathname.startsWith('/rest/v1/rpc/')) {
    const fn = u.pathname.split('/').pop();
    let body = '';
    for await (const c of req) body += c;
    try {
      if (!ALLOWED.test(fn)) throw Object.assign(new Error('not found'), { code: 'PGRST202' });
      const args = JSON.parse(body || '{}');
      const keys = Object.keys(args).filter(k => /^p_[a-z]+$/.test(k));
      await db.exec('set role anon');
      const r = await db.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => args[k]));
      await db.exec('reset role');
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(r.rows[0].r));
    } catch (e) {
      await db.exec('reset role').catch(() => {});
      res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ code: e.code || 'P0001', message: e.message }));
    }
    return;
  }
  let p = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname)));
  if (!p.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(p).pipe(res);
});
server.listen(PORT, () => {
  const base = `http://localhost:${PORT}/`;
  console.log(`Secret Santa dev server (sample data, seed=${seed})`);
  console.log(`Organizer: ${base}#o/${otoken}`);
  for (const p of st.people) console.log(`${p.name.padEnd(9)} ${base}#p/${p.token}`);
});
