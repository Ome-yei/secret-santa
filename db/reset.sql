-- Family Secret Santa: wipe ALL data (people, draw, wishlists, messages) and make a new organizer link.
-- Use once, after testing and before sending real links. Old links (organizer and family) stop working.
-- Paste into Supabase > SQL Editor, click Run, and save the new organizer link it shows.

truncate santa.message, santa.item, santa.assignment, santa.exclusion, santa.person, santa.exchange;

with t as (select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') as tok),
ins as (insert into santa.exchange (admin_hash) select encode(sha256(convert_to(tok, 'UTF8')), 'hex') from t returning 1)
select 'https://ome-yei.github.io/secret-santa/#o/' || tok as organizer_link from t where exists (select 1 from ins);
