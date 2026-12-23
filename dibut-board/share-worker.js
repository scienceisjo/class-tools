// 학생 화면을 줄여서 보내는 작업자.
// 공유 창이 뒤로 가면 브라우저가 창의 타이머를 늦추지만, 작업자의 타이머는 늦추지 않는다.
'use strict';

const THUMB_W = 480, FULL_W = 1280;
const EVERY = { thumb: 4000, focus: 1500, p2p: 5000 };   // 서버에 알리는 간격
const P2P_EVERY = { thumb: 1500, focus: 380 };           // 직접 연결일 때 화면 간격
const GW = 48, GH = 27;

let cfg = null, token = '';
let share = 'none', ext = false, watch = false, focus = false, p2p = false, closed = false;
let events = [], sid = null, answer = null;
let reader = null, runId = 0;
let full = null, thumb = null, grid = null;
let hasFrame = false, drawnAt = 0;
let lastLuma = null, sentLuma = null, sentAt = 0, sentLevel = '', force = false;
let lastSwitch = 0, p2pAt = 0, p2pBusy = false;
let timer = 0, ticking = false, again = false, fails = 0, lastOk = 0, told = false;

const note = (kind, detail = '') =>
  events.push({ kind, detail: String(detail), eid: crypto.randomUUID(), t: Date.now() });

onmessage = ({ data: m }) => {
  if (m.t === 'init') { cfg = m.cfg; token = m.token; lastOk = Date.now(); tick(); setInterval(watchScreen, 200); setInterval(watchLine, 1000); }
  else if (m.t === 'share') { share = 'on'; ext = m.ext; note('share_on'); if (ext) note('ext'); capture(m.readable); tick(); }
  else if (m.t === 'unshare') { stopCapture(); share = 'off'; note('share_off'); tick(); }
  else if (m.t === 'note') { note(m.kind, m.detail); tick(); }
  else if (m.t === 'answer') { sid = m.sid; answer = m.answer; tick(); }
  else if (m.t === 'p2p') { p2p = m.open; force = true; tick(); }
  else if (m.t === 'focus') { focus = m.on; if (focus) force = true; }
};

// ───── 화면 받기 ─────
async function capture(readable) {
  stopCapture();
  const id = ++runId;
  reader = readable.getReader();
  const rd = reader;
  for (;;) {
    let r;
    try { r = await rd.read(); } catch { break; }
    if (r.done || id !== runId) { r.value?.close(); break; }
    draw(r.value);
    r.value.close();
  }
}
function stopCapture() {
  runId++;
  if (reader) { reader.cancel().catch(() => {}); reader = null; }
  hasFrame = false; lastLuma = sentLuma = null; sentLevel = '';
}
function sized(c, w, h) {
  if (!c) c = new OffscreenCanvas(w, h);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return c;
}
function draw(f) {
  const w = f.displayWidth, h = f.displayHeight;
  if (!w || !h) return;
  const fw = Math.min(FULL_W, w), tw = Math.min(THUMB_W, w);
  full = sized(full, fw, Math.round(h * fw / w));
  thumb = sized(thumb, tw, Math.round(h * tw / w));
  const c = full.getContext('2d');
  c.imageSmoothingQuality = 'medium';
  c.drawImage(f, 0, 0, full.width, full.height);
  hasFrame = true; drawnAt = Date.now();
}

