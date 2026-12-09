import { rawFetch } from './api.js';
// 서버가 만든 WAV(내 목소리)를 브라우저에서 재생한다. 입모양 애니메이션용 음량도 제공.
let ctx = null;
const bufferCache = new Map();

export function audioContext() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// speaker 1 = 내 목소리 파일, 2·3 = 서버가 타입캐스트로 만든 음성
export async function fetchSpeech(text, speaker = 1) {
  const key = `${speaker}|${text}`;
  if (bufferCache.has(key)) return bufferCache.get(key);
  const p = (async () => {
    const res = await rawFetch('/tts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, speaker }),
    });
    if (!res.ok) {
      let msg = '음성 생성 실패';
      try { msg = (await res.json()).error || msg; } catch {}
      throw new Error(msg);
    }
    const arr = await res.arrayBuffer();
    return await audioContext().decodeAudioData(arr);
  })();
  bufferCache.set(key, p);
  p.catch(() => bufferCache.delete(key));
  return p;
}

/**
 * 재생. onLevel(0~1)로 실시간 음량을 넘긴다.
 * opts.muffled: 문 너머에서 들리는 소리처럼 저역 통과 필터
 */
export async function playSpeech(text, { onLevel, muffled = false, signal, speaker = 1 } = {}) {
  const buf = await fetchSpeech(text, speaker);
  const ac = audioContext();
  const src = ac.createBufferSource();
  src.buffer = buf;
  const analyser = ac.createAnalyser();
  analyser.fftSize = 512;
  let node = src;
  if (muffled) {
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 900;
    const g = ac.createGain(); g.gain.value = 0.7;
    src.connect(lp); lp.connect(g); node = g;
  } else {
    // 방 울림 살짝
    const g = ac.createGain(); g.gain.value = 1.0;
    src.connect(g); node = g;
  }
  node.connect(analyser);
  analyser.connect(ac.destination);
  const data = new Uint8Array(analyser.fftSize);
  let raf = 0;
  const tick = () => {
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
    onLevel && onLevel(Math.min(1, Math.sqrt(sum / data.length) * 4.5));
    raf = requestAnimationFrame(tick);
  };
  return new Promise((resolve) => {
    src.onended = () => { cancelAnimationFrame(raf); onLevel && onLevel(0); resolve(); };
    if (signal) signal.addEventListener('abort', () => { try { src.stop(); } catch {} });
    src.start();
    tick();
  });
}

// ───────────────────────── 엣지 브라우저 음성 (speechSynthesis) ─────────────────────────
// 면접관 2·3은 브라우저 음성으로 말한다. 서버(/api/tts)로는 보내지 않는다.
const synth = window.speechSynthesis || null;
let voicesP = null;
const liveUtterances = new Set(); // 크롬 계열에서 onend가 사라지는 GC 문제 방지용 참조

/** 음성 목록. voiceschanged 이벤트를 기다려야 채워진다(최대 timeoutMs). */
export function loadVoices(timeoutMs = 4000) {
  if (!synth) return Promise.resolve([]);
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  if (!voicesP) {
    voicesP = new Promise((resolve) => {
      const done = () => { const v = synth.getVoices(); if (v.length) { synth.removeEventListener('voiceschanged', done); clearTimeout(h); resolve(v); } };
      const h = setTimeout(() => { synth.removeEventListener('voiceschanged', done); voicesP = null; resolve(synth.getVoices()); }, timeoutMs);
      synth.addEventListener('voiceschanged', done);
    });
  }
  return voicesP;
}

const isKo = (v) => /^ko([-_]|$)/i.test(v.lang || '');
// 한국어 Windows의 엣지는 음성 이름을 한글로 보여 준다 (예: "Microsoft 선히 Online (Natural) - Korean (Korea)")
const VOICE_ALIASES = { sunhi: ['선히'], injoon: ['인준'], hyunsu: ['현수'], heami: ['해미'] };
const nameHas = (v, key) => {
  const hay = `${v.name} ${v.voiceURI || ''}`.toLowerCase();
  return [key, ...(VOICE_ALIASES[key] || [])].some((k) => hay.includes(k));
};

