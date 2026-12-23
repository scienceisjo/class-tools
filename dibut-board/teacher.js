// 선생님 화면: 로그인 → 방 → 대시보드(한눈에·크게 보기·되감기) → 기록
'use strict';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const view = id => { for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== id; };
const clock = t => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const LOST = 15;            // 이 시간(초) 동안 소식이 없으면 신호 끊김
const MOVED = 12000;        // 「화면 바뀜」 표시를 남겨 두는 시간

// ───── 로그인 ─────
const AKEY = 'dbb.teacher';
let auth = null, refreshing = null;
try { auth = JSON.parse(localStorage.getItem(AKEY)); } catch { /* 없음 */ }
async function token(type, body) {
  const r = await fetch(`${DBB.url}/auth/v1/token?grant_type=${type}`, {
    method: 'POST', headers: { 'content-type': 'application/json', apikey: DBB.key }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.msg || j.error_description || 'login'), { status: r.status, code: j.error_code });
  auth = { at: j.access_token, rt: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  localStorage.setItem(AKEY, JSON.stringify(auth));
}
const refresh = () => refreshing ||= token('refresh_token', { refresh_token: auth?.rt }).finally(() => { refreshing = null; });
async function api(fn, args = {}, again = true) {
  if (!auth) throw Object.assign(new Error('login'), { login: true });
  try {
    if (auth.exp - Date.now() < 120000) await refresh();
  } catch (e) {
    if (e.status) { signOut(); throw Object.assign(e, { login: true }); }   // 인터넷 끊김이면 로그인은 그대로 둔다
    throw e;
  }
  const r = await fetch(`${DBB.url}/rest/v1/rpc/${fn}`, {
    method: 'POST', signal: AbortSignal.timeout(12000),
    headers: { 'content-type': 'application/json', apikey: DBB.key, authorization: 'Bearer ' + auth.at },
    body: JSON.stringify(args) });
  if (r.status === 401 && again) { auth.exp = 0; return api(fn, args, false); }
  if (!r.ok) throw Object.assign(new Error('http ' + r.status), { status: r.status });
  const t = await r.text(); used += t.length * 0.75;
  return JSON.parse(t);
}
function signOut() { leaveBoard(); auth = null; localStorage.removeItem(AKEY); view('v-login'); }
$('logout').onclick = signOut;
$('loginForm').onsubmit = async e => {
  e.preventDefault(); $('loginErr').textContent = ''; $('loginBtn').disabled = true;
  try {
    await token('password', { email: $('email').value.trim(), password: $('pw').value });
    $('pw').value = '';
    await rooms();
  } catch (x) {
    $('loginErr').textContent = x.code === 'email_not_confirmed' ? '이메일 확인이 끝나지 않은 계정입니다. 공유보드를 관리하는 선생님께 알려 주세요.'
      : x.code === 'invalid_credentials' || x.status === 400 ? '이메일이나 비밀번호가 맞지 않습니다.'
      : x.status ? '로그인하지 못했습니다. 잠시 뒤 다시 눌러 주세요.' : '인터넷 연결을 확인해 주세요.';
  } finally { $('loginBtn').disabled = false; }
};

// ───── 방 목록 ─────
let used = 0, room = null;
async function rooms() {
  const r = await api('dbb_rooms_mine');
  if (!r.ok) { signOut(); $('loginErr').textContent = '공유보드에 등록된 선생님 계정이 아닙니다. 공유보드를 관리하는 선생님께 등록을 부탁해 주세요.'; return; }
  history.replaceState(null, '', location.pathname);
  view('v-rooms');
  $('roomRows').replaceChildren(...(r.rooms.length ? r.rooms.map(x => {
    const act = el('td');
    if (x.status !== 'closed') act.append(el('button', { textContent: '대시보드 열기', onclick: () => openBoard(x) }));
    act.append(el('button', { textContent: '기록', onclick: () => openRecord(x, rooms) }));
    act.append(el('button', { textContent: '삭제', className: 'danger', onclick: async () => {
      if (!confirm(`「${x.title}」 방과 기록, 저장한 화면을 모두 지울까요? 되돌릴 수 없습니다.`)) return;
      await api('dbb_room_delete', { p_room: x.id }); await hist.dropRoom(x.id); rooms();
    } }));
    return el('tr', {}, el('td', { textContent: x.title + (x.status === 'closed' ? ' (끝남)' : '') }), el('td', { textContent: x.class_label }),
      el('td', { textContent: x.code }), el('td', { textContent: x.students + '명' }), el('td', { textContent: new Date(x.created_at).toLocaleDateString('ko-KR') }), act);
  }) : [el('tr', {}, el('td', { colSpan: 6, className: 'sub', textContent: '아직 만든 방이 없습니다. 위에서 수행평가 이름을 적고 「방 만들기」를 눌러 주세요.' }))]));
}
$('newRoom').onsubmit = async e => {
  e.preventDefault(); $('roomErr').textContent = '';
  try {
    const a = { title: $('nTitle').value.trim(), class_label: $('nClass').value.trim(), link: $('nLink').value.trim() };
    const r = await api('dbb_room_create', { p_title: a.title, p_class: a.class_label, p_link: a.link });
    if (!r.ok) { $('roomErr').textContent = r.reason === 'link' ? '주소는 https:// 로 시작해야 합니다.' : '수행평가 이름을 적어 주세요.'; return; }
    e.target.reset(); openBoard({ ...a, id: r.id, code: r.code, status: 'open' });
  } catch { $('roomErr').textContent = '방을 만들지 못했습니다. 인터넷 연결을 확인해 주세요.'; }
};

// ───── 되감기 화면: 이 컴퓨터(IndexedDB)에만 둔다 ─────
const hist = (() => {
  const open = new Promise((ok, no) => {
    const q = indexedDB.open('dbb', 1);
    q.onupgradeneeded = () => {
      const s = q.result.createObjectStore('h', { keyPath: ['sid', 't'] });
      s.createIndex('room', 'room'); s.createIndex('t', 't');
    };
    q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
  });
  open.catch(() => {});
  const run = async (mode, f) => {
    const tx = (await open).transaction('h', mode);
    return new Promise((ok, no) => { const q = f(tx.objectStore('h')); tx.oncomplete = () => ok(q?.result); tx.onerror = tx.onabort = () => no(tx.error); });
  };
  const dropBy = (idx, range) => run('readwrite', s => {
    s.index(idx).openCursor(range).onsuccess = e => { const c = e.target.result; if (c) { c.delete(); c.continue(); } };
  }).catch(() => {});
  dropBy('t', IDBKeyRange.upperBound(Date.now() - 7 * 864e5));
  return {
    add: (roomId, sid, t, blob) => run('readwrite', s => s.put({ room: roomId, sid, t, blob })).catch(() => {}),
    times: sid => run('readonly', s => s.getAllKeys(IDBKeyRange.bound([sid, 0], [sid, Infinity]))).then(k => k.map(x => x[1])).catch(() => []),
    get: (sid, t) => run('readonly', s => s.get([sid, t])).then(r => r?.blob).catch(() => null),
    dropRoom: id => dropBy('room', IDBKeyRange.only(id)),
  };
})();

// ───── 대시보드 ─────
const S = new Map();          // 학생 id → 상태
let log = [], lastEvent = 0, offers = [], big = null, polling = false, pollAgain = false, pollFails = 0, nextPoll = 0;
let ticker = null, sortHot = false, large = false, sound = true, startAt = 0;

function openBoard(x) {
  leaveBoard();
  room = x; startAt = Date.now(); used = 0;
  history.replaceState(null, '', '?room=' + x.id);
  $('bTitle').textContent = x.title + (x.class_label ? ` (${x.class_label})` : '');
  $('bCode').textContent = '입장 코드 ' + x.code;
  setLock(x.status === 'locked');
  $('grid').replaceChildren(); drawStat(); view('v-board');
  // 대시보드 창이 뒤로 가도 늦어지지 않게 작업자 타이머로 돌린다
  ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),500)'], { type: 'text/javascript' })));
  ticker.onmessage = () => { if (Date.now() >= nextPoll) poll(); if (room) paint(); };
  poll();
}
function leaveBoard() {
  ticker?.terminate(); ticker = null; closeBig();
  for (const s of S.values()) { dropPeer(s); if (s.url) URL.revokeObjectURL(s.url); }
  S.clear(); log = []; lastEvent = 0; offers = []; pollFails = 0; nextPoll = 0; room = null; $('warn').hidden = true;
}