// ───── 달라졌는지 보기 ─────
function luma() {
  const tc = thumb.getContext('2d');
  tc.imageSmoothingQuality = 'medium';
  tc.drawImage(full, 0, 0, thumb.width, thumb.height);
  grid ||= new OffscreenCanvas(GW, GH);
  const g = grid.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'medium';
  g.drawImage(thumb, 0, 0, GW, GH);
  const d = g.getImageData(0, 0, GW, GH).data, o = new Uint8Array(GW * GH);
  for (let i = 0; i < o.length; i++) o[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
  return o;
}
function changed(a, b, th) {
  if (!a || !b) return GW * GH;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > th) n++;
  return n;
}
let seenAt = 0;
function watchScreen() {
  if (!hasFrame) return;
  const now = Date.now();
  if (drawnAt > seenAt) {
    seenAt = now;
    const l = luma();
    // 화면의 3분의 1 넘게 한꺼번에 바뀌면 다른 창·탭으로 넘어간 것으로 본다
    if (lastLuma && changed(l, lastLuma, 12) > GW * GH * 0.35 && now - lastSwitch > 3000) {
      lastSwitch = now; note('switch'); force = true;
      if (!p2p) tick();
    }
    lastLuma = l;
  }
  if (p2p && watch && !p2pBusy && now - p2pAt >= P2P_EVERY[focus ? 'focus' : 'thumb'] && isDue(now)) {
    p2pBusy = true; p2pAt = now;
    encode().then(async f => postMessage({ t: 'frame', w: f.w, h: f.h, sw: now - lastSwitch < 3000, blob: f.blob }))
      .catch(() => { force = true; }).finally(() => { p2pBusy = false; });
  }
}
function isDue(now) {
  if (!hasFrame) return false;
  if (force || (focus && sentLevel !== 'focus')) return true;
  const n = changed(lastLuma, sentLuma, 3);
  return n >= 2 || (n >= 1 && now - sentAt > 20000);   // 커서만 깜박이는 화면은 다시 보내지 않는다
}
async function encode() {
  const big = focus, c = big ? full : thumb;
  if (!lastLuma) lastLuma = luma();
  force = false; sentLuma = lastLuma; sentAt = Date.now(); sentLevel = big ? 'focus' : 'thumb';
  let blob = await c.convertToBlob({ type: 'image/webp', quality: big ? 0.6 : 0.5 });
  if (blob.size > 230000) blob = await c.convertToBlob({ type: 'image/webp', quality: 0.3 });
  return { blob, w: c.width, h: c.height };
}
async function b64(blob) {
  const u = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
  return btoa(s);
}

// ───── 서버에 알리기 ─────
// 오류 없이 응답만 없는 때도 있어서, 마지막으로 성공한 때부터 센다
function watchLine() {
  if (!closed && !told && Date.now() - lastOk > 9000) { told = true; postMessage({ t: 'online', on: false }); }
}
function plan(ms) { clearTimeout(timer); timer = setTimeout(tick, ms); }
async function tick() {
  if (!cfg || closed) return;
  if (ticking) { again = true; return; }
  ticking = true; again = false; clearTimeout(timer);
  const sending = events.slice(0, 50), ans = answer;
  let frame = null, ok = false;
  try {
    if (share === 'on' && watch && !p2p && isDue(Date.now())) {
      const f = await encode();
      frame = { w: f.w, h: f.h, img: await b64(f.blob) };
    }
    const now = Date.now();
    const res = await fetch(cfg.url + '/rest/v1/rpc/dbb_tick', {
      method: 'POST', signal: AbortSignal.timeout(7000),
      headers: { 'content-type': 'application/json', apikey: cfg.key, authorization: 'Bearer ' + cfg.key },
      body: JSON.stringify({
        p_token: token, p_share: share, p_via: p2p ? 'p2p' : 'db', p_ext: ext, p_frame: frame,
        p_events: sending.length ? sending.map(e => ({ kind: e.kind, detail: e.detail, eid: e.eid, ago: Math.round((now - e.t) / 1000) })) : null,
        p_sid: sid, p_answer: ans,
      }),
    });
    if (!res.ok) throw new Error('http ' + res.status);
    const r = await res.json();
    ok = true; fails = 0; lastOk = Date.now(); told = false;
    if (!r.ok) { closed = true; postMessage({ t: 'kicked' }); return; }
    events = events.filter(e => !sending.includes(e));
    if (answer === ans) answer = null;
    if (r.status === 'closed') { closed = true; stopCapture(); postMessage({ t: 'closed' }); return; }
    const began = r.watch && !watch;
    watch = r.watch;
    if (!p2p) focus = r.focus;
    if (r.offer && r.sid !== sid) { sid = r.sid; postMessage({ t: 'offer', sid: r.sid, offer: r.offer }); }
    postMessage({ t: 'online', on: true, watch, link: r.link });
    if (began || (!p2p && focus && sentLevel !== 'focus')) again = share === 'on';
  } catch {
    if (frame) force = true;        // 못 보낸 화면은 다음에 다시 보낸다
    fails++;
  } finally {
    ticking = false;
    if (!closed) plan(!ok ? Math.min(1500 * fails, 6000) : again ? 50 : p2p ? EVERY.p2p : focus ? EVERY.focus : EVERY.thumb);
  }
}
