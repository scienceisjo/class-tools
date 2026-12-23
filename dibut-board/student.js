// 학생 화면: 입장 → 화면 공유 켜기 → 공유 유지
'use strict';
const $ = id => document.getElementById(id);
const KEY = 'dbb.student';
let me = null, worker = null, stream = null, pc = null, dc = null, ended = false;

const show = id => { for (const s of document.querySelectorAll('.pane')) s.hidden = s.id !== id; };
const rpc = async (fn, args, extra) => {
  const r = await fetch(DBB.url + '/rest/v1/rpc/' + fn, {
    method: 'POST', headers: { 'content-type': 'application/json', apikey: DBB.key, authorization: 'Bearer ' + DBB.key },
    body: JSON.stringify(args), ...extra,
  });
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
};

const WHY = {
  code: '입장 코드 확인 필요. 칠판의 숫자 6자리 다시 입력',
  closed: '이미 끝난 수행평가',
  locked: '입장 마감. 선생님께 말하기',
  input: '학번(숫자)과 이름 확인',
  name: '같은 학번이 다른 이름으로 입장해 있음. 선생님께 말하기',
  busy: '같은 학번이 이미 연결 중. 본인 기기가 아니면 선생님께 말하기',
  full: '입장 인원 초과. 선생님께 말하기',
};

// ───── 입장 ─────
async function roomInfo() {
  const c = $('code').value.trim();
  if (!/^\d{6}$/.test(c)) return;
  try {
    const r = await rpc('dbb_room_info', { p_code: c });
    if ($('code').value.trim() !== c) return;
    $('roomTitle').textContent = r.ok ? r.title : '수행평가 입장';
    $('roomClass').textContent = r.ok ? r.class_label : '';
    $('joinErr').textContent = !r.ok ? WHY.code : r.status === 'closed' ? WHY.closed : '';
  } catch { /* 입장할 때 다시 알려 준다 */ }
}
$('code').oninput = roomInfo;
$('s-join').onsubmit = async e => {
  e.preventDefault();
  $('joinErr').textContent = ''; $('joinBtn').disabled = true;
  try {
    const code = $('code').value.trim();
    const r = await rpc('dbb_join', { p_code: code, p_no: $('no').value, p_name: $('name').value });
    if (!r.ok) { $('joinErr').textContent = WHY[r.reason] || '입장 실패. 다시 시도'; return; }
    me = { code, token: r.token, no: r.no, name: r.name, title: r.title, link: r.link };
    localStorage.setItem(KEY, JSON.stringify(me));
    enter();
  } catch { $('joinErr').textContent = '인터넷 연결 확인 후 다시 입장'; }
  finally { $('joinBtn').disabled = false; }
};

function enter() {
  $('who').textContent = `${me.no} ${me.name}`;
  setLink(me.link);
  worker = new Worker('share-worker.js');
  worker.onmessage = onWorker;
  worker.postMessage({ t: 'init', cfg: { url: DBB.url, key: DBB.key }, token: me.token });
  show('s-ready');
}
function setLink(url) {
  const ok = /^https?:\/\//i.test(url || '');
  $('openLink').hidden = !ok;
  if (ok) $('openLink').href = url; else $('openLink').removeAttribute('href');
}

// ───── 공유 ─────
$('shareBtn').onclick = async () => {
  $('readyErr').textContent = ''; $('shareBtn').disabled = true;
  try {
    const st = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'monitor', frameRate: { max: 5 }, width: { max: 1920 } },
      audio: false, monitorTypeSurfaces: 'include', selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude',
    });
    const track = st.getVideoTracks()[0], kind = track.getSettings().displaySurface;
    if (kind !== 'monitor') {
      track.stop();
      worker.postMessage({ t: 'note', kind: 'wrong_surface', detail: kind === 'window' ? '창' : '탭' });
      $('readyErr').textContent = '「전체 화면」이 아닌 것을 선택함. 다시 켜고 맨 오른쪽 「전체 화면」 선택';
      return;
    }
    stream = st;
    track.onended = () => stopShare(true);
    track.contentHint = 'detail';
    const { readable } = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 });
    worker.postMessage({ t: 'share', readable, ext: !!window.screen.isExtended }, [readable]);
    document.title = '공유 중, 디벗 공유보드';
    onState(true, false);
    show('s-on');
  } catch (e) {
    $('readyErr').textContent = e.name === 'NotAllowedError'
      ? '공유가 켜지지 않음. 버튼을 다시 누르고 「전체 화면」 선택'
      : '화면 공유 오류. 선생님께 말하기 (' + e.name + ')';
  } finally { $('shareBtn').disabled = false; }
};

function stopShare(tell) {
  closePeer();
  stream?.getTracks().forEach(t => { t.onended = null; t.stop(); });
  stream = null;
  if (ended || !tell) return;
  worker.postMessage({ t: 'unshare' });
  document.title = '공유 꺼짐! 디벗 공유보드';
  $('readyTitle').textContent = '화면 공유가 꺼짐';
  $('readyErr').textContent = '바로 다시 켜기. 꺼진 시각은 선생님 화면에 표시됨';
  show('s-ready');
}