async function poll() {
  if (!room) return;
  if (polling) { pollAgain = true; return; }
  polling = true; pollAgain = false; nextPoll = Infinity;
  const at = room, known = {}, wait = {}, sent = offers;
  offers = [];
  for (const s of S.values()) { known[s.id] = s.seq; if (s.pc && s.sid && !s.answered) wait[s.id] = s.sid; }
  try {
    const r = await api('dbb_poll', { p_room: at.id, p_known: known, p_focus: big, p_after: lastEvent, p_offers: sent.length ? sent : null, p_wait: wait });
    if (room !== at) return;
    pollFails = 0; const now = Date.now();
    if (r.status === 'closed') { leaveBoard(); rooms(); return; }
    setLock(r.status === 'locked');
    const ids = new Set();
    for (const x of r.students) {
      ids.add(x.id);
      let s = S.get(x.id);
      if (!s) { s = { id: x.id, seq: 0, tries: 0, nextTry: 0, movedAt: 0, histAt: 0, state: '' }; makeTile(s); S.set(x.id, s); }
      Object.assign(s, { no: x.no, name: x.name, share: x.share, via: x.via, ext: x.ext, switches: x.switches, seen: now - x.age * 1000 });
      if (s.share !== 'on' && s.pc) dropPeer(s);
    }
    for (const [id, s] of S) if (!ids.has(id)) { dropPeer(s); s.tile.remove(); S.delete(id); if (big === id) closeBig(); }
    for (const e of r.events) {
      lastEvent = e.id; log.push(e);
      const s = S.get(e.sid), t = Date.parse(e.at) + (now - Date.parse(r.now));
      if (s && e.kind === 'switch' && t > s.movedAt) s.movedAt = t;
      if (s && e.kind === 'share_on') { s.tries = 0; s.nextTry = 0; }
    }
    if (r.events.length && big) drawLog();
    for (const f of r.frames) {
      const s = S.get(f.id); if (!s) continue;
      s.seq = f.seq;
      const u = Uint8Array.from(atob(f.img), c => c.charCodeAt(0));
      const t = Date.parse(f.at) + (now - Date.parse(r.now));
      if (t > (s.at || 0)) setFrame(s, new Blob([u], { type: 'image/webp' }), t);
    }
    for (const a of r.answers) {
      const s = S.get(a.id);
      if (s?.pc && s.sid === a.sid && !s.answered) { s.answered = true; s.pc.setRemoteDescription({ type: 'answer', sdp: a.answer }).catch(() => failPeer(s)); }
    }
    connectPeers();
  } catch (e) {
    if (e.login) return;
    if (e.status === 403) { leaveBoard(); rooms().catch(() => {}); return; }
    pollFails++;
    offers = sent.concat(offers);
  } finally {
    polling = false;
    const b = big && S.get(big);
    nextPoll = pollAgain || offers.length ? 0 : Date.now() + (pollFails ? Math.min(1500 * pollFails, 6000) : b && b.dc?.readyState !== 'open' ? 1500 : 3000);
  }
}

