// Downloads that survive a weak connection: a stalled or broken file is fetched again instead of stopping the game.
window.GRAB = async (url, onBytes) => {
  for (let n = 0; ; n++) {
    let got = 0, timer; const ctl = window.AbortController ? new AbortController() : null, watch = () => { clearTimeout(timer); timer = setTimeout(() => ctl?.abort(), window.FOG_STALL || 20000); };
    try {
      watch(); const r = await fetch(url + '?v=' + window.FOG_V, { signal: ctl?.signal, cache: n > 2 ? 'reload' : 'default' }); if (!r.ok) throw Error(url + ' ' + r.status); let o;
      if (r.body?.getReader) { const rd = r.body.getReader(), L = []; for (;;) { const { done, value } = await rd.read(); if (done) break; watch(); L.push(value); got += value.length; onBytes?.(value.length); } o = new Uint8Array(got); let k = 0; for (const a of L) { o.set(a, k); k += a.length; } } else { o = new Uint8Array(await r.arrayBuffer()); onBytes?.(o.length); }
      clearTimeout(timer); return o;
    } catch (e) { clearTimeout(timer); if (got) onBytes?.(-got); if (n >= 9) { const x = Error('download ' + url); x.net = true; throw x; } dispatchEvent(new Event('fog-weak')); await new Promise(f => setTimeout(f, Math.min(8000, 700 * 1.6 ** n))); }
  }
};
// Older phones cannot unpack pictures directly, so they get the classic way.
window.openPic = blob => { const old = () => new Promise((ok, no) => { const i = new Image(), u = URL.createObjectURL(blob); i.onload = () => { ok(i); URL.revokeObjectURL(u); }; i.onerror = no; i.src = u; }); return window.createImageBitmap ? createImageBitmap(blob).catch(old) : old(); };
// Two phones, one link. The part after # is the private room code. The phones talk directly to each other;
// a public matchmaking server only helps them find one another. Everything is saved on both phones.
(() => {
  const COLS = ['players', 'led', 'flags', 'builds', 'chat'], okPath = p => typeof p === 'string' && COLS.includes(p.split('/')[0]) && /^[a-z]+\/[A-Za-z0-9_-]{1,60}$/.test(p) && !/\/(__proto__|constructor|prototype)$/.test(p);
  const store = { get(k) { try { return JSON.parse(localStorage[k]); } catch { return null; } }, set(k, v) { try { localStorage[k] = JSON.stringify(v); } catch {} } };
  const rnd = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
  const fromLink = (location.hash.slice(1).match(/^[a-z0-9]{12,40}$/) || [])[0], room = fromLink || store.get('fog:last') || rnd(16);
  store.set('fog:last', room); if (location.hash !== '#' + room) history.replaceState(null, '', '#' + room);
  addEventListener('hashchange', () => { if (location.hash !== '#' + room) location.reload(); });
  const KEY = 'fog:' + room, box = store.get(KEY) || {}, uid = box.uid ||= 'p' + rnd(14), docs = new Map(Object.entries(box.docs || {}).filter(([p]) => okPath(p)));
  let saveT = 0; const flush = () => { clearTimeout(saveT); saveT = 0; box.docs = Object.fromEntries(docs); store.set(KEY, box); }, save = () => { saveT ||= setTimeout(flush, 400); };
  const subs = [], fire = c => { for (const [k, f] of subs) if (k === c) f({ metadata: { fromCache: false }, docs: [...docs].filter(([p, d]) => p.startsWith(c + '/') && d.v !== null).map(([p, d]) => ({ id: p.split('/')[1], exists: true, data: () => d.v })) }); };
  let peer = null, conn = null, slot = 'a', heard = 0, mine = {}, theirs = null, theirId = null, tries = 0, retry = 0, since = 0; const hs = [];
  const live = () => !!(conn && theirId), send = m => { if (conn?.open) try { conn.send(JSON.stringify(m)); } catch {} };
  const write = (p, v) => { if (!okPath(p)) return; const d = { v: v === null ? null : JSON.parse(JSON.stringify(v)), t: Math.max(Date.now(), (docs.get(p)?.t || 0) + 1) }; docs.set(p, d); save(); send({ d: [[p, d.v, d.t]] }); fire(p.split('/')[0]); };
  const people = () => ({ peers: [{ peer: uid, by: uid, sameTab: true, isMe: true, presence: mine, updatedAt: Date.now() }, ...(live() && theirs ? [{ peer: theirId, by: theirId, sameTab: false, isMe: false, presence: theirs, updatedAt: heard }] : [])] }), crowd = () => hs.forEach(h => h(people()));
  function got(c, raw) {
    if (typeof raw !== 'string' || raw.length > 4e6) return; let m; try { m = JSON.parse(raw); } catch { return; } if (!m || typeof m !== 'object') return;
    if (m.hi) { if (typeof m.hi !== 'string' || !/^p[a-z0-9]{14}$/.test(m.hi) || m.hi === uid) return c.close(); if (live() && conn !== c && theirId !== m.hi && Date.now() - heard < 9000) return c.close(); if (conn && conn !== c) { const o = conn; conn = c; o.close(); } conn = c; theirId = m.hi; heard = Date.now(); tries = 0; if (!c.said) { c.said = 1; send({ hi: uid }); } send({ d: [...docs].map(([p, d]) => [p, d.v, d.t]) }); send({ p: mine }); }
    if (c !== conn) return; heard = Date.now();
    if (Array.isArray(m.d)) { const hit = new Set; for (const q of m.d) { if (!Array.isArray(q)) continue; const [p, v, t] = q; if (!okPath(p) || !Number.isFinite(t) || (v !== null && typeof v !== 'object') || (docs.get(p)?.t || 0) >= t) continue; docs.set(p, { v, t }); hit.add(p.split('/')[0]); } if (hit.size) { save(); hit.forEach(fire); } }
    if (m.p && typeof m.p === 'object') { theirs = m.p; crowd(); }
  }
  function lost(c) { if (c !== conn) return; conn = null; theirId = theirs = null; crowd(); if (slot === 'b') again('a', 600); else since = Date.now(); }
  function hold(c) { c.on('open', () => { c.said = 1; try { c.send(JSON.stringify({ hi: uid })); } catch {} }); c.on('data', m => got(c, m)); c.on('close', () => lost(c)); c.on('error', () => lost(c)); }
  function again(s, ms) { clearTimeout(retry); retry = setTimeout(() => join(s), ms); }
  function join(s) {
    clearTimeout(retry); if (live()) return; const old = peer; peer = null; conn = null; try { old?.destroy(); } catch {} slot = s; since = Date.now();
    const P = peer = new Peer(`fogbound-${room}-${s}`, window.FOG_PEER || {}), wait = () => Math.min(15000, 1500 * 1.5 ** tries++) + Math.random() * 1200;
    P.on('open', () => { if (P !== peer) return; if (s === 'b') { const c = conn = P.connect(`fogbound-${room}-a`, { reliable: true }); hold(c); retry = setTimeout(() => { if (P === peer && !live()) again('a', 0); }, 14000); } });
    P.on('connection', c => P === peer ? hold(c) : c.close());
    P.on('error', e => { if (P !== peer || live()) return; P.failed = 1; if (e.type === 'unavailable-id') again(s === 'a' ? 'b' : 'a', s === 'a' ? 100 : wait()); else if (e.type === 'peer-unavailable') again('a', 200 + Math.random() * 900); else again('a', wait()); });
    P.on('disconnected', () => { if (P === peer && !P.destroyed && !P.failed) { if (live()) setTimeout(() => { if (P === peer && P.disconnected && !P.destroyed) try { P.reconnect(); } catch {} }, 3000); else again('a', wait()); } });
  }
  setInterval(() => { if (live()) { send({ k: 1 }); if (Date.now() - heard > 12000) { const c = conn; lost(c); try { c.close(); } catch {} } } else if (slot === 'a' && Date.now() - since > 40000 + Math.random() * 9000) join('a'); }, 3000);
  addEventListener('pagehide', () => { flush(); try { peer?.destroy(); } catch {} }); addEventListener('pageshow', e => { if (e.persisted) { conn = null; theirId = null; join('a'); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); else if (!live() || Date.now() - heard > 9000) { if (conn) lost(conn); tries = 0; join('a'); } }); addEventListener('online', () => { tries = 0; join('a'); });
  const db = { doc: p => ({ set: async v => write(p, v), delete: async () => write(p, null) }), collection: c => ({ onSnapshot(f) { subs.push([c, f]); setTimeout(() => fire(c), 0); return () => {}; } }) };
  const api = { db, user: { id: async () => uid, can: async () => true }, room: { presence: async p => { mine = { ...mine, ...p }; send({ p: mine }); }, onPeers(h) { hs.push(h); setTimeout(crowd, 0); } } };
  window.claude = { use: async n => api[n] || null }; window.FOG_LINK = () => location.href; if (window.FOG_TEST) window.FOG_NET = () => ({ live: live(), slot, room, uid }); if (window.Peer) join('a');
})();
