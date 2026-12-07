// Family Secret Santa: router and views. All user-supplied text goes through esc() or textContent.
(() => {
  const API = window.SantaAPI;
  const $ = id => document.getElementById(id);
  const app = $('app'), nav = $('nav'), top = $('top'), sheet = $('sheet'), dlg = $('dlg'), toastEl = $('toast');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const money = n => '$' + n;
  const fmtDate = d => {
    if (!d) return null;
    const [y, m, dd] = d.split('-').map(Number);
    return new Date(y, m - 1, dd).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  };
  const safeUrl = u => (/^https?:\/\//i.test(u || '') ? u : null);
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('santa-remember') || 'null'); } catch (e) { return null; } },
    set(v) { try { localStorage.setItem('santa-remember', JSON.stringify(v)); } catch (e) { /* private mode */ } },
    clear() { try { localStorage.removeItem('santa-remember'); } catch (e) { /* ignore */ } },
  };

  // Copy from project/03-content (site-wide.md and page files)
  const ERR = {
    network: 'Something went wrong saving that. Check your connection and try again.',
    server: 'Something went wrong on our end. Try again in a minute.',
    locked: 'The draw is locked because people have revealed their person. Changing it now would spoil it.',
    too_few: 'Add at least 3 people to draw names.',
    impossible: "These 'keep apart' rules make a fair draw impossible. Try removing one.",
    name_required: 'Please fill this in.',
    item_name_required: 'Please fill this in.',
    name_too_long: "That's a bit long. Keep it under 40 characters.",
    item_name_too_long: "That's a bit long. Keep it under 120 characters.",
    notes_too_long: "That's a bit long. Keep it under 500 characters.",
    message_required: 'Please fill this in.',
    message_too_long: "That's a bit long. Keep it under 1,000 characters.",
    name_taken: 'Someone already has that name. Add an initial, like "Ana R."',
    bad_url: 'Links need to start with http:// or https://',
    bad_price: 'Use a number, like 25.',
    same_person: 'Pick two different people.',
    too_many: "That's the limit for now.",
    not_found: "We couldn't find that. It may have been removed.",
    not_revealed: 'Reveal your person first.',
    no_santa_message: "Your Santa hasn't asked anything yet.",
    not_drawn: "The names haven't been drawn yet.",
  };
  const errText = e => ERR[e && e.code] || ERR.server;

  let tt;
  function toast(m, { undo, bad } = {}) {
    toastEl.innerHTML = esc(m) + (undo ? ' <button type="button" id="undo">Undo</button>' : '');
    toastEl.classList.toggle('bad', !!bad);
    toastEl.hidden = false;
    clearTimeout(tt);
    tt = setTimeout(() => { toastEl.hidden = true; }, undo ? 5000 : 4000);
    if (undo) $('undo').onclick = () => { toastEl.hidden = true; undo(); };
  }

  // ---------- routing ----------
  // #p/<token>[/my-list | /family[/<id>] | /messages[/to|/from]]   #o/<organizer token>
  function parse() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (!h) return { kind: 'welcome' };
    const parts = h.split('/');
    if (parts[0] === 'p' && /^[0-9a-f]{32}$/.test(parts[1] || '')) {
      const view = parts[2] || 'santa';
      if (view === 'family' && parts[3]) return { kind: 'p', token: parts[1], view: 'person', id: parts[3] };
      if (['santa', 'my-list', 'family', 'messages'].includes(view)) return { kind: 'p', token: parts[1], view, tab: parts[3] };
    }
    if (parts[0] === 'o' && /^[0-9a-f]{64}$/.test(parts[1] || '')) return { kind: 'o', token: parts[1] };
    return { kind: 'bad' };
  }

  const icons = {
    gift: '<path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-2-4-6-3-5 0M12 7c2-4 6-3 5 0"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
    ppl: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 010 6M21 20c0-2-1-4-4-5"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  };
  const TABS = [['santa', '', 'My Santa', 'gift'], ['my-list', '/my-list', 'My list', 'list'], ['family', '/family', 'Family', 'ppl'], ['messages', '/messages', 'Messages', 'chat']];

  function chrome(r, me) {
    if (r.kind === 'p' && me) {
      const on = r.view === 'person' ? 'family' : r.view;
      const base = '#p/' + r.token;
      const badge = me.unread && me.phase !== 'before' ? ` <span class="badge"><span class="sr">, </span>${me.unread}<span class="sr"> unread</span></span>` : '';
      nav.innerHTML = TABS.map(([v, path, label, ic]) => `<a href="${base}${path}" ${v === on ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${icons[ic]}</svg><span>${label}${v === 'messages' ? badge : ''}</span></a>`).join('');
      top.innerHTML = `<span class="brand"><img src="img/logo-icon-bare-on-dark.svg" alt="">Family Secret Santa</span><nav aria-label="Main">${TABS.map(([v, path, label]) => `<a href="${base}${path}" ${v === on ? 'aria-current="page"' : ''}>${label}${v === 'messages' ? badge : ''}</a>`).join('')}</nav>`;
      nav.hidden = false; top.hidden = false;
    } else if (r.kind === 'o' && me) {
      top.innerHTML = `<span class="brand"><img src="img/logo-icon-bare-on-dark.svg" alt="">Organizer</span><span class="small">${me.revealed} of ${me.people.length} revealed</span>`;
      nav.hidden = true; top.hidden = false;
    } else {
      nav.hidden = true; top.hidden = true; nav.innerHTML = ''; top.innerHTML = '';
    }
    app.classList.toggle('wide', r.kind === 'o');
    app.classList.toggle('bare', r.kind !== 'p');
  }

  const TITLES = { santa: 'Your Secret Santa', 'my-list': 'My wishlist · Secret Santa', family: 'Family wishlists · Secret Santa', messages: 'Messages · Secret Santa' };

  // ---------- views ----------
  function viewWelcome() {
    const r = store.get();
    document.title = 'Family Secret Santa';
    const known = r && /^[0-9a-f]{32}$/.test(r.token);
    // Home-screen apps on iPhone keep their own storage, so go straight to the remembered person there.
    if (known && matchMedia('(display-mode: standalone)').matches) { location.replace('#p/' + r.token); return; }
    const cont = known
      ? `<a class="btn" href="#p/${r.token}">Continue as ${esc(r.name)}</a><button class="lnk" type="button" id="forget">Not you? Forget this device</button>`
      : `<form id="pastef" novalidate><div class="field" id="f-link"><label for="in-link">Paste your link</label><input id="in-link" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="The link from your text message"></div><button class="btn" type="submit">Open my page</button></form>
        <p class="small">Don't have your link? Ask the organizer to send it again.</p>`;
    app.innerHTML = `<div class="center"><img class="gift" src="img/illustration-gift.svg" alt=""><h1>Family Secret Santa</h1>
      <p class="sub">This is our family's private gift exchange. Everyone gets their own link to draw a name and share a wishlist.</p>${cont}
      <p class="foot">This site only stores first names, wishlist ideas and Secret Santa messages for our family exchange. No ads, no tracking.<br>Made for our family 🎄 · Lost your link? Ask the organizer.</p></div>`;
    if ($('forget')) $('forget').onclick = () => { store.clear(); render(); };
    if ($('pastef')) $('pastef').onsubmit = e => {
      e.preventDefault();
      const m = $('in-link').value.trim().toLowerCase().match(/(?:^|#)(p\/[0-9a-f]{32}|o\/[0-9a-f]{64})(?![0-9a-f])/);
      const f = $('f-link'); f.querySelector('.err')?.remove();
      if (m) { f.classList.remove('bad'); location.hash = m[1]; return; }
      f.classList.add('bad'); $('in-link').setAttribute('aria-describedby', 'link-err');
      f.insertAdjacentHTML('beforeend', '<p class="err" id="link-err">That doesn\'t look like a Secret Santa link. Copy the whole link from the text the organizer sent you.</p>');
      $('in-link').focus();
    };
  }

  function viewBad() {
    document.title = 'Link not found · Family Secret Santa';
    app.innerHTML = `<div class="center"><h1>We can't find that link</h1><p class="sub">It may have been cut off when it was copied. Try tapping the link in your original message again.</p><p class="small">Still stuck? Ask the organizer to send your link again. They can copy it from their page in a few seconds.</p></div>`;
  }

  function viewServerError() {
    document.title = 'Family Secret Santa';
    app.innerHTML = `<div class="center"><h1>Oops, the elves tripped.</h1><p class="sub">Something went wrong on our end. Try again in a minute.</p><button class="btn sec inline" type="button" id="retry">Try again</button></div>`;
    $('retry').onclick = () => render();
  }

  const shown = new Set(); // tokens whose revealed name is showing this visit
  let swingNext = false;

  function viewSanta(r, me) {
    document.title = TITLES.santa;
    const base = '#p/' + r.token;
    if (me.phase === 'before') {
      app.innerHTML = `<h1 class="hi">Hi ${esc(me.name)} 👋</h1><div class="stage"><div class="tag"><p class="for">Your person will appear here</p><p class="nm hid" aria-hidden="true">· · ·</p></div></div>
        <p class="sub" style="margin-top:var(--s-4)">The names haven't been drawn yet. You'll be able to see your person here once the organizer runs the draw.</p>
        <p>In the meantime, start your wishlist so your Santa has ideas.</p><a class="btn" href="${base}/my-list">Start my wishlist</a>`;
      return;
    }
    if (me.phase === 'ready') {
      app.innerHTML = `<h1 class="hi">Hi ${esc(me.name)}, the names are in</h1><div class="stage"><div class="tag"><p class="for">You're the Secret Santa for</p><p class="nm hid"><span aria-hidden="true">? ? ?</span><span class="sr">hidden until you reveal</span></p></div></div>
        <p class="sub" style="margin-top:var(--s-4)">Make sure nobody's looking over your shoulder.</p><button class="btn" type="button" id="reveal">Reveal my person</button>`;
      $('reveal').onclick = async e => {
        e.target.disabled = true;
        try { await API.reveal(r.token); shown.add(r.token); swingNext = true; render(); }
        catch (err) { e.target.disabled = false; toast(errText(err), { bad: true }); }
      };
      return;
    }
    const g = me.giftee, vis = shown.has(r.token), n = me.items;
    const swing = swingNext; swingNext = false;
    app.innerHTML = `<h1 class="hi">Hi ${esc(me.name)}</h1>
      <div class="stage"><div class="tag ${swing ? 'swing' : ''}"><p class="for">You're the Secret Santa for</p><p class="nm ${vis ? '' : 'hid'}" aria-live="polite">${vis ? esc(g.name) : '<span aria-hidden="true">• • • •</span><span class="sr">name hidden</span>'}</p></div></div>
      <div class="toggle"><button class="lnk" type="button" id="hide">${vis ? 'Hide' : 'Tap to show'}</button></div>
      <div class="facts"><div class="card"><span>Spend up to</span><b>${me.budget != null ? money(me.budget) : 'To be decided'}</b></div><div class="card"><span>Gift exchange</span><b>${esc(fmtDate(me.date) || 'To be decided')}</b></div></div>
      <a class="btn" href="${base}/family/${g.id}">See ${vis ? esc(g.name) + "'s" : 'their'} wishlist</a>
      <ul class="rows">
        <li><a href="${base}/messages/to"><span>Ask ${vis ? esc(g.name) : 'your person'} a question<small>They won't know it's you</small></span><span class="chev" aria-hidden="true">›</span></a></li>
        <li><a href="${base}/my-list"><span>My wishlist (${plural(n, 'idea')})${n < 3 ? "<small>Add a few ideas so your Santa isn't guessing.</small>" : ''}</span><span class="chev" aria-hidden="true">›</span></a></li>
        ${me.unread ? `<li><a href="${base}/messages"><span>You have ${me.unread === 1 ? '1 new message' : me.unread + ' new messages'}</span><span class="chev" aria-hidden="true">›</span></a></li>` : ''}
        <li><a href="${base}/family"><span>Everyone's wishlists</span><span class="chev" aria-hidden="true">›</span></a></li>
      </ul>
      <p class="secret small">Keep it secret! Don't tell anyone who you got.</p>`;
    $('hide').onclick = () => { vis ? shown.delete(r.token) : shown.add(r.token); render().then(() => $('hide') && $('hide').focus()); };
  }

  const itemHTML = (it, own) => {
    const url = safeUrl(it.url);
    return `<div class="card item"><h3>${esc(it.name)}${it.price != null ? ` <span class="price">about ${money(it.price)}</span>` : ''}</h3>${it.notes ? `<p>${esc(it.notes)}</p>` : ''}
      <div class="acts">${url ? `<a class="lnk" href="${esc(url)}" target="_blank" rel="noopener noreferrer">View item<span class="sr"> ${esc(it.name)} (opens in new tab)</span></a>` : ''}${own ? `<button class="lnk" type="button" data-edit="${esc(it.id)}">Edit<span class="sr"> ${esc(it.name)}</span></button>` : ''}</div></div>`;
  };

  async function viewMyList(r, me) {
    document.title = TITLES['my-list'];
    const w = await API.wishlist(r.token, me.id);
    const L = w.items;
    app.innerHTML = `<h1>My wishlist</h1><p class="sub">Everyone in the family can see this list, but nobody can see who's buying from it.</p>
      <button class="btn" type="button" id="add">Add an idea</button>
      ${L.length ? L.map(it => itemHTML(it, true)).join('') + (L.length >= 3 ? '<p class="secret small">Nice list! Your Santa thanks you.</p>' : '')
        : `<div class="empty"><p>Your list is empty. Add a few things you'd love. Big, small, or "surprise me" all count.</p><p class="small">"Cozy socks, size 9" · "A book by Isabel Allende" · "Coffee beans, dark roast"</p></div>`}
      <p><a class="back" href="#p/${r.token}">Back to my Santa page</a></p>`;
    $('add').onclick = () => openItemSheet(r, null);
    app.querySelectorAll('[data-edit]').forEach(b => { b.onclick = () => openItemSheet(r, L.find(x => x.id === b.dataset.edit)); });
  }

  function openItemSheet(r, it) {
    const editing = !!it;
    it = it || { name: '', url: '', price: '', notes: '' };
    const opener = document.activeElement;
    sheet.innerHTML = `<div class="pan" role="dialog" aria-modal="true" aria-labelledby="sh"><h2 id="sh">${editing ? 'Edit idea' : 'Add an idea'}</h2><form id="itemf" novalidate>
      <div class="field" id="f-name"><label for="in-name">What is it?</label><input id="in-name" maxlength="120" placeholder="e.g. Warm gloves" value="${esc(it.name)}" autocomplete="off"></div>
      <div class="field" id="f-url"><label for="in-url">Link (optional)</label><input id="in-url" inputmode="url" placeholder="Paste a link to a store page" value="${esc(it.url || '')}" autocomplete="off"></div>
      <div class="field" id="f-price"><label for="in-price">About how much? (optional)</label><input id="in-price" inputmode="decimal" placeholder="e.g. 25" value="${esc(it.price ?? '')}" autocomplete="off"></div>
      <div class="field" id="f-notes"><label for="in-notes">Details (optional)</label><textarea id="in-notes" maxlength="500" placeholder='Size, color, "any brand is fine"…'>${esc(it.notes || '')}</textarea></div>
      <div class="btnrow"><button class="btn sec" type="button" id="cancel">Cancel</button><button class="btn" type="submit" id="save">Save</button></div>
      ${editing ? '<button class="lnk" type="button" id="del">Remove</button>' : ''}</form></div>`;
    sheet.hidden = false;
    $('in-name').focus();
    const close = () => { sheet.hidden = true; sheet.innerHTML = ''; if (opener && document.contains(opener)) opener.focus(); };
    $('cancel').onclick = close;
    sheet.onclick = e => { if (e.target === sheet) close(); };
    sheet.onkeydown = e => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') { // keep focus inside the sheet
        const f = [...sheet.querySelectorAll('input,textarea,button')];
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
        else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
      }
    };
    const setErr = (k, m) => {
      const f = $('f-' + k); f.classList.toggle('bad', !!m);
      const inp = f.querySelector('input,textarea');
      f.querySelector('.err')?.remove();
      if (m) { f.insertAdjacentHTML('beforeend', `<p class="err" id="e-${k}">${esc(m)}</p>`); inp.setAttribute('aria-describedby', 'e-' + k); inp.setAttribute('aria-invalid', 'true'); }
      else { inp.removeAttribute('aria-describedby'); inp.removeAttribute('aria-invalid'); }
      return !m;
    };
    if (editing) $('del').onclick = async () => {
      try {
        const gone = await API.deleteItem(r.token, it.id);
        close(); await render();
        toast('Removed.', { undo: async () => { try { await API.addItem(r.token, gone); await render(); } catch (e) { toast(errText(e), { bad: true }); } } });
      } catch (e) { toast(errText(e), { bad: true }); }
    };
    $('itemf').onsubmit = async e => {
      e.preventDefault();
      const v = k => $('in-' + k).value.trim();
      // be forgiving: "www.store.com/thing" becomes "https://www.store.com/thing"
      if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(v('url'))) $('in-url').value = 'https://' + v('url');
      const priceRaw = v('price').replace(/[$,\s]/g, '');
      const price = priceRaw === '' ? null : Math.round(Number(priceRaw));
      let ok = setErr('name', v('name') ? '' : ERR.item_name_required);
      ok = setErr('url', v('url') && !/^https?:\/\/\S+$/i.test(v('url')) ? ERR.bad_url : '') && ok;
      ok = setErr('price', priceRaw !== '' && (!Number.isFinite(Number(priceRaw)) || price < 0 || price > 100000) ? ERR.bad_price : '') && ok;
      if (!ok) { sheet.querySelector('[aria-invalid=true]')?.focus(); return; }
      const rec = { name: v('name'), url: v('url') || null, price, notes: v('notes') || null };
      $('save').disabled = true;
      try {
        if (editing) await API.updateItem(r.token, it.id, rec); else await API.addItem(r.token, rec);
        close(); await render(); toast(editing ? 'Saved.' : 'Added to your list.');
      } catch (err) {
        $('save').disabled = false;
        const map = { item_name_required: 'name', item_name_too_long: 'name', bad_url: 'url', bad_price: 'price', notes_too_long: 'notes' };
        if (map[err.code]) setErr(map[err.code], errText(err)); else toast(errText(err), { bad: true });
      }
    };
  }

  async function viewFamily(r) {
    document.title = TITLES.family;
    const ppl = await API.people(r.token);
    app.innerHTML = `<h1>Everyone's wishlists</h1><p class="sub">Handy for your Secret Santa gift and any other presents.</p>
      ${ppl.length ? `<ul class="rows">${ppl.map(p => `<li><a href="#p/${r.token}/family/${esc(p.id)}"><span class="tag mini">${esc(p.name)}</span><span class="small">${p.items ? plural(p.items, 'idea') : 'No ideas yet'} <span aria-hidden="true">›</span></span></a></li>`).join('')}</ul>`
        : '<div class="empty"><p>No one else is in the exchange yet.</p></div>'}
      ${ppl.length && ppl.every(p => !p.items) ? `<p class="small" style="margin-top:var(--s-4)">No one has added ideas yet. <a href="#p/${r.token}/my-list">Be the first!</a></p>` : ''}`;
  }

  async function viewPerson(r, me) {
    if (!/^[0-9a-f-]{36}$/.test(r.id)) throw new API.ApiError('not_found');
    const w = await API.wishlist(r.token, r.id);
    if (w.mine) { location.replace(`#p/${r.token}/my-list`); return; }
    document.title = `${w.name}'s wishlist · Secret Santa`;
    // While the name is hidden on My Santa, don't mark this list as theirs.
    const L = w.items, nm = esc(w.name), mine = w.is_my_giftee && shown.has(r.token);
    app.innerHTML = `<a class="lnk" href="#p/${r.token}/family">‹ All wishlists</a><div><span class="tag head"><h1>${nm}'s wishlist</h1></span></div>
      <p class="small" style="margin:0 0 var(--s-2)">${L.length ? plural(L.length, 'idea') : ''}</p>
      ${mine && L.length ? `<div class="ask"><p>Not sure about size or color? Ask ${nm}. They won't see your name.</p><a class="btn sec" href="#p/${r.token}/messages/to">Ask ${nm} a question</a></div>` : ''}
      ${L.length ? L.map(it => itemHTML(it, false)).join('') : `<div class="empty"><p>${nm} hasn't added any ideas yet.</p>${mine ? `<p>Send them a nudge? They won't know it's from you.</p><a class="btn sec" href="#p/${r.token}/messages/to">Send a nudge</a>` : ''}</div>`}`;
  }

  async function viewMessages(r, me) {
    document.title = TITLES.messages;
    const th = await API.threads(r.token);
    if (!th.open) { app.innerHTML = `<h1>Messages</h1><p class="sub">Messages open once names are drawn.</p>`; return; }
    let tab = r.tab === 'to' || r.tab === 'from' ? r.tab : (th.from_unread && !th.to_unread ? 'from' : th.revealed ? 'to' : 'from');
    // While the name is hidden on My Santa, call them "your person" here too.
    const g = th.giftee, gn = g && shown.has(r.token) ? esc(g) : null;
    const draw = () => {
      const to = tab === 'to', T = to ? th.to : th.from;
      const canSend = to ? th.revealed : th.can_reply;
      app.innerHTML = `<h1>Messages</h1>
        <div class="tabs" role="tablist" aria-label="Conversations"><button role="tab" type="button" id="tab-to" aria-selected="${to}" aria-controls="panel">${gn ? 'To ' + gn : 'To my person'}${th.to_unread ? ` <span class="badge">${th.to_unread}</span>` : ''}</button><button role="tab" type="button" id="tab-from" aria-selected="${!to}" aria-controls="panel">From my Santa${th.from_unread ? ` <span class="badge">${th.from_unread}</span>` : ''}</button></div>
        <div id="panel" role="tabpanel">
        <p class="small">${to ? (g ? `${gn || 'Your person'} will see this as from "Your Secret Santa." Your name stays hidden.` : 'Reveal your person first, then you can ask them questions here.') : "Your Secret Santa can send you questions here. Reply and they'll see your answer."}</p>
        <div class="thread">${T.length ? T.map(m => `<div class="bub ${m.mine ? 'me' : ''}"><small>${m.mine ? 'You' : to ? (gn || 'Your person') : 'Your Secret Santa'}</small>${esc(m.body)}</div>`).join('')
          : `<p class="empty">${to ? (g ? `No messages yet. Ask ${gn || 'your person'} anything!` : '') : "Your Santa hasn't asked anything yet."}</p>`}</div>
        ${canSend ? `<form class="compose" id="send"><div class="field"><label for="msg" class="sr">Message</label><textarea id="msg" maxlength="1000" rows="2" placeholder="${to ? 'Ask about sizes, colors, allergies…' : 'Write a reply…'}"></textarea></div><button class="btn inline" type="submit" id="sendb">Send</button></form>
        <p class="small">They'll see it next time they open their link.</p>` : ''}</div>`;
      // keep the open tab in the address so a refresh stays on it (replaceState doesn't trigger hashchange)
      const pick = t => { tab = t; history.replaceState(null, '', `#p/${r.token}/messages/${t}`); draw(); $('tab-' + t).focus(); };
      $('tab-to').onclick = () => pick('to');
      $('tab-from').onclick = () => pick('from');
      const tl = app.querySelector('[role=tablist]');
      tl.onkeydown = e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') pick(tab === 'to' ? 'from' : 'to'); };
      if ($('send')) $('send').onsubmit = async e => {
        e.preventDefault();
        const body = $('msg').value.trim();
        if (!body) { toast(ERR.message_required, { bad: true }); return; }
        $('sendb').disabled = true;
        try { await API.send(r.token, tab, body); const h = `#p/${r.token}/messages/${tab}`; if (location.hash !== h) location.hash = h; else await render(); toast('Sent.'); }
        catch (err) { $('sendb').disabled = false; toast(errText(err), { bad: true }); }
      };
    };
    draw();
  }

  // ---------- organizer ----------
  async function viewOrganizer(r, st) {
    document.title = 'Organizer · Secret Santa';
    const n = st.people.length, rv = st.revealed, locked = rv > 0;
    const base = location.origin + location.pathname;
    const opts = st.people.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    app.innerHTML = `<h1>Organizer</h1><p class="sub">Set things up, run the draw, and send everyone their link. You'll never see who drew whom, so you can play too.</p>
      <div class="ogrid">
      <section class="step" aria-labelledby="h1s"><h2 id="h1s">Who's in? <i>${plural(n, 'person').replace('persons', 'people')}</i></h2>
        <form class="addrow" id="addp"><div class="field"><label for="pn" class="sr">First name</label><input id="pn" placeholder="First name" maxlength="40" autocomplete="off" ${locked ? 'disabled' : ''}></div><button class="btn inline" type="submit" ${locked ? 'disabled' : ''}>Add</button></form>
        <p class="small">Use names everyone will recognize. If two people share a name, add an initial (e.g. "Ana R.").</p>
        ${locked ? '<p class="small">The draw is locked because people have revealed their person, so the list can\'t change now.</p>' : ''}<p class="msg bad" id="pmsg" role="alert"></p>
        <ul class="chips">${st.people.map(p => `<li><span>${esc(p.name)}</span>${locked ? '' : `<button class="lnk" type="button" data-rm="${esc(p.id)}">Remove<span class="sr"> ${esc(p.name)}</span></button>`}</li>`).join('')}</ul></section>
      <div>
      <section class="step" aria-labelledby="h2s"><h2 id="h2s">Who shouldn't draw each other?</h2><p class="small">Usually couples. They won't be matched in either direction.</p>
        <ul class="chips">${st.exclusions.map(x => `<li><span>${esc(x.a_name)} &amp; ${esc(x.b_name)}</span>${locked ? '' : `<button class="lnk" type="button" data-ra="${esc(x.a)}" data-rb="${esc(x.b)}">Remove<span class="sr"> ${esc(x.a_name)} and ${esc(x.b_name)}</span></button>`}</li>`).join('')}</ul>
        ${!locked && n >= 2 ? `<form class="pair" id="apart" style="margin-top:var(--s-3)"><div class="field" style="margin:0"><label for="a1">Person</label><select id="a1">${opts}</select></div><div class="field" style="margin:0"><label for="a2">and</label><select id="a2">${opts}</select></div><button class="btn sec inline" type="submit">Keep apart</button></form>` : ''}
        <p class="msg bad" id="xmsg" role="alert"></p></section>
      <section class="step" aria-labelledby="h3s"><h2 id="h3s">Budget and date</h2><form id="setf"><div class="two"><div class="field"><label for="bud">Spending limit ($)</label><input id="bud" inputmode="numeric" value="${st.budget ?? ''}" placeholder="e.g. 50"></div><div class="field"><label for="dt">Gift exchange date</label><input id="dt" type="date" value="${esc(st.date || '')}"></div></div><button class="btn sec" type="submit">Save</button><p class="msg" id="smsg" role="status"></p></form></section>
      </div>
      <section class="step full" aria-labelledby="h4s"><h2 id="h4s">Draw names</h2>
        ${st.drawn ? `<p class="msg ok" style="margin-top:0">Names drawn! Now send everyone their link.</p>${locked ? `<p class="small">The draw is locked because ${plural(rv, 'person').replace('persons', 'people')} ${rv === 1 ? 'has' : 'have'} revealed their person.</p>` : `<p class="small">You can redo it until someone reveals their person.</p><button class="btn sec" type="button" id="draw">Redo the draw</button>`}`
          : `<p class="small">Ready when everyone's added.</p><button class="btn" type="button" id="draw">Draw names</button>`}
        <p class="msg bad" id="dmsg" role="alert"></p></section>
      <section class="step full" aria-labelledby="h5s"><h2 id="h5s">Send links <i>${rv} of ${n} have revealed their person</i></h2>
        <p class="small">Text each person their own link. Don't post them in a group chat: anyone with a link can see that person's match. Your organizer link is different. Keep it to yourself.</p>
        ${st.drawn ? '' : '<p class="small">Links work before the draw too, so people can start their wishlists.</p>'}
        <ul class="chips">${st.people.map(p => `<li><span>${esc(p.name)} <span class="st ${p.revealed ? 'ok' : ''}">${p.revealed ? 'Revealed ✓' : 'Not yet'}</span></span><button class="lnk" type="button" data-copy="${esc(p.token)}">Copy link<span class="sr"> for ${esc(p.name)}</span></button></li>`).join('')}</ul></section>
      </div>`;
    if ($('a2') && st.people[1]) $('a2').value = st.people[1].id;
    const act = async (fn, msgId) => {
      try { const ns = await fn(); await viewOrganizer(r, ns); chrome(r, ns); return ns; }
      catch (e) { if ($(msgId)) $(msgId).textContent = errText(e); else toast(errText(e), { bad: true }); return null; }
    };
    $('addp').onsubmit = async e => {
      e.preventDefault();
      const v = $('pn').value.trim();
      if (!v) { $('pmsg').textContent = ERR.name_required; $('pn').focus(); return; }
      const wasDrawn = st.drawn;
      if (await act(() => API.orgAddPerson(r.token, v), 'pmsg')) { $('pn').focus(); toast(wasDrawn ? `${v} added. Draw names again when everyone is in.` : `${v} added.`); }
    };
    app.querySelectorAll('[data-rm]').forEach(b => { b.onclick = () => act(() => API.orgRemovePerson(r.token, b.dataset.rm), 'pmsg'); });
    app.querySelectorAll('[data-ra]').forEach(b => { b.onclick = () => act(() => API.orgRemoveExclusion(r.token, b.dataset.ra, b.dataset.rb), 'xmsg'); });
    if ($('apart')) $('apart').onsubmit = e => { e.preventDefault(); act(() => API.orgAddExclusion(r.token, $('a1').value, $('a2').value), 'xmsg'); };
    $('setf').onsubmit = async e => {
      e.preventDefault();
      const raw = $('bud').value.replace(/[$,\s]/g, '');
      if (raw !== '' && !/^\d+$/.test(raw)) { $('smsg').className = 'msg bad'; $('smsg').textContent = ERR.bad_price; return; }
      const ns = await act(() => API.orgSetDetails(r.token, raw === '' ? null : Number(raw), $('dt').value || null), 'smsg');
      if (ns) { $('smsg').className = 'msg ok'; $('smsg').textContent = 'Saved. Everyone will see this on their page.'; }
    };
    if ($('draw')) $('draw').onclick = () => {
      if (n < 3) { $('dmsg').textContent = ERR.too_few; return; }
      const opener = $('draw');
      dlg.innerHTML = `<div class="pan" role="alertdialog" aria-modal="true" aria-labelledby="dh" aria-describedby="dd"><h2 id="dh">Draw names?</h2><p id="dd">${st.drawn ? 'This replaces the current draw.' : `Draw names for ${n} people? You can redo it until someone reveals their person.`}</p><div class="btnrow"><button class="btn sec" type="button" id="dn">Cancel</button><button class="btn" type="button" id="dy">Draw</button></div></div>`;
      dlg.hidden = false; $('dy').focus();
      const close = () => { dlg.hidden = true; dlg.innerHTML = ''; };
      dlg.onkeydown = e => { if (e.key === 'Escape') { close(); opener.focus(); } };
      $('dn').onclick = () => { close(); opener.focus(); };
      $('dy').onclick = async () => { close(); if (await act(() => API.orgDraw(r.token), 'dmsg')) toast('Names drawn! Now send everyone their link.'); };
    };
    app.querySelectorAll('[data-copy]').forEach(b => {
      b.onclick = async () => {
        const link = `${base}#p/${b.dataset.copy}`;
        try { await navigator.clipboard.writeText(link); b.firstChild.textContent = 'Copied!'; }
        catch (e) { window.prompt('Copy this link:', link); }
        setTimeout(() => { b.firstChild.textContent = 'Copy link'; }, 2000);
      };
    });
  }

  // ---------- render ----------
  let seq = 0;
  async function render() {
    const my = ++seq;
    const r = parse();
    sheet.hidden = true; dlg.hidden = true;
    try {
      if (r.kind === 'welcome') { chrome(r); viewWelcome(); return; }
      if (r.kind === 'bad') { chrome(r); viewBad(); return; }
      if (r.kind === 'o') {
        const st = await API.org(r.token);
        if (my !== seq) return;
        chrome(r, st); await viewOrganizer(r, st); return;
      }
      const me = await API.me(r.token);
      if (my !== seq) return;
      store.set({ token: r.token, name: me.name });
      chrome(r, me);
      if (r.view === 'santa') viewSanta(r, me);
      else if (r.view === 'my-list') await viewMyList(r, me);
      else if (r.view === 'family') await viewFamily(r, me);
      else if (r.view === 'person') await viewPerson(r, me);
      else if (r.view === 'messages') { await viewMessages(r, me); if (my === seq) { const m2 = await API.me(r.token); chrome(r, m2); } }
    } catch (e) {
      if (my !== seq) return;
      if (e.code === 'bad_link') {
        const rem = store.get(); if (rem && rem.token === r.token) store.clear();
        chrome({ kind: 'bad' }); viewBad();
      } else if (e.code === 'not_found') { app.innerHTML = `<h1>Not found</h1><p class="sub">${esc(ERR.not_found)}</p><a class="lnk" href="#p/${r.token}/family">‹ All wishlists</a>`; }
      else { chrome({ kind: 'bad' }); viewServerError(); }
    }
  }

  $('skip').onclick = e => { e.preventDefault(); app.focus(); };
  addEventListener('hashchange', () => { toastEl.hidden = true; render().then(() => { scrollTo(0, 0); }); });
  // Home-screen apps (and phone browsers) often resume showing the old screen. When someone comes
  // back after 30+ seconds, load the current page again, unless they're in the middle of writing something.
  let awayAt = 0;
  const busy = () => !sheet.hidden || !dlg.hidden
    || ['msg', 'in-link', 'pn'].some(id => $(id) && $(id).value.trim())
    || (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
  addEventListener('visibilitychange', () => {
    if (document.hidden) { awayAt = Date.now(); return; }
    if (awayAt && Date.now() - awayAt > 30000 && !busy()) render();
    awayAt = 0;
  });
  addEventListener('pageshow', e => { if (e.persisted && !busy()) render(); });
  render();
})();