function setFrame(s, blob, t) {
  const old = s.url;
  s.url = URL.createObjectURL(blob); s.blob = blob; s.at = t;
  s.img.onload = () => { if (old) URL.revokeObjectURL(old); };
  s.img.src = s.url;
  if (t - s.histAt >= 5000 || (t - s.movedAt < 3000 && t - s.histAt >= 1000)) {
    s.histAt = t; hist.add(room.id, s.id, t, blob);
    if (big === s.id) { times.push(t); $('gSeek').max = times.length; if (!rewound) $('gSeek').value = times.length; }
  }
  if (big === s.id && !rewound) $('gImg').src = s.url;
}

// ───── 학생 기기와 직접 연결 ─────
function connectPeers() {
  const now = Date.now();
  let busy = [...S.values()].filter(s => s.pc && s.dc?.readyState !== 'open').length;
  for (const s of S.values()) {
    if (s.pc && s.dc?.readyState !== 'open' && now - s.began > 25000) failPeer(s);
    if (!s.pc && s.share === 'on' && now - s.seen < 10000 && s.tries < 3 && now >= s.nextTry && busy < 6) { busy++; offerPeer(s); }
  }
}
async function offerPeer(s) {
  const pc = s.pc = new RTCPeerConnection({ iceServers: DBB.ice });
  s.began = Date.now(); s.answered = false; s.sid = crypto.randomUUID();
  const sid = s.sid, dc = s.dc = pc.createDataChannel('screen', { ordered: true });
  dc.binaryType = 'arraybuffer';
  dc.onopen = () => { s.tries = 0; if (big === s.id) dc.send('{"focus":true}'); };
  dc.onclose = () => { if (s.pc === pc) failPeer(s); };
  dc.onmessage = ({ data }) => {
    if (s.pc !== pc || !room) return;
    const v = new DataView(data), t = Date.now();
    s.seen = t;
    if (v.getUint8(4) && t - s.movedAt > 3000) s.movedAt = t;
    setFrame(s, new Blob([data.slice(5)], { type: 'image/webp' }), t);
  };
  pc.onconnectionstatechange = () => { if (s.pc === pc && pc.connectionState === 'failed') failPeer(s); };
  try {
    await pc.setLocalDescription(await pc.createOffer());
    if (pc.iceGatheringState !== 'complete') await new Promise(ok => {
      const t = setTimeout(ok, 2500);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
    });
    if (s.pc === pc) { offers.push({ id: s.id, sid, offer: pc.localDescription.sdp }); nextPoll = 0; }
  } catch { if (s.pc === pc) failPeer(s); }
}
function dropPeer(s) { const p = s.pc; s.pc = s.dc = null; s.sid = ''; p?.close(); }
function failPeer(s) { dropPeer(s); s.tries++; s.nextTry = Date.now() + 20000 * s.tries; }