function onState(online, watch) {
  $('onState').className = 'live' + (online ? '' : ' bad');
  $('onState').textContent = !online ? '인터넷 끊김. 자동으로 다시 연결하는 중 (이 창 그대로 두기)'
    : watch ? '선생님 화면에 연결됨' : '연결됨. 선생님 화면을 기다리는 중';
}

function onWorker({ data: m }) {
  if (m.t === 'online') { onState(m.on, m.watch); if (m.on) setLink(m.link); }
  else if (m.t === 'offer') answerOffer(m.sid, m.offer);
  else if (m.t === 'frame') sendFrame(m);
  else if (m.t === 'closed') finish('수행평가 종료', '화면 공유 꺼짐. 이 창을 닫아도 됨.');
  else if (m.t === 'kicked') finish('연결 해제됨', '선생님이 연결을 해제했거나 다른 기기에서 다시 입장함. 계속하려면 다시 입장', true);
}
function finish(title, msg, rejoin) {
  ended = true; stopShare(false); worker.terminate(); localStorage.removeItem(KEY);
  document.title = title + ', 디벗 공유보드';
  $('endTitle').textContent = title; $('endMsg').textContent = msg;
  if (rejoin) {
    const a = document.createElement('a');
    a.className = 'go'; a.textContent = '다시 입장'; a.href = 'index.html?code=' + me.code;
    $('endMsg').after(a);
  }
  show('s-end');
}

// ───── 선생님 기기와 직접 연결 (안 되면 작업자가 DB로 보낸다) ─────
async function answerOffer(sid, offer) {
  closePeer();
  if (!stream) return;
  const p = pc = new RTCPeerConnection({ iceServers: DBB.ice });
  p.ondatachannel = ({ channel }) => {
    if (p !== pc) return;
    dc = channel;
    const opened = () => worker.postMessage({ t: 'p2p', open: true });
    channel.readyState === 'open' ? opened() : (channel.onopen = opened);
    channel.onmessage = ({ data }) => { try { worker.postMessage({ t: 'focus', on: !!JSON.parse(data).focus }); } catch { /* 무시 */ } };
    channel.onclose = () => { if (p === pc) closePeer(); };
  };
  p.onconnectionstatechange = () => { if (p === pc && ['failed', 'closed', 'disconnected'].includes(p.connectionState)) closePeer(); };
  try {
    await p.setRemoteDescription({ type: 'offer', sdp: offer });
    await p.setLocalDescription(await p.createAnswer());
    await iceDone(p);
    if (p === pc) worker.postMessage({ t: 'answer', sid, answer: p.localDescription.sdp });
  } catch { if (p === pc) closePeer(); }
}
const iceDone = p => p.iceGatheringState === 'complete' ? null : new Promise(ok => {
  const t = setTimeout(ok, 2500);
  p.addEventListener('icegatheringstatechange', () => { if (p.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
});
function closePeer() {
  if (!pc) return;
  const p = pc; pc = dc = null; p.close();
  if (!ended) worker.postMessage({ t: 'p2p', open: false });
}
async function sendFrame(m) {
  const c = dc;
  if (!c || c.readyState !== 'open' || c.bufferedAmount > 600000) return;
  const buf = new Uint8Array(await m.blob.arrayBuffer()), out = new Uint8Array(buf.length + 5), v = new DataView(out.buffer);
  v.setUint16(0, m.w); v.setUint16(2, m.h); v.setUint8(4, m.sw ? 1 : 0); out.set(buf, 5);
  try { c.send(out); } catch { /* 다음 화면에서 다시 */ }
}

// ───── 창을 닫을 때 ─────
addEventListener('beforeunload', e => { if (stream && !ended) e.preventDefault(); });
addEventListener('pagehide', () => {
  if (!me || ended || !worker) return;
  rpc('dbb_tick', { p_token: me.token, p_share: stream ? 'off' : 'none',
    p_events: stream ? [{ kind: 'leave', eid: crypto.randomUUID(), ago: 0 }] : null }, { keepalive: true }).catch(() => {});
});
addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

// ───── 시작 ─────
(() => {
  if (!navigator.mediaDevices?.getDisplayMedia || !('MediaStreamTrackProcessor' in window)) return show('s-no');
  const code = (new URLSearchParams(location.search).get('code') || '').replace(/\D/g, '').slice(0, 6);
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* 없음 */ }
  if (saved?.token && (!code || code === saved.code)) {       // 새로고침해도 다시 입장하지 않는다
    me = saved; enter();
    $('readyTitle').textContent = '화면 공유 다시 켜기';
    return;
  }
  $('code').value = code; show('s-join'); roomInfo();
  (code ? $('no') : $('code')).focus();
})();
