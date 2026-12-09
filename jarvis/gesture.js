const VISION_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task';

const HOLD_MS = new Map([
  ['Closed_Fist', 1000],
  ['Open_Palm', 600],
  ['Thumb_Up', 600],
  ['Thumb_Down', 600],
]);
const COOLDOWN_MS = 2000;
const MIN_HAND_HEIGHT = 0.2;
// 실제 웹캠에서는 점수가 0.5~0.8 사이를 오간다. 0.7 로 두면 유지 시간을 채우기 어렵다.
const MIN_SCORE = 0.5;
// 인식이 이만큼 끊기는 것은 같은 자세를 유지한 것으로 친다.
const GRACE_MS = 300;
const FRAME_INTERVAL_MS = 1000 / 15;
const MAX_FRAME_GAP_MS = 450;

// 카메라 없이 같은 판정 기준을 점검할 수 있도록 시간과 손 크기를 인자로 받는다.
export function createGestureGate() {
  let pose = null;
  let since = 0;
  let seen = 0;
  let last = 0;
  let fired = false;
  let lastAction = -Infinity;

  function reset() {
    drop();
    lastAction = -Infinity;
  }

  // 유지하던 자세만 버린다. 쉬는 시간은 그대로 간다.
  function drop() {
    pose = null;
    since = 0;
    seen = 0;
    fired = false;
  }

  function update(categoryName, now, handHeight, score = 1) {
    if (!Number.isFinite(now)) return null;
    last = now;
    const next = HOLD_MS.has(categoryName) && Number.isFinite(handHeight) && handHeight >= MIN_HAND_HEIGHT
      && Number.isFinite(score) && score >= MIN_SCORE ? categoryName : null;
    if (next === pose) {
      seen = now;
    } else if (!pose || now - seen > GRACE_MS) {
      pose = next;
      since = now;
      seen = now;
      fired = false;
    }
    if (!pose || next !== pose || fired || now - since < HOLD_MS.get(pose) || now - lastAction < COOLDOWN_MS) return null;
    lastAction = now;
    fired = true;
    return pose;
  }

  // 화면에 보여 줄 지금 상태: 유지 중인 자세와 얼마나 채웠는지.
  function peek() {
    return {
      pose,
      progress: pose ? Math.min(1, (last - since) / HOLD_MS.get(pose)) : 0,
      resting: last - lastAction < COOLDOWN_MS,
    };
  }

  return { update, reset, drop, peek };
}

// 손 크기를 화면 높이에 대한 비율로 잰다. 주먹은 손 상자가 편 손의 절반쯤이라
// 손목에서 가운뎃손가락 뿌리까지 길이의 두 배(편 손 길이쯤)로도 잰다.
function handSize(landmarks, aspect) {
  if (!landmarks?.length) return 0;
  let top = Infinity;
  let bottom = -Infinity;
  let left = Infinity;
  let right = -Infinity;
  for (const point of landmarks) {
    top = Math.min(top, point.y);
    bottom = Math.max(bottom, point.y);
    left = Math.min(left, point.x);
    right = Math.max(right, point.x);
  }
  const wrist = landmarks[0];
  const knuckle = landmarks[9];
  const palm = wrist && knuckle ? Math.hypot((knuckle.x - wrist.x) * aspect, knuckle.y - wrist.y) * 2 : 0;
  return Math.max(bottom - top, (right - left) * aspect, palm);
}

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