// ───── 그리기 ─────
function makeTile(s) {
  s.img = el('img', { alt: '' }); s.msg = el('span', { className: 'msg' }); s.cap = el('b'); s.side = el('span'); s.flag = el('span', { className: 'flag', textContent: '화면 바뀜', hidden: true });
  s.tile = el('button', { className: 'tile', type: 'button', onclick: () => openBig(s.id) },
    el('span', { className: 'pic' }, s.img, s.msg, s.flag), el('span', { className: 'cap' }, s.cap, s.side));
}
function stateOf(s, now) {
  if (s.share === 'none') return ['wait', '공유 전'];
  if (s.share === 'off') return ['out', '공유 꺼짐'];
  const gone = Math.round((now - s.seen) / 1000);
  if (gone > LOST) return ['out', `신호 끊김 ${gone >= 60 ? Math.floor(gone / 60) + '분 ' : ''}${gone % 60}초`];
  if (!s.at) return ['wait', '화면 받는 중'];
  return [now - s.movedAt < MOVED ? 'moved' : 'on', ''];
}
const byNo = (a, b) => a.no.length - b.no.length || a.no.localeCompare(b.no);
const RANK = { out: 0, moved: 1, wait: 2, on: 3 };
function paint() {
  const now = Date.now() - (pollFails ? now0() : 0);
  const list = [...S.values()];
  let beep = false;
  for (const s of list) {
    const [st, msg] = stateOf(s, now);
    if (st === 'out' && s.state && s.state !== 'out') beep = true;
    s.state = st;
    s.tile.className = 'tile ' + st;
    if (s.msg.textContent !== msg) s.msg.textContent = msg;
    s.flag.hidden = st !== 'moved';
    const cap = `${s.no} ${s.name}`; if (s.cap.textContent !== cap) s.cap.textContent = cap;
    const side = (s.ext ? '모니터 2대, ' : '') + (s.switches ? s.switches + '번' : '');
    if (s.side.textContent !== side) { s.side.textContent = side; s.side.title = s.switches ? `화면 바뀜 ${s.switches}번` : ''; }
  }
  list.sort((a, b) => (sortHot ? RANK[a.state] - RANK[b.state] : 0) || byNo(a, b));
  const g = $('grid');
  if (!list.length) { if (!g.querySelector('.empty')) g.replaceChildren(el('p', { className: 'empty', textContent: '「QR 새 창」을 눌러 칠판에 띄워 주세요. 학생이 입장하면 여기에 화면이 나타납니다.' })); }
  else {
    g.querySelector('.empty')?.remove();
    list.forEach((s, i) => { if (g.children[i] !== s.tile) g.insertBefore(s.tile, g.children[i] || null); });
    fit(list.length);
  }
  if (beep && sound) ding();
  drawStat(list); drawWarn(list);
  if (big && S.has(big)) drawBigState();
}
let failedAt = 0;
function now0() { failedAt ||= Date.now(); return Date.now() - failedAt; }   // 내 인터넷이 끊긴 동안은 학생을 끊김으로 세지 않는다
function fit(n) {
  const g = $('grid'), W = g.clientWidth - 16, H = g.clientHeight - 16, gap = 8;
  if (W < 50) return;
  let cols = 1;
  if (large) cols = Math.max(1, Math.floor(W / 430));
  else for (cols = 1; cols < n; cols++) {
    const w = (W - gap * (cols - 1)) / cols, h = (w - 6) * 10 / 16 + 34, rows = Math.ceil(n / cols);
    if (rows * h + (rows - 1) * gap <= H || w < 150) break;
  }
  const v = `repeat(${cols}, minmax(0, 1fr))`;
  if (g.style.gridTemplateColumns !== v) g.style.gridTemplateColumns = v;
}
let statText = '';
function drawStat(list = []) {
  const c = k => list.filter(k).length, p2p = c(s => s.dc?.readyState === 'open'), on = c(s => s.share === 'on');
  const mb = (used / 1048576).toFixed(1);
  const key = [list.length, on, c(s => s.state === 'out'), c(s => s.state === 'wait'), p2p, mb].join();
  if (key === statText) return; statText = key;
  const one = (label, n, bad) => el('span', { className: bad && n ? 'bad' : '' }, label + ' ', el('b', { textContent: n }), '명');
  $('stat').replaceChildren(one('입장', list.length), one('공유 중', c(s => s.state === 'on' || s.state === 'moved')), one('공유 전', c(s => s.state === 'wait'), false),
    one('꺼짐, 끊김', c(s => s.state === 'out'), true),
    el('span', { className: 'fine', textContent: `바로 연결 ${p2p}명, DB로 받는 중 ${Math.max(0, on - p2p)}명, DB에서 받은 양 ${mb}MB` }));
}
let warnKey = '';
function drawWarn(list) {
  if (!pollFails) failedAt = 0;
  const out = list.filter(s => s.state === 'out').sort(byNo);
  const key = pollFails > 1 ? 'net' : out.map(s => s.id + s.msg.textContent.slice(0, 5)).join();
  if (key === warnKey) return; warnKey = key;
  $('warn').hidden = !key;
  if (pollFails > 1) $('warn').replaceChildren('이 컴퓨터의 인터넷이 끊겨 다시 연결하고 있습니다. 바로 연결된 학생 화면은 계속 보일 수 있습니다.');
  else $('warn').replaceChildren(...(out.length ? ['확인할 학생', ...out.map(s => el('button', { textContent: `${s.no} ${s.name} ${s.msg.textContent.slice(0, 5)}`, onclick: () => openBig(s.id) }))] : []));
}
// 짧은 두 음. 소리 장치가 느려도 화면이 멈추지 않게 오디오 요소로 낸다
let bell = null;
function ding() {
  if (!bell) {
    const rate = 16000, n = rate * .36 | 0, v = new DataView(new ArrayBuffer(44 + n * 2)), str = (o, t) => [...t].forEach((c, k) => v.setUint8(o + k, c.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let k = 0; k < n; k++) { const t = k / rate, u = t % .18; v.setInt16(44 + k * 2, Math.sin(2 * Math.PI * (t < .18 ? 880 : 660) * t) * Math.exp(-u * 22) * Math.min(1, u * 200) * 9000, true); }
    bell = new Audio(URL.createObjectURL(new Blob([v.buffer], { type: 'audio/wav' })));
  }
  bell.currentTime = 0; bell.play().catch(() => {});      // 소리를 못 내도 화면 표시는 남는다
}

// ───── 단추 ─────
const press = (id, on) => $(id).setAttribute('aria-pressed', String(on));
function setLock(on) { press('bLock', on); if (room) room.status = on ? 'locked' : 'open'; }
$('bQr').onclick = () => window.open(`teacher.html?qr=${room.code}`, 'dbbqr', 'width=1100,height=700');
$('bLock').onclick = async () => { const on = room.status !== 'locked'; setLock(on); try { await api('dbb_room_status', { p_room: room.id, p_status: on ? 'locked' : 'open' }); } catch { setLock(!on); } };
$('bSort').onclick = () => press('bSort', sortHot = !sortHot);
$('bSize').onclick = () => press('bSize', large = !large);
$('bSound').onclick = () => { press('bSound', sound = !sound); if (sound) ding(); };
$('bBack').onclick = () => { leaveBoard(); rooms().catch(() => signOut()); };
$('bRecord').onclick = () => { const x = room; openRecord(x, () => { view('v-board'); }); };
$('bEnd').onclick = async () => {
  if (!confirm('수행평가를 끝낼까요? 모든 학생의 화면 공유가 꺼지고, 이 방에는 다시 입장할 수 없습니다. 기록은 남습니다.')) return;
  const x = room;
  try { await api('dbb_room_status', { p_room: x.id, p_status: 'closed' }); leaveBoard(); openRecord({ ...x, status: 'closed' }, rooms); }
  catch { alert('끝내지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.'); }
};

// ───── 크게 보기·되감기 ─────
const SAY = { join: '입장', rejoin: '다시 입장', share_on: '공유 켬', share_off: '공유 끔', wrong_surface: '전체 화면이 아닌 것을 고름', switch: '화면 바뀜', gap: '신호 없음', leave: '공유 창을 닫거나 새로고침', ext: '모니터 2대 연결' };
const HOT = new Set(['share_off', 'leave', 'gap', 'wrong_surface']);
const say = e => SAY[e.kind] + (e.kind === 'gap' ? ` ${e.detail}초` : e.kind === 'wrong_surface' && e.detail ? ` (${e.detail})` : '');
let times = [], rewound = 0, seekUrl = '', opener = null;
async function openBig(id) {
  const s = S.get(id); if (!s) return;
  const prev = big && S.get(big);
  if (prev && prev !== s && prev.dc?.readyState === 'open') prev.dc.send('{"focus":false}');
  if (!big) opener = document.activeElement;
  big = id; rewound = 0; times = [];
  $('gName').textContent = `${s.no} ${s.name}`; $('gNote').value = ''; $('gDone').textContent = '';
  if (s.url) $('gImg').src = s.url; else $('gImg').removeAttribute('src');
  $('gSeek').max = $('gSeek').value = 0; $('gTime').textContent = '지금 화면';
  $('v-big').hidden = false; $('gClose').focus();
  drawLog(); drawBigState();
  if (s.dc?.readyState === 'open') s.dc.send('{"focus":true}');
  nextPoll = 0;
  const t = await hist.times(id);
  if (big === id) { times = t; $('gSeek').max = t.length; if (!rewound) $('gSeek').value = t.length; }
}
function closeBig() {
  const s = big && S.get(big);
  if (s?.dc?.readyState === 'open') s.dc.send('{"focus":false}');
  big = null; rewound = 0; $('v-big').hidden = true; opener?.focus?.(); opener = null;
}
function drawBigState() {
  const s = S.get(big);
  $('gState').textContent = (s.share === 'on' && s.state !== 'out' ? (s.dc?.readyState === 'open' ? '바로 연결' : 'DB로 받는 중') : '') + (s.switches ? `, 화면 바뀜 ${s.switches}번` : '');
  $('gMsg').textContent = rewound ? '' : s.msg.textContent;
}
function drawLog() {
  $('gLog').replaceChildren(...log.filter(e => e.sid === big).reverse().slice(0, 200).map(e =>
    el('li', {}, el('time', { textContent: clock(e.at) }), el('span', { className: HOT.has(e.kind) ? 'hot' : '', textContent: say(e) }))));
}
async function seek(i) {
  const id = big, t = times[i];
  if (t === undefined) return live();
  rewound = t; $('gTime').textContent = clock(t) + ' 화면'; $('gMsg').textContent = '';
  const b = await hist.get(id, t);
  if (big !== id || rewound !== t || !b) return;
  if (seekUrl) URL.revokeObjectURL(seekUrl);
  $('gImg').src = seekUrl = URL.createObjectURL(b);
}
function live() { rewound = 0; const s = S.get(big); $('gTime').textContent = '지금 화면'; $('gSeek').value = $('gSeek').max; if (s?.url) $('gImg').src = s.url; }
$('gSeek').oninput = e => seek(+e.target.value);
$('gLive').onclick = live;
$('gClose').onclick = closeBig;
const step = d => { const l = [...$('grid').children].map(t => [...S.values()].find(s => s.tile === t)).filter(Boolean), i = l.findIndex(s => s.id === big); if (l.length) openBig(l[(i + d + l.length) % l.length].id); };
$('gPrev').onclick = () => step(-1); $('gNext').onclick = () => step(1);
addEventListener('keydown', e => {
  if (!big || e.target.tagName === 'INPUT') return;
  if (e.key === 'Escape') closeBig(); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
});
const toB64 = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(b); });
$('gSave').onclick = async () => {
  const s = S.get(big), at = rewound || s.at;
  const blob = rewound ? await hist.get(s.id, rewound) : s.blob;
  if (!blob) { $('gDone').textContent = '아직 받은 화면이 없습니다.'; return; }
  try {
    const r = await api('dbb_shot_save', { p_room: room.id, p_student: s.id, p_img: await toB64(blob), p_note: $('gNote').value.trim(), p_at: new Date(at).toISOString() });
    $('gDone').textContent = r.ok ? `${clock(at)} 화면을 저장했습니다. 「기록」에서 볼 수 있습니다.` : r.reason === 'full' ? '한 방에 200장까지만 저장할 수 있습니다.' : '저장하지 못했습니다.';
    if (r.ok) $('gNote').value = '';
  } catch { $('gDone').textContent = '저장하지 못했습니다. 다시 눌러 주세요.'; }
};
$('gRelease').onclick = async () => {
  const s = S.get(big); if (!confirm(`${s.no} ${s.name} 학생의 지금 연결을 끊고, 다른 기기에서 다시 입장할 수 있게 할까요?`)) return;
  try { await api('dbb_student_release', { p_room: room.id, p_student: s.id }); dropPeer(s); $('gDone').textContent = '이제 다시 입장할 수 있습니다.'; nextPoll = 0; } catch { $('gDone').textContent = '처리하지 못했습니다. 다시 눌러 주세요.'; }
};
$('gRemove').onclick = async () => {
  const s = S.get(big); if (!confirm(`${s.no} ${s.name} 학생을 내보내고 기록도 지울까요? 이름을 잘못 적었을 때 씁니다.`)) return;
  try { await api('dbb_student_remove', { p_room: room.id, p_student: s.id }); nextPoll = 0; } catch { $('gDone').textContent = '처리하지 못했습니다. 다시 눌러 주세요.'; }
};

