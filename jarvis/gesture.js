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
const MIN_SCORE = 0.7;
const FRAME_INTERVAL_MS = 1000 / 15;
const MAX_FRAME_GAP_MS = 450;

// 카메라 없이 같은 판정 기준을 점검할 수 있도록 시간과 손 크기를 인자로 받는다.
export function createGestureGate() {
  let pose = null;
  let since = 0;
  let fired = false;
  let lastAction = -Infinity;

  function reset() {
    pose = null;
    since = 0;
    fired = false;
    lastAction = -Infinity;
  }

  function update(categoryName, now, handHeight, score = 1) {
    if (!Number.isFinite(now)) return null;
    const next = HOLD_MS.has(categoryName) && Number.isFinite(handHeight) && handHeight >= MIN_HAND_HEIGHT
      && Number.isFinite(score) && score >= MIN_SCORE ? categoryName : null;
    if (pose !== next) {
      pose = next;
      since = now;
      fired = false;
    }
    if (!pose || fired || now - since < HOLD_MS.get(pose) || now - lastAction < COOLDOWN_MS) return null;
    lastAction = now;
    fired = true;
    return pose;
  }

  return { update, reset };
}

function handHeight(landmarks) {
  if (!landmarks?.length) return 0;
  let top = Infinity;
  let bottom = -Infinity;
  for (const point of landmarks) {
    top = Math.min(top, point.y);
    bottom = Math.max(bottom, point.y);
  }
  return bottom - top;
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
        session.gate.update(null, now, 0);
        session.lastVideoTime = video.currentTime;
      } else if (video.readyState >= 2 && video.currentTime !== session.lastVideoTime
          && now - session.lastFrame >= FRAME_INTERVAL_MS) {
        // 끊긴 영상의 앞뒤를 한 번에 유지한 자세로 세지 않는다.
        if (now - session.lastFrame > MAX_FRAME_GAP_MS) session.gate.update(null, now, 0);
        session.lastFrame = now;
        session.lastVideoTime = video.currentTime;
        const result = session.recognizer.recognizeForVideo(video, now);
        const best = result.gestures[0]?.[0];
        const action = session.gate.update(best?.categoryName, now, handHeight(result.landmarks[0]), best?.score ?? 0);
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
    session.visibilityChanged = () => { if (document.hidden) session.gate.update(null, performance.now(), 0); };
    session.tick = now => analyze(session, now);
    session.ready = Promise.resolve().then(() => initialize(session));
    onStatus('starting', '카메라와 손동작 모델 준비 중');
    return session.ready;
  }

  function stop() {
    if (current) finish(current, 'off', '손동작 인식 꺼짐');
  }

  return { start, stop };
}