export function createGestureController({ isOnline, onGesture, onStatus }) {
  let current = null;

  function dispose(session) {
    cancelAnimationFrame(session.frameId);
    document.removeEventListener('visibilitychange', session.visibilityChanged);
    session.stream?.getVideoTracks().forEach(track => track.removeEventListener('ended', session.cameraEnded));
    stopTracks(session.stream);
    if (session.video) {
      session.video.pause();
      session.video.srcObject = null;
    }
    session.recognizer?.close();
  }

  function finish(session, state, message) {
    if (current !== session) return;
    current = null;
    dispose(session);
    onStatus(state, message);
  }

  function analyze(session, now) {
    if (current !== session) return;
    const video = session.video;
    try {
      if (!isOnline() || document.hidden) {
        session.gate.drop();
        session.look = null;
        session.lastVideoTime = video.currentTime;
      } else if (video.readyState >= 2 && video.currentTime !== session.lastVideoTime
          && now - session.lastFrame >= FRAME_INTERVAL_MS) {
        // 끊긴 영상의 앞뒤를 한 번에 유지한 자세로 세지 않는다.
        if (now - session.lastFrame > MAX_FRAME_GAP_MS) session.gate.drop();
        session.lastFrame = now;
        session.lastVideoTime = video.currentTime;
        const result = session.recognizer.recognizeForVideo(video, now);
        const best = result.gestures[0]?.[0];
        const size = handSize(result.landmarks[0], video.videoWidth / video.videoHeight || 4 / 3);
        const action = session.gate.update(best?.categoryName, now, size, best?.score ?? 0);
        session.look = { hand: size > 0, far: size < MIN_HAND_HEIGHT, at: now, ...session.gate.peek() };
        if (action) onGesture(action);
      }
      if (current === session) session.frameId = requestAnimationFrame(session.tick);
    } catch {
      finish(session, 'error', '손동작 인식이 멈췄습니다. 설정에서 다시 켜 주세요.');
    }
  }

  async function initialize(session) {
    if (current !== session) return false;
    let errorMessage = '카메라를 열 수 없습니다. 연결 상태와 다른 앱의 카메라 사용 여부를 확인해 주세요.';
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        finish(session, 'error', '카메라를 쓰려면 HTTPS나 localhost에서 열어 주세요.');
        return false;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 15 }, facingMode: 'user' },
      });
      if (current !== session) {
        stopTracks(stream);
        return false;
      }
      session.stream = stream;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') {
        session.cameraEnded();
        return false;
      }
      track.addEventListener('ended', session.cameraEnded);
      const video = document.createElement('video');
      session.video = video;
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();
      if (current !== session) return false;

      errorMessage = '손동작 모델을 불러올 수 없습니다. 인터넷 연결을 확인한 뒤 다시 켜 주세요.';
      const { FilesetResolver, GestureRecognizer } = await import(`${VISION_URL}/vision_bundle.mjs`);
      if (current !== session) return false;
      const files = await FilesetResolver.forVisionTasks(`${VISION_URL}/wasm`);
      if (current !== session) return false;
      const recognizer = await GestureRecognizer.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL_URL },
        runningMode: 'VIDEO',
        numHands: 1,
      });
      if (current !== session) {
        recognizer.close();
        return false;
      }
      session.recognizer = recognizer;
      document.addEventListener('visibilitychange', session.visibilityChanged);
      session.frameId = requestAnimationFrame(session.tick);
      onStatus('active', '손동작 인식 중');
      return true;
    } catch (error) {
      if (error?.name === 'NotAllowedError') errorMessage = '브라우저에서 카메라 사용을 허용한 뒤 다시 켜 주세요.';
      if (error?.name === 'NotFoundError') errorMessage = '카메라를 찾을 수 없습니다. 웹캠을 연결한 뒤 다시 켜 주세요.';
      finish(session, 'error', errorMessage);
      return false;
    }
  }

  function start() {
    if (current) return current.ready;
    const session = { gate: createGestureGate(), lastFrame: -Infinity, lastVideoTime: -1, frameId: 0 };
    current = session;
    session.cameraEnded = () => finish(session, 'error', '카메라 연결이 끊겼습니다. 연결한 뒤 다시 켜 주세요.');
    session.visibilityChanged = () => { if (document.hidden) session.gate.drop(); };
    session.tick = now => analyze(session, now);
    session.ready = Promise.resolve().then(() => initialize(session));
    onStatus('starting', '카메라와 손동작 모델 준비 중');
    return session.ready;
  }

  function stop() {
    if (current) finish(current, 'off', '손동작 인식 꺼짐');
  }

  // 방금 본 화면의 판정. 준비 전이거나 0.6초 넘게 새 화면이 없으면 null.
  function peek() {
    const look = current?.recognizer ? current.look : null;
    return look && performance.now() - look.at < 600 ? look : null;
  }

  return { start, stop, peek };
}
