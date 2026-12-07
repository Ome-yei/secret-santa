// Public connection details. Both values are designed to be public: the database only
// allows the santa_* functions, and each checks a private link token (see db/schema.sql).
// Never put the Supabase secret / service_role key here.
window.SANTA_CONFIG = {
  url: 'https://qeunjcjnbrtuiuoddmcg.supabase.co',
  key: 'sb_publishable_IJ9pkQW0JNLGucVicGzIFA_wwW1Yvkd',
};
// Local development: `npm run dev` serves the same API from a local test database.
if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
  window.SANTA_CONFIG.url = location.origin;
}