/**
 * 이름에 key(예: SunHi)가 들어간 ko-KR 음성을 찾는다. 없으면 avoid에 없는 다른 ko-KR 음성으로 대체.
 * 반환: { voice, found(이름 일치 여부), name }
 */
export async function resolveVoice(key, avoid = []) {
  const voices = await loadVoices();
  const ko = voices.filter(isKo);
  const k = (key || '').toLowerCase();
  const hit = k && ko.find((v) => nameHas(v, k));
  if (hit) return { voice: hit, found: true, name: hit.name };
  const avoidNames = new Set(avoid.filter(Boolean));
  // 기기 음성 중 고음질(아이패드 '향상됨/고품질', 엣지·크롬 온라인 음성)을 먼저 고른다
  const score = (v) => (/premium|고품질/i.test(v.name) ? 3 : /enhanced|향상/i.test(v.name) ? 2 : /natural|online|google/i.test(v.name) ? 1 : 0);
  const ranked = [...ko].sort((a, b) => score(b) - score(a));
  const alt = ranked.find((v) => !avoidNames.has(v.name)) || ranked[0] || null;
  return { voice: alt, found: false, name: alt ? alt.name : '' };
}

/** iPad·iPhone Safari는 첫 음성을 사용자 터치 안에서 내야 이후 음성이 나온다. 버튼 클릭 때 부른다. */
export function primeSpeech() {
  if (!synth) return;
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; u.lang = 'ko-KR'; synth.speak(u); } catch {}
  loadVoices();
}

/** 지금 나오는 브라우저 음성을 멈춘다. */
export function stopEdge() { try { synth && synth.cancel(); } catch {} }

/**
 * 브라우저 음성으로 말하기. voice는 SpeechSynthesisVoice 또는 이름 문자열.
 * speechSynthesis는 음량을 줄 수 없어서, 말하는 동안 0.3~0.8 사이로 빠르게 흔들고
 * 단어 경계(onboundary)마다 순간적으로 크게 올려 입모양을 흉내 낸다.
 */
export async function speakEdge(text, voice, { onLevel, signal, pitch = 1.0 } = {}) {
  if (!synth) throw new Error('이 브라우저는 음성 합성을 지원하지 않습니다.');
  let v = voice;
  if (typeof voice === 'string') v = (await resolveVoice(voice)).voice;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ko-KR'; u.rate = 1.0; u.pitch = pitch;
  if (v) u.voice = v;
  liveUtterances.add(u);
  return new Promise((resolve, reject) => {
    let level = 0, boost = 0, timer = 0, guard = 0, finished = false;
    const startWobble = () => {
      if (timer) return;
      timer = setInterval(() => {
        boost *= 0.6;
        level = Math.min(1, 0.3 + Math.random() * 0.5 + boost);
        onLevel && onLevel(level);
      }, 70);
    };
    const finish = (err) => {
      if (finished) return;
      finished = true;
      clearInterval(timer); clearTimeout(guard); liveUtterances.delete(u);
      onLevel && onLevel(0);
      err ? reject(err) : resolve();
    };
    u.onstart = startWobble;
    u.onboundary = () => { startWobble(); boost = 0.35; };
    u.onend = () => finish();
    u.onerror = (e) => (e.error === 'interrupted' || e.error === 'canceled') ? finish() : finish(new Error('브라우저 음성 오류: ' + e.error));
    // onend가 오지 않는 경우 대비: 글자 수로 넉넉히 잡은 시간 뒤에 끝낸다
    guard = setTimeout(() => { stopEdge(); finish(); }, 8000 + text.length * 300);
    if (signal) signal.addEventListener('abort', () => { stopEdge(); finish(); });
    if (synth.speaking || synth.pending) synth.cancel(); // 앞에 남은 발화 정리
    synth.speak(u);
  });
}
