// 지원자 답변 듣기: 브라우저 음성 인식(ko-KR) + 마이크 음량으로 말 끝 감지.
// 인식 결과는 화면에 표시하지 않는다(실제 면접처럼). 오인식은 서버(Claude)가 보정한다.

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const sttSupported = !!SR;

export class Listener {
  constructor() {
    this.stream = null;
    this.analyser = null;
    this.level = 0;
    this.onLevel = null;
    this._active = null;
  }

  async initMic() {
    if (this.stream) return true;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const src = ac.createMediaStreamSource(this.stream);
    this.analyser = ac.createAnalyser();
    this.analyser.fftSize = 1024;
    src.connect(this.analyser);
    const data = new Uint8Array(this.analyser.fftSize);
    const loop = () => {
      this.analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
      this.level = Math.min(1, Math.sqrt(sum / data.length) * 6);
      this.onLevel && this.onLevel(this.level);
      requestAnimationFrame(loop);
    };
    loop();
    return true;
  }

  /**
   * 한 번의 답변을 듣는다.
   * @returns Promise<{text, duration, spoke}>
   *  - silenceMs: 말한 뒤 이 시간만큼 조용하면 답변 끝
   *  - maxWaitMs: 아무 말도 없으면 이 시간 뒤 종료(무응답)
   *  - maxMs: 최대 답변 길이
   */
  listen({ silenceMs = 2800, maxWaitMs = 25000, maxMs = 180000, voiceThreshold = 0.09, useLevel = true, minVoicedMs = 450 } = {}) {
    if (this._active) this._active.finish();
    const startedAt = performance.now();
    let firstVoiceAt = 0;
    let lastActivity = 0;
    let finals = [];
    let interim = '';
    let done = false;
    let rec = null;
    let voicedMs = 0;
    let lastTick = performance.now();

    return new Promise((resolve) => {
      const finish = () => {
        if (done) return;
        done = true;
        clearInterval(timer);
        try { rec && rec.stop(); } catch {}
        this._active = null;
        const text = (finals.join(' ') + ' ' + interim).replace(/\s+/g, ' ').trim();
        const end = lastActivity || performance.now();
        resolve({ text, duration: firstVoiceAt ? Math.max(0, (end - firstVoiceAt) / 1000) : 0, spoke: !!firstVoiceAt || !!text });
      };
      this._active = { finish, pushText: (t) => { finals.push(t); lastActivity = performance.now(); firstVoiceAt ||= lastActivity; } };

      if (SR) {
        const start = () => {
          rec = new SR();
          rec.lang = 'ko-KR';
          rec.continuous = true;
          rec.interimResults = true;
          rec.onresult = (e) => {
            interim = '';
            for (let i = e.resultIndex; i < e.results.length; i++) {
              const r = e.results[i];
              if (r.isFinal) finals.push(r[0].transcript.trim());
              else interim += r[0].transcript;
            }
            lastActivity = performance.now();
            firstVoiceAt ||= lastActivity;
          };
          rec.onerror = () => {};
          rec.onend = () => {
            if (interim) { finals.push(interim.trim()); interim = ''; }
            if (!done) { try { start(); } catch {} } // 크롬은 중간에 끊기므로 다시 시작
          };
          try { rec.start(); } catch {}
        };
        start();
      }

      const timer = setInterval(() => {
        const now = performance.now();
        const step = now - lastTick; lastTick = now;
        // 짧은 소음(기침·의자 소리)은 무시: 목소리가 일정 시간 이상 이어져야 '말하기 시작'으로 본다
        if (useLevel && this.level > voiceThreshold) {
          voicedMs += step;
          if (voicedMs >= minVoicedMs || firstVoiceAt) { lastActivity = now; firstVoiceAt ||= now - voicedMs; }
        } else if (!firstVoiceAt) voicedMs = Math.max(0, voicedMs - step * 0.5);
        if (firstVoiceAt && now - lastActivity > silenceMs) finish();
        else if (!firstVoiceAt && now - startedAt > maxWaitMs) finish();
        else if (now - startedAt > maxMs) finish();
      }, 120);
    });
  }

  /** 지금 듣고 있는 답변을 즉시 끝낸다 (스페이스바 / 시간 종료) */
  stop() { this._active && this._active.finish(); }

  /** 음성 인식을 못 쓰는 브라우저용 입력 */
  pushTyped(text) { this._active && this._active.pushText(text); }

  get listening() { return !!this._active; }
}
