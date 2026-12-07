// Thin wrapper over the database functions in db/schema.sql (called through Supabase's REST API).
window.SantaAPI = (() => {
  const { url, key } = window.SANTA_CONFIG;

  class ApiError extends Error {
    constructor(code) { super(code); this.code = code; }
  }

  async function call(fn, args) {
    let res;
    try {
      res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(args),
        cache: 'no-store',
      });
    } catch (e) {
      throw new ApiError('network');
    }
    let body = null;
    try { body = await res.json(); } catch (e) { /* empty body */ }
    if (!res.ok) throw new ApiError((body && body.code === 'P0001' && body.message) || 'server');
    return body;
  }

  const P = token => ({ p_token: token });
  const O = otoken => ({ p_otoken: otoken });
  return {
    ApiError,
    me: t => call('santa_me', P(t)),
    reveal: t => call('santa_reveal', P(t)),
    people: t => call('santa_people', P(t)),
    wishlist: (t, id) => call('santa_wishlist', { ...P(t), p_person: id }),
    addItem: (t, it) => call('santa_add_item', { ...P(t), p_name: it.name, p_url: it.url, p_price: it.price, p_notes: it.notes }),
    updateItem: (t, id, it) => call('santa_update_item', { ...P(t), p_id: id, p_name: it.name, p_url: it.url, p_price: it.price, p_notes: it.notes }),
    deleteItem: (t, id) => call('santa_delete_item', { ...P(t), p_id: id }),
    threads: t => call('santa_threads', P(t)),
    send: (t, thread, body) => call('santa_send_message', { ...P(t), p_thread: thread, p_body: body }),
    org: o => call('santa_org_state', O(o)),
    orgAddPerson: (o, name) => call('santa_org_add_person', { ...O(o), p_name: name }),
    orgRemovePerson: (o, id) => call('santa_org_remove_person', { ...O(o), p_person: id }),
    orgAddExclusion: (o, a, b) => call('santa_org_add_exclusion', { ...O(o), p_a: a, p_b: b }),
    orgRemoveExclusion: (o, a, b) => call('santa_org_remove_exclusion', { ...O(o), p_a: a, p_b: b }),
    orgSetDetails: (o, budget, date) => call('santa_org_set_details', { ...O(o), p_budget: budget, p_date: date }),
    orgDraw: o => call('santa_org_draw', O(o)),
  };
})();
