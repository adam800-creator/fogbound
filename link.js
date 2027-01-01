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
// Two phones, one room code. The phones meet through public message relays (everything is encrypted with the room code)
// and move to a direct phone-to-phone line when the network allows it. Everything is saved on both phones.
(() => {
  const COLS = ['players', 'led', 'flags', 'builds', 'chat'], okPath = p => typeof p === 'string' && COLS.includes(p.split('/')[0]) && /^[a-z]+\/[A-Za-z0-9_-]{1,60}$/.test(p) && !/\/(__proto__|constructor|prototype)$/.test(p), okId = s => typeof s === 'string' && /^p[a-z0-9]{14}$/.test(s);
  const store = { get(k) { try { return JSON.parse(localStorage[k]); } catch { return null; } }, set(k, v) { try { localStorage[k] = JSON.stringify(v); } catch {} } };
  const rnd = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join(''), clean = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''), okRoom = s => /^[a-z0-9]{8,40}$/.test(s);
  const inLink = okRoom(clean(location.hash.slice(1))) ? clean(location.hash.slice(1)) : '', last = store.get('fog:last'), room = inLink || last || rnd(8), show = c => (c.toUpperCase().match(/.{1,4}/g) || []).join('-');
  store.set('fog:last', room); if (location.hash !== '#' + room) history.replaceState(null, '', '#' + room);
  addEventListener('hashchange', () => { if (clean(location.hash.slice(1)) !== room) location.reload(); });
  const KEY = 'fog:' + room, box = store.get(KEY) || {}, uid = box.uid ||= 'p' + rnd(14), old = p => { const m = /^flags\/[dcr]_(\d{4}-\d\d-\d\d)_/.exec(p); return !!m && Date.now() - Date.parse(m[1]) > 864e6; }, docs = new Map(Object.entries(box.docs || {}).filter(([p]) => okPath(p) && !old(p)));
  { const c = store.get('fog:carry'); if (c) { if (c.to === room && c.player && !docs.has('players/' + uid)) docs.set('players/' + uid, { v: c.player, t: Date.now() }); store.set('fog:carry', null); } }
  let saveT = 0; const flush = () => { clearTimeout(saveT); saveT = 0; box.docs = Object.fromEntries(docs); store.set(KEY, box); }, save = () => { saveT ||= setTimeout(flush, 400); };
  // Only the two of you live here. If one of you comes back in another browser, that one takes the place of the old one.
  const lives = id => { if (id === uid || id === box.mate) return true; if (box.mate) return false; let b = null, t = -1; for (const [p, d] of docs) if (p.startsWith('players/') && p !== 'players/' + uid && d.v && d.t > t) { t = d.t; b = p.slice(8); } return id === b; };
  const subs = [], fire = c => { for (const [k, f] of subs) if (k === c) f({ metadata: { fromCache: false }, docs: [...docs].filter(([p, d]) => p.startsWith(c + '/') && d.v !== null && (c !== 'players' || lives(p.slice(8)))).map(([p, d]) => ({ id: p.split('/')[1], exists: true, data: () => d.v })) }); };
  let mateId = null, heard = 0, mine = {}, theirs = null, seq = 0, lastQ = 0, lastS = 0, state = 'joining'; const hs = [], looks = [];
  const live = () => !!mateId, people = () => ({ peers: [{ peer: uid, by: uid, sameTab: true, isMe: true, presence: mine, updatedAt: Date.now() }, ...(live() && theirs ? [{ peer: mateId, by: mateId, sameTab: false, isMe: false, presence: theirs, updatedAt: heard }] : [])] }), crowd = () => hs.forEach(h => h(people()));
  const look = () => { const s = live() ? 'live' : nets.some(n => n.up) || peer?.open ? 'waiting' : 'joining'; if (s !== state) { state = s; looks.forEach(f => f(s)); } };

  /* ---------- relays: a very small MQTT client over WebSocket ---------- */
  const RELAYS = window.FOG_RELAYS || ['wss://mqtt.eclipseprojects.io:443/mqtt', 'wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'], enc = new TextEncoder(), dec = new TextDecoder(), join2 = L => { const o = new Uint8Array(L.reduce((a, b) => a + b.length, 0)); let k = 0; for (const a of L) { o.set(a, k); k += a.length; } return o; };
  let key = null, topic = ''; const nets = RELAYS.map(url => ({ url, up: false, ws: null, wait: 1500, at: 0 }));
  const str = s => { const b = enc.encode(s); return join2([[b.length >> 8, b.length & 255], b]); }, pack = (h, ...L) => { const b = join2(L), n = []; let x = b.length; do { let d = x % 128; x = x >> 7; n.push(x ? d | 128 : d); } while (x); return join2([[h], n, b]); };
  function dial(n) {
    if (n.ws) return; let ws; try { ws = new WebSocket(n.url, 'mqtt'); } catch { return; } n.ws = ws; ws.binaryType = 'arraybuffer'; let buf = new Uint8Array(0), ping; const end = () => { if (n.ws !== ws) return; clearInterval(ping); clearTimeout(n.slow); n.ws = null; n.up = false; look(); n.wait = Math.min(20000, n.wait * 1.6); setTimeout(() => dial(n), n.wait + Math.random() * 800); };
    n.slow = setTimeout(() => { if (!n.up) try { ws.close(); } catch {} end(); }, 12000); ws.onclose = ws.onerror = end;
    ws.onopen = () => ws.send(pack(16, str('MQTT'), [4, 2, 0, 40], str('fog' + rnd(16))));
    ws.onmessage = e => { buf = join2([buf, new Uint8Array(e.data)]); for (;;) { if (buf.length < 2) return; let i = 1, m = 1, l = 0, b; do { if (i >= buf.length) return; b = buf[i++]; l += (b & 127) * m; m *= 128; } while (b & 128); if (l > 1e6) return ws.close(); if (buf.length < i + l) return; const h = buf[0], q = buf.slice(i, i + l); buf = buf.slice(i + l);
      if (h >> 4 === 2) { if (q[1]) return ws.close(); ws.send(pack(130, [0, 1], str(topic), [0])); ping = setInterval(() => { if (ws.readyState === 1) ws.send(new Uint8Array([192, 0])); }, 25000); }
      if (h >> 4 === 9) { clearTimeout(n.slow); n.up = true; n.wait = 1500; look(); hello(); }
      if (h >> 4 === 3) { const tl = q[0] << 8 | q[1]; open(q.slice(2 + tl)).then(m => { if (m && okId(m.f) && m.f !== uid) { n.at = Date.now(); got(m.f, m, n); } }); } } };
  }
  async function open(b) { try { return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12)))); } catch { return null; } }
  async function relay(m) { const up = nets.filter(n => n.up); if (!up.length) return; const iv = crypto.getRandomValues(new Uint8Array(12)), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify({ ...m, f: uid })))), p = pack(48, str(topic), iv, c); const best = m.p || m.k ? [up.reduce((a, b) => b.at > a.at + 6000 ? b : a)] : up; for (const n of best) if (n.ws?.readyState === 1) n.ws.send(p); }
  const hello = () => { if (!live()) relay({ hi: 1 }); };

  /* ---------- talking to the partner, over whichever line is open ---------- */
  const direct = () => !!(conn?.open && conn.who && conn.who === mateId && Date.now() - conn.at < 7000), send = m => { if (direct()) try { conn.send(JSON.stringify({ ...m, f: uid })); return; } catch {} relay(m); };
  let putT = 0, putAt = 0; const put = () => { if (putT || !live()) return; putT = setTimeout(() => { putT = 0; putAt = Date.now(); send({ p: mine, q: ++seq, s: born }); }, Math.max(0, (direct() ? 50 : 170) - (Date.now() - putAt))); }, born = Date.now();
  const all = () => { let L = [], n = 0; for (const [p, d] of docs) { const q = [p, d.v, d.t]; L.push(q); n += JSON.stringify(q).length; if (n > 24000) { send({ d: L }); L = []; n = 0; } } if (L.length) send({ d: L }); }, sum = () => { let a = 0; for (const [p, d] of docs) { let h = d.t % 1000003; for (let i = 0; i < p.length; i++) h = (h * 31 + p.charCodeAt(i)) % 1000003; a = (a + h) % 1000003; } return a; };
  const write = (p, v) => { if (!okPath(p)) return; const d = { v: v === null ? null : JSON.parse(JSON.stringify(v)), t: Math.max(Date.now(), (docs.get(p)?.t || 0) + 1) }; docs.set(p, d); save(); if (live()) send({ d: [[p, d.v, d.t]] }); fire(p.split('/')[0]); };
  function got(from, m, via) {
    if (m.bye) { if (from === mateId) gone(); return; }
    if (mateId !== from) { if (live() && Date.now() - heard < 9000) return; mateId = from; theirs = null; lastQ = lastS = 0; if (box.mate !== from) { box.mate = from; save(); } heard = Date.now(); send({ hi: 1 }); all(); putAt = 0; put(); fire('players'); look(); crowd(); if (!line()) again('a', 300); }
    else if (m.hi && Date.now() - (got.t || 0) > 2500) { got.t = Date.now(); all(); put(); }
    heard = Date.now();
    if (Array.isArray(m.d)) { const hit = new Set; for (const q of m.d) { if (!Array.isArray(q)) continue; const [p, v, t] = q; if (!okPath(p) || old(p) || !Number.isFinite(t) || (v !== null && typeof v !== 'object') || (docs.get(p)?.t || 0) >= t) continue; docs.set(p, { v, t }); hit.add(p.split('/')[0]); } if (hit.size) { save(); hit.forEach(fire); } }
    if (m.p && typeof m.p === 'object') { const v = +m.s || 0, q = +m.q || 0; if (v > lastS || v === lastS && q > lastQ) { lastS = v; lastQ = q; theirs = m.p; crowd(); } }
    if (Number.isFinite(m.g) && m.g !== sum() && Date.now() - (got.g || 0) > 6000) { got.g = Date.now(); all(); }
  }
  function gone() { if (!mateId) return; mateId = theirs = null; look(); crowd(); hello(); if (!line()) again('a', 500); }

  /* ---------- the direct line ---------- */
  let peer = null, conn = null, slot = 'a', tries = 0, retry = 0, since = 0; const line = () => !!(conn?.open && conn.who && Date.now() - conn.at < 12000);
  const wait = () => Math.min(live() ? 90000 : 15000, 1500 * 1.6 ** tries++) + Math.random() * 1200;
  function lost(c) { if (c !== conn) return; conn = null; since = Date.now(); if (slot === 'b') again('a', wait()); }
  function hold(c) { c.at = 0; c.on('open', () => { c.at = Date.now(); try { c.send(JSON.stringify({ hi: 1, f: uid })); } catch {} }); c.on('data', raw => { if (typeof raw !== 'string' || raw.length > 4e6) return; let m; try { m = JSON.parse(raw); } catch { return; } if (!m || !okId(m.f) || m.f === uid) return; if (live() && m.f !== mateId && Date.now() - heard < 9000) return c.close(); if (conn !== c) { const o = conn; conn = c; try { o?.close(); } catch {} } if (!c.who) { tries = 0; look(); } c.who = m.f; c.at = Date.now(); got(m.f, m, c); }); c.on('close', () => lost(c)); c.on('error', () => lost(c)); }
  function again(s, ms) { clearTimeout(retry); retry = setTimeout(() => join(s), ms); }
  function join(s) {
    clearTimeout(retry); if (!window.Peer || line()) return; const old = peer; peer = null; conn = null; try { old?.destroy(); } catch {} slot = s; since = Date.now(); let P; try { P = peer = new Peer(`fogbound-${topic.slice(5, 29)}-${s}`, window.FOG_PEER || {}); } catch { return; }
    P.on('open', () => { if (P !== peer) return; look(); if (s === 'b') { hold(conn = P.connect(`fogbound-${topic.slice(5, 29)}-a`, { reliable: true })); retry = setTimeout(() => { if (P === peer && !line()) again('a', wait()); }, 14000); } });
    P.on('connection', c => P === peer ? hold(c) : c.close());
    P.on('error', e => { if (P !== peer || line()) return; P.failed = 1; if (e.type === 'unavailable-id') again(s === 'a' ? 'b' : 'a', s === 'a' ? 100 : wait()); else if (e.type === 'peer-unavailable') again('a', 200 + Math.random() * 900); else again('a', wait()); });
    P.on('disconnected', () => { if (P === peer && !P.destroyed && !P.failed) { if (line()) setTimeout(() => { if (P === peer && P.disconnected && !P.destroyed) try { P.reconnect(); } catch {} }, 3000); else again('a', wait()); } });
  }
  let beat = 0; const wake = () => { tries = 0; for (const n of nets) if (!n.ws) { n.wait = 1500; dial(n); } hello(); if (!line()) join('a'); };
  setInterval(() => { beat++; if (live()) { if (Date.now() - heard > 12000) gone(); else { send(beat % 3 ? { k: 1 } : { k: 1, g: sum() }); if (conn?.open) try { conn.send(JSON.stringify({ k: 1, f: uid })); } catch {} } } else if (beat < 60 || beat % 3 === 0) hello(); if (!line() && slot === 'a' && Date.now() - since > (live() ? 100000 : 40000) + Math.random() * 9000) join('a'); }, 3000);
  addEventListener('pagehide', () => { flush(); if (conn?.open) try { conn.send(JSON.stringify({ bye: 1, f: uid })); } catch {} try { peer?.destroy(); } catch {} }); addEventListener('pageshow', e => { if (e.persisted) { conn = null; for (const n of nets) { const w = n.ws; n.ws = null; n.up = false; try { w?.close(); } catch {} } wake(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); else { for (const n of nets) if (n.ws && n.ws.readyState > 1) { n.ws = null; n.up = false; } wake(); } }); addEventListener('online', wake);
  (async () => { try { const k = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('fogbound'), iterations: 120000 }, await crypto.subtle.importKey('raw', enc.encode(room), 'PBKDF2', false, ['deriveBits']), 512), b = new Uint8Array(k); key = await crypto.subtle.importKey('raw', b.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']); topic = 'fogb/' + [...b.slice(32, 48)].map(x => x.toString(16).padStart(2, '0')).join(''); nets.forEach(dial); if (!window.FOG_NODIRECT) join('a'); } catch (e) { console.error(e); } })();

  const db = { doc: p => ({ set: async v => write(p, v), delete: async () => write(p, null) }), collection: c => ({ onSnapshot(f) { subs.push([c, f]); setTimeout(() => fire(c), 0); return () => {}; } }) };
  const api = { db, user: { id: async () => uid, can: async () => true }, room: { presence: async p => { mine = { ...mine, ...p }; put(); }, onPeers(h) { hs.push(h); setTimeout(crowd, 0); } } };
  window.claude = { use: async n => api[n] || null }; window.FOG_LINK = () => location.href; window.FOG_CODE = show(room); window.FOG_STATE = () => state; window.FOG_LOOK = f => looks.push(f);
  // Move to the partner's room and bring your character along.
  window.FOG_JOIN = s => { const m = String(s).match(/#([A-Za-z0-9-]{8,60})/), c = clean(m ? m[1] : s); if (!okRoom(c)) return false; if (c === room) return true; store.set('fog:carry', { to: c, player: docs.get('players/' + uid)?.v || null }); flush(); location.hash = c; return true; };
  if (window.FOG_TEST) window.FOG_NET = () => ({ live: live(), direct: direct(), relays: nets.map(n => n.up), room, uid, mateId, state });

  // Opened without a code and never met anyone yet: ask first, so nobody ends up alone in a separate city by accident.
  if (!inLink && !box.mate) {
    const go = () => { const d = document.createElement('div'); d.id = 'gate'; d.innerHTML = `<style>#gate{position:fixed;inset:0;z-index:99;display:flex;align-items:center;justify-content:center;background:#12171bf2;color:#f1eee6;font:500 17px/1.45 "IBM Plex Sans Arabic",system-ui,sans-serif;padding:20px;overflow:auto}#gate>div{width:min(420px,100%);display:grid;gap:12px}#gate h2{margin:0;font-size:24px;line-height:1.25}#gate p{margin:0;color:#b9bdc0}#gate button,#gate input{font:inherit;min-height:50px;border-radius:8px;border:1px solid #ffffff30;padding:8px 16px;width:100%;box-sizing:border-box}#gate button{background:#f0c24b;color:#1a1608;border:0;cursor:pointer}#gate button.q{background:#ffffff14;color:#f1eee6}#gate input{background:#0a0e11;color:#fff;font-size:20px;text-align:center;text-transform:uppercase}#gate .e{color:#ffb09e;min-height:1.4em}</style><div><h2>Is your partner already playing?<br><span dir="rtl" lang="ar">هل بدأ شريكك اللعب؟</span></h2><p>Type the code from their phone. <span dir="rtl" lang="ar">اكتبوا الرمز الظاهر في هاتف الشريك.</span></p><input autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="60" aria-label="Code"><button>Join / انضمام</button><p class="e" role="alert"></p><button class="q">No, I am first / لا، أنا الأول</button></div>`; document.body.append(d); const [a, b] = d.querySelectorAll('button'), i = d.querySelector('input'); a.onclick = () => { if (!FOG_JOIN(i.value)) d.querySelector('.e').textContent = 'Check the code / تأكدوا من الرمز'; }; i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') a.click(); }; b.onclick = () => d.remove(); };
    if (document.body) go(); else addEventListener('DOMContentLoaded', go);
  }
})();
