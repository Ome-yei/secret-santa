// Runs db/schema.sql in an in-memory Postgres (PGlite) and checks the security and draw rules.
// Dev-only: `npm test`. Never shipped to the browser.
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';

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

const fails = async (p, code) => {
  try { await p; } catch (e) { assert.equal(e.message, code); return; }
  assert.fail(`expected error ${code}`);
};

let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('ok  ', name); };

const { db, call, otoken, link } = await freshDb();

await t('organizer link is shown once and looks right', async () => {
  assert.match(link, /^https:\/\/ome-yei\.github\.io\/secret-santa\/#o\/[0-9a-f]{64}$/);
  const sql = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');
  const last = sql.slice(sql.indexOf('with t as'));
  const again = await db.exec(last);
  assert.match(again.at(-1).rows[0].organizer_link, /Already set up/);
});

await t('bad organizer and person links are refused', async () => {
  await fails(call('santa_org_state', { p_otoken: 'x' }), 'bad_link');
  await fails(call('santa_org_state', { p_otoken: 'a'.repeat(64) }), 'bad_link');
  await fails(call('santa_me', { p_token: 'b'.repeat(32) }), 'bad_link');
  await fails(call('santa_me', { p_token: "' or 1=1 --" }), 'bad_link');
});

await t('public role cannot read tables or call helpers', async () => {
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from santa.person'));
  await assert.rejects(db.query(`select santa.org_state()`));
  await assert.rejects(db.query(`select santa.who('${'c'.repeat(32)}')`), /permission denied/);
  await assert.rejects(db.query(`insert into santa.person(name) values ('x')`), /permission denied/);
  // the API itself is callable and runs its own token check
  await assert.rejects(db.query(`select public.santa_me('${'c'.repeat(32)}')`), /bad_link/);
  await db.exec('reset role');
});

const names = ['Ana R.', 'Carlos', 'Lucía', 'Mateo', 'Rosa', 'Tío Beto'];
let st;
await t('organizer adds people, rejects duplicates and blanks', async () => {
  for (const n of names) st = await call('santa_org_add_person', { p_otoken: otoken, p_name: n });
  assert.equal(st.people.length, 6);
  await fails(call('santa_org_add_person', { p_otoken: otoken, p_name: 'carlos' }), 'name_taken');
  await fails(call('santa_org_add_person', { p_otoken: otoken, p_name: '   ' }), 'name_required');
  await fails(call('santa_org_add_person', { p_otoken: otoken, p_name: 'x'.repeat(41) }), 'name_too_long');
  for (const p of st.people) assert.match(p.token, /^[0-9a-f]{32}$/);
});

const byName = n => st.people.find(p => p.name === n);
await t('too few people / impossible rules are reported', async () => {
  const s2 = await freshDb();
  await fails(s2.call('santa_org_draw', { p_otoken: s2.otoken }), 'too_few');
  const ps = [];
  for (const n of ['A', 'B', 'C']) ps.push(...(await s2.call('santa_org_add_person', { p_otoken: s2.otoken, p_name: n })).people.slice(-1));
  const people = (await s2.call('santa_org_state', { p_otoken: s2.otoken })).people;
  await s2.call('santa_org_add_exclusion', { p_otoken: s2.otoken, p_a: people[0].id, p_b: people[1].id });
  await fails(s2.call('santa_org_draw', { p_otoken: s2.otoken }), 'impossible');
  await fails(s2.call('santa_org_add_exclusion', { p_otoken: s2.otoken, p_a: people[0].id, p_b: people[0].id }), 'same_person');
});

await t('draw respects self and keep-apart rules, 200 times', async () => {
  st = await call('santa_org_add_exclusion', { p_otoken: otoken, p_a: byName('Carlos').id, p_b: byName('Ana R.').id });
  st = await call('santa_org_add_exclusion', { p_otoken: otoken, p_a: byName('Mateo').id, p_b: byName('Lucía').id });
  const pairs = new Set(st.exclusions.map(e => [e.a, e.b].sort().join()));
  for (let i = 0; i < 200; i++) {
    await call('santa_org_draw', { p_otoken: otoken });
    const rows = (await db.query('select giver, receiver from santa.assignment')).rows;
    assert.equal(rows.length, 6);
    assert.equal(new Set(rows.map(r => r.receiver)).size, 6);
    for (const r of rows) {
      assert.notEqual(r.giver, r.receiver);
      assert.ok(!pairs.has([r.giver, r.receiver].sort().join()), 'excluded pair matched');
    }
  }
});

await t('organizer state never contains matches', async () => {
  st = await call('santa_org_state', { p_otoken: otoken });
  const s = JSON.stringify(st);
  assert.ok(!/receiver|giftee|assignment/i.test(s));
  assert.equal(st.drawn, true);
});

const tok = n => byName(n).token;
await t('person phases: ready, then reveal shows only own giftee', async () => {
  const me = await call('santa_me', { p_token: tok('Mateo') });
  assert.equal(me.phase, 'ready');
  assert.equal(me.giftee, null);
  const r = await call('santa_reveal', { p_token: tok('Mateo') });
  assert.equal(r.phase, 'revealed');
  const real = (await db.query(`select p.name from santa.assignment a join santa.person p on p.id=a.receiver where a.giver=$1`, [byName('Mateo').id])).rows[0].name;
  assert.equal(r.giftee.name, real);
  assert.ok(!['Mateo', 'Lucía'].includes(r.giftee.name));
});

await t('draw is locked after first reveal', async () => {
  await fails(call('santa_org_draw', { p_otoken: otoken }), 'locked');
  await fails(call('santa_org_add_person', { p_otoken: otoken, p_name: 'Zed' }), 'locked');
  await fails(call('santa_org_remove_person', { p_otoken: otoken, p_person: byName('Rosa').id }), 'locked');
  await fails(call('santa_org_add_exclusion', { p_otoken: otoken, p_a: byName('Rosa').id, p_b: byName('Carlos').id }), 'locked');
  st = await call('santa_org_set_details', { p_otoken: otoken, p_budget: 50, p_date: '2026-12-24' });
  assert.equal(st.budget, 50);
  assert.equal(st.revealed, 1);
});

await t('wishlist items: validation and ownership', async () => {
  const it = await call('santa_add_item', { p_token: tok('Rosa'), p_name: ' Fuzzy slippers ', p_url: 'https://example.com/s', p_price: 30, p_notes: 'Size 8' });
  assert.equal(it.name, 'Fuzzy slippers');
  await fails(call('santa_add_item', { p_token: tok('Rosa'), p_name: '' }), 'item_name_required');
  await fails(call('santa_add_item', { p_token: tok('Rosa'), p_name: 'x', p_url: 'javascript:alert(1)' }), 'bad_url');
  await fails(call('santa_add_item', { p_token: tok('Rosa'), p_name: 'x', p_price: -5 }), 'bad_price');
  await fails(call('santa_add_item', { p_token: tok('Rosa'), p_name: 'x', p_notes: 'n'.repeat(501) }), 'notes_too_long');
  await fails(call('santa_update_item', { p_token: tok('Carlos'), p_id: it.id, p_name: 'hacked' }), 'not_found');
  await fails(call('santa_delete_item', { p_token: tok('Carlos'), p_id: it.id }), 'not_found');
  const html = await call('santa_add_item', { p_token: tok('Rosa'), p_name: '<img src=x onerror=alert(1)>' });
  assert.equal(html.name, '<img src=x onerror=alert(1)>'); // stored as text; the page renders it as text
  const list = await call('santa_wishlist', { p_token: tok('Carlos'), p_person: byName('Rosa').id });
  assert.equal(list.items.length, 2);
  assert.equal(list.mine, false);
  const people = await call('santa_people', { p_token: tok('Carlos') });
  assert.equal(people.length, 5);
  assert.ok(!people.some(p => p.name === 'Carlos'));
  assert.ok(!JSON.stringify(people).includes(tok('Rosa')));
  for (let i = 0; i < 48; i++) await call('santa_add_item', { p_token: tok('Tío Beto'), p_name: 'thing ' + i });
  await call('santa_add_item', { p_token: tok('Tío Beto'), p_name: 'thing 49' });
  await call('santa_add_item', { p_token: tok('Tío Beto'), p_name: 'thing 50' });
  await fails(call('santa_add_item', { p_token: tok('Tío Beto'), p_name: 'one too many' }), 'too_many');
});

await t('is_my_giftee only for my revealed giftee', async () => {
  const me = await call('santa_me', { p_token: tok('Mateo') });
  const w = await call('santa_wishlist', { p_token: tok('Mateo'), p_person: me.giftee.id });
  assert.equal(w.is_my_giftee, true);
  // someone who has not revealed never gets is_my_giftee
  for (const p of st.people.filter(p => p.name !== 'Mateo')) {
    for (const q of st.people) {
      const x = await call('santa_wishlist', { p_token: p.token, p_person: q.id });
      assert.equal(x.is_my_giftee, false);
    }
  }
});

await t('anonymous messages: giver asks, giftee replies, names never leak', async () => {
  const me = await call('santa_me', { p_token: tok('Mateo') });
  const giftee = st.people.find(p => p.id === me.giftee.id);
  await fails(call('santa_send_message', { p_token: giftee.token, p_thread: 'from', p_body: 'hi' }), 'no_santa_message');
  const unrevealed = st.people.find(p => p.name !== 'Mateo');
  await fails(call('santa_send_message', { p_token: unrevealed.token, p_thread: 'to', p_body: 'hi' }), 'not_revealed');
  await call('santa_send_message', { p_token: tok('Mateo'), p_thread: 'to', p_body: 'What size?' });
  const gm = await call('santa_me', { p_token: giftee.token });
  assert.equal(gm.unread, 1);
  const th = await call('santa_threads', { p_token: giftee.token });
  assert.equal(th.from.length, 1);
  assert.equal(th.from[0].mine, false);
  assert.equal(th.from_unread, 1);
  assert.ok(!JSON.stringify(th).includes('Mateo'), 'santa name leaked');
  assert.equal((await call('santa_me', { p_token: giftee.token })).unread, 0);
  await call('santa_send_message', { p_token: giftee.token, p_thread: 'from', p_body: 'Medium' });
  const mt = await call('santa_threads', { p_token: tok('Mateo') });
  assert.deepEqual(mt.to.map(m => [m.mine, m.body]), [[true, 'What size?'], [false, 'Medium']]);
  await fails(call('santa_send_message', { p_token: tok('Mateo'), p_thread: 'to', p_body: '  ' }), 'message_required');
  await fails(call('santa_send_message', { p_token: tok('Mateo'), p_thread: 'to', p_body: 'm'.repeat(1001) }), 'message_too_long');
  await fails(call('santa_send_message', { p_token: tok('Mateo'), p_thread: 'sideways', p_body: 'x' }), 'bad_thread');
  // a third person sees neither message
  const other = st.people.find(p => p.id !== giftee.id && p.name !== 'Mateo');
  const ot = await call('santa_threads', { p_token: other.token });
  assert.ok(!JSON.stringify(ot).includes('What size?'));
});

await t('before the draw: phase before, messages closed', async () => {
  const s3 = await freshDb();
  const ps = (await s3.call('santa_org_add_person', { p_otoken: s3.otoken, p_name: 'Solo' })).people;
  const me = await s3.call('santa_me', { p_token: ps[0].token });
  assert.equal(me.phase, 'before');
  assert.equal((await s3.call('santa_threads', { p_token: ps[0].token })).open, false);
  await fails(s3.call('santa_reveal', { p_token: ps[0].token }), 'not_drawn');
});

await t('reset.sql wipes data and issues a new organizer link', async () => {
  const r = await db.exec(fs.readFileSync(new URL('../db/reset.sql', import.meta.url), 'utf8'));
  const nl = r.at(-1).rows[0].organizer_link;
  assert.match(nl, /#o\/[0-9a-f]{64}$/);
  await fails(call('santa_org_state', { p_otoken: otoken }), 'bad_link');
  await fails(call('santa_me', { p_token: tok('Mateo') }), 'bad_link');
  const s = await call('santa_org_state', { p_otoken: nl.split('#o/')[1] });
  assert.equal(s.people.length, 0);
});

console.log(`\n${passed} checks passed`);