// ───── 기록 ─────
let rec = null;
async function openRecord(x, back) {
  let r; try { r = await api('dbb_record', { p_room: x.id }); } catch { alert('기록을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'); return; }
  const who = Object.fromEntries(r.students.map(s => [s.id, s]));
  rec = { x, rows: r.events.map(e => [new Date(e.at), who[e.sid]?.no || '', who[e.sid]?.name || '', say(e), HOT.has(e.kind)]) };
  $('rTitle').textContent = `${x.title}${x.class_label ? ` (${x.class_label})` : ''} 기록`;
  $('rBack').onclick = () => Promise.resolve(back()).catch(() => signOut());
  $('rRows').replaceChildren(...rec.rows.map(([t, no, name, what, hot]) => el('tr', {}, el('td', { textContent: clock(t) }), el('td', { textContent: no }), el('td', { textContent: name }), el('td', { textContent: what, className: hot ? 'err' : '' }))));
  $('rShots').replaceChildren(...(r.shots.length ? r.shots.map(h => {
    const src = 'data:image/webp;base64,' + h.img, s = who[h.sid] || {}, fig = el('figure');
    fig.append(el('img', { src, alt: `${s.no} ${s.name} ${clock(h.at)} 화면` }), el('figcaption', {}, el('b', { textContent: `${s.no} ${s.name}` }), `${clock(h.at)} ${h.note}`,
      el('button', { textContent: '파일로 받기', onclick: () => save(src, `${s.no}_${s.name}_${clock(h.at).replaceAll(':', '')}.webp`) }),
      el('button', { textContent: '삭제', className: 'danger', onclick: async () => { if (confirm('저장한 화면을 지울까요? 되돌릴 수 없습니다.') && (await api('dbb_shot_delete', { p_room: x.id, p_shot: h.id })).ok) fig.remove(); } })));
    return fig;
  }) : [el('p', { className: 'sub', textContent: '저장한 화면이 없습니다.' })]));
  view('v-record');
}
function save(href, name) { el('a', { href, download: name }).click(); }
$('rCsv').onclick = () => {
  const q = v => { v = String(v); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return `"${v.replaceAll('"', '""')}"`; };
  const csv = '\uFEFF' + [['날짜', '시각', '학번', '이름', '내용'], ...rec.rows.map(r => [r[0].toLocaleDateString('ko-KR'), clock(r[0]), r[1], r[2], r[3]])].map(r => r.map(q).join(',')).join('\r\n');
  const u = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  save(u, `공유기록_${rec.x.title}_${rec.x.class_label || rec.x.code}.csv`.replace(/[\\/:*?"<>|]/g, '_')); setTimeout(() => URL.revokeObjectURL(u), 5000);
};

// ───── QR 창 ─────
async function qrView(code) {
  const base = new URL('.', location.href).href, url = `${base}?code=${code}`;
  const q = qrcode(0, 'M'); q.addData(url); q.make();
  $('qBox').innerHTML = q.createSvgTag({ cellSize: 8, margin: 16, scalable: true });
  $('qNum').textContent = code; $('qAddr').textContent = base.replace(/^https?:\/\//, '').replace(/\/$/, '');
  $('qTitle').textContent = '수행평가 입장'; document.title = '입장 QR, 디벗 공유보드';
  view('v-qr');
  try {
    const r = await (await fetch(DBB.url + '/rest/v1/rpc/dbb_room_info', { method: 'POST', headers: { 'content-type': 'application/json', apikey: DBB.key }, body: JSON.stringify({ p_code: code }) })).json();
    if (r.ok) { $('qTitle').textContent = r.title; $('qClass').textContent = r.class_label; }
  } catch { /* 제목이 없어도 입장은 된다 */ }
}

// ───── 시작 ─────
(async () => {
  const q = new URLSearchParams(location.search);
  if (/^\d{6}$/.test(q.get('qr') || '')) return qrView(q.get('qr'));
  if (!auth) return view('v-login');
  try {
    const want = q.get('room');           // 새로고침하면 보던 방으로 돌아간다
    await rooms();
    if (want && auth) { const r = await api('dbb_rooms_mine'), x = r.rooms?.find(z => z.id === want && z.status !== 'closed'); if (x) openBoard(x); }
  } catch (e) { if (!e.login) { view('v-login'); $('loginErr').textContent = '서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 새로고침해 주세요.'; } }
})();
