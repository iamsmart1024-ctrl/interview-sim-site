import { api, esc, CLOUD } from './api.js';
import { audioContext, fetchSpeech, playSpeech, primeSpeech, resolveVoice, speakEdge, stopEdge } from './audio.js';
import { Listener, sttSupported } from './speech.js';
import { renderAdmin } from './admin.js';

const view = document.getElementById('view');
const topbar = document.getElementById('topbar');
const state = { me: null, universities: null, status: null };
let cleanup = null;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), ms);
}

// ───────────────────────── 상태 칩 ─────────────────────────
async function refreshStatus() {
  try {
    const s = state.status = await api('/status');
    const tts = $('#chip-tts');
    const map = { ready: ['내 목소리 준비됨', 'ok'], loading: ['음성 모델 불러오는 중', 'warn'], idle: ['음성 대기', 'warn'], error: ['음성 오류', 'err'], off: ['음성 꺼짐', 'err'] };
    const [txt, cls] = map[s.tts.state] || ['음성 ?', 'warn'];
    tts.textContent = s.tts.engine === 'mock' && s.tts.state === 'ready' ? '테스트 음성(신호음)' : txt;
    tts.className = 'chip ' + (s.tts.engine === 'mock' ? 'warn' : cls);
    tts.title = s.tts.error || JSON.stringify(s.tts.detail || {});
    const ai = $('#chip-ai');
    ai.textContent = s.claude.enabled ? 'Claude 연결됨' : '예시·로컬 모드';
    ai.className = 'chip ' + (s.claude.enabled ? 'ok' : 'warn');
    ai.title = s.claude.reason || '';
    return s;
  } catch { return null; }
}
setInterval(() => { if (state.me) refreshStatus(); }, 5000);

// ───────────────────────── 면접관별 목소리 ─────────────────────────
// 서버 .env 의 INTERVIEWER_VOICES (기본 1:qwen, 2:edge:SunHi, 3:edge:InJoon)
const SEAT = { 1: '가운데 위원장', 2: '왼쪽', 3: '오른쪽' };
async function interviewerVoices(cfg) {
  const out = {};
  const used = [];
  for (const n of [1, 2, 3]) {
    const c = (cfg && cfg[n]) || { engine: 'qwen', voice: '' };
    if (c.engine === 'edge' || c.engine === 'server') {
      const r = await resolveVoice(c.voice, used); // 못 찾으면 아직 안 쓴 다른 ko-KR 음성으로 대체
      if (r.name) used.push(r.name);
      // 패드처럼 한국어 음성이 하나뿐이면 면접관 2·3이 같은 목소리가 되므로 높낮이로 구분
      const same = out[2] && out[2].name && out[2].name === r.name;
      out[n] = { engine: 'edge', key: c.voice, voice: r.voice, found: r.found, name: r.name, pitch: same ? 0.85 : (n === 2 && !r.found ? 1.15 : 1.0) };
      // 타입캐스트: 서버가 음성을 만들고, 실패하면 위의 브라우저 음성으로 대신 말한다
      if (c.engine === 'server') out[n] = { ...out[n], engine: 'server', found: true, name: c.source === 'typecast' ? '타입캐스트 ' + (state.status?.typecast?.names?.[n] || '') : `서버 음성 ${c.voice} (실패 시 기기 음성: ${r.name || '기본'})` };
    } else out[n] = { engine: 'qwen' };
  }
  return out;
}
/** 면접관 번호에 맞는 엔진으로 말하기: qwen → 서버 WAV(내 목소리), edge → 브라우저 음성 */
function speakAs(voices, speaker, text, opts = {}) {
  const v = voices && voices[speaker];
  if (v && v.engine === 'edge') return speakEdge(text, v.voice || v.key, { onLevel: opts.onLevel, signal: opts.signal, pitch: v.pitch || 1.0 });
  if (v && v.engine === 'server') return playSpeech(text, { ...opts, speaker }).catch((e) => {
    if (opts.signal?.aborted) throw e;
    console.warn('서버 음성 실패 → 기기 음성', e.message);
    return speakEdge(text, v.voice || v.key, { onLevel: opts.onLevel, signal: opts.signal, pitch: v.pitch || 1.0 });
  });
  return playSpeech(text, opts).catch(async (e) => {
    if (opts.signal?.aborted) throw e;
    // 내 목소리 파일이 없는 문장(클라우드) → 브라우저 한국어 음성으로 대신 말한다
    const r = await resolveVoice('Hyunsu', []);
    return speakEdge(text, r.voice || 'Hyunsu', { onLevel: opts.onLevel, signal: opts.signal });
  });
}

async function universities() {
  if (!state.universities) state.universities = await api('/universities');
  return state.universities;
}

// ───────────────────────── 라우터 ─────────────────────────
const routes = {
  login: renderLogin, signup: renderSignup, home: renderHome, setup: renderSetup, select: renderSelect,
  interview: renderInterview, report: renderReport, history: renderHistory, voice: renderVoice,
  tickets: renderTickets, admin: () => renderAdmin(view, { toast, me: state.me }),
};

// 티켓 표시 (클라우드에서만. 관리자는 무제한)
function showTickets() {
  const me = state.me; if (!me) return;
  const on = CLOUD && me.tickets !== undefined;
  $('#chip-tickets').classList.toggle('hidden', !on);
  $('#nav-tickets').classList.toggle('hidden', !on);
  $('#nav-admin').classList.toggle('hidden', !me.is_admin);
  if (on) { const t = $('#chip-tickets'); t.textContent = me.is_admin ? '🎟 관리자' : `🎟 티켓 ${me.tickets}장`; t.className = 'chip ' + (me.is_admin || me.tickets > 0 ? 'ok' : 'warn'); }
}
async function refreshMe() { try { state.me = (await api('/me')).user; showTickets(); } catch {} }

async function router() {
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  const [name = 'home', arg] = location.hash.replace(/^#\/?/, '').split('/');
  const isAuth = name === 'login' || name === 'signup';
  if (!state.me && !isAuth) {
    try { const r = await api('/me'); state.me = r.user; } catch { location.hash = '#/login'; return; }
  }
  if (state.me && isAuth) { location.hash = '#/home'; return; }
  topbar.classList.toggle('hidden', isAuth || name === 'interview');
  if (state.me) {
    $('#me-name').textContent = state.me.name + ' 님';
    showTickets();
    if (CLOUD && !isAuth) refreshMe();
    $$('.topbar nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#/' + name));
    refreshStatus();
  }
  view.innerHTML = '';
  window.scrollTo(0, 0);
  await (routes[name] || renderHome)(arg);
}
window.addEventListener('hashchange', router);
$('#btn-logout').onclick = async () => { await api('/logout', { method: 'POST' }); state.me = null; location.hash = '#/login'; };

// ───────────────────────── 로그인 / 회원가입 ─────────────────────────
function authShell(inner) {
  view.innerHTML = `
  <section class="auth">
    <div class="auth-hero"><div class="hero-door"></div>
      <h1>문을 열고 들어가는 순간부터,<br>실전입니다.</h1>
      <p>내 생기부와 지원 대학의 실제 기출을 바탕으로<br>면접관 3명이 1인칭 면접장에서 질문합니다.<br>끝나면 답변 기록과 상세 피드백 보고서를 드려요.</p>
    </div>
    <div class="auth-form"><div class="auth-card panel">${inner}</div></div>
  </section>`;
}

function renderLogin() {
  authShell(`
    <h2>로그인</h2><p class="sub small">면접실에 오신 걸 환영합니다.</p>
    <form id="f">
      <label class="field"><span>아이디</span><input type="text" name="username" autocomplete="username" required></label>
      <label class="field"><span>비밀번호</span><input type="password" name="password" autocomplete="current-password" required></label>
      <div class="err" id="err"></div>
      <button class="btn" style="width:100%">로그인</button>
    </form>
    <div class="switch">처음이신가요? <a href="#/signup">회원가입</a></div>`);
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    try { await api('/login', { method: 'POST', body: fd }); state.me = (await api('/me')).user; location.hash = '#/home'; }
    catch (err) { $('#err').textContent = err.message; }
  };
}

async function renderSignup() {
  if (!state.status) await refreshStatus();
  authShell(`
    <h2>회원가입</h2><p class="sub small">${CLOUD ? '계정과 면접 기록은 Supabase에 저장됩니다.' : '계정 정보는 이 PC에만 저장됩니다.'}</p>
    <form id="f">
      <label class="field"><span>이름</span><input type="text" name="name" maxlength="20" required></label>
      <label class="field"><span>아이디 (영문·숫자 4~20자)</span><input type="text" name="username" autocomplete="username" required></label>
      <label class="field"><span>비밀번호 (8자 이상)</span><input type="password" name="password" autocomplete="new-password" required></label>
      <label class="field"><span>비밀번호 확인</span><input type="password" name="password2" autocomplete="new-password" required></label>
      ${state.status?.signup_code ? '<label class="field"><span>가입 코드</span><input type="text" name="code" required></label>' : ''}
      <div class="err" id="err"></div>
      <button class="btn" style="width:100%">가입하고 시작하기</button>
    </form>
    <div class="switch">이미 계정이 있나요? <a href="#/login">로그인</a></div>`);
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    if (fd.password !== fd.password2) { $('#err').textContent = '비밀번호가 서로 다릅니다.'; return; }
    try { await api('/signup', { method: 'POST', body: fd }); state.me = (await api('/me')).user; location.hash = '#/home'; }
    catch (err) { $('#err').textContent = err.message; }
  };
}

// ───────────────────────── 홈: 면접 종류 선택 ─────────────────────────
async function renderHome() {
  view.innerHTML = `
  <div class="wrap">
    <h1>어떤 면접을 준비할까요?</h1>
    <p class="sub">먼저 면접 종류를 고르고, 수시 지원 카드와 생기부를 등록하세요.</p>
    <div class="modes">
      <div class="mode" id="m-record">
        <span class="badge gold">지금 이용 가능</span>
        <div class="icon">📄</div>
        <h2>생기부 기반 면접</h2>
        <p>내 학교생활기록부와 지원 대학·학과의 기출 특징을 바탕으로, 면접관 3명이 돌아가며 질문하고 꼬리질문으로 파고듭니다.</p>
      </div>
      <div class="mode disabled" id="m-mmi">
        <span class="badge">준비 중</span>
        <div class="icon">🧩</div>
        <h2>MMI 면접</h2>
        <p>다중미니면접(상황·윤리·제시문). 지원 카드에서 MMI 대학을 미리 체크해 두면 열리는 대로 바로 연습할 수 있어요.</p>
      </div>
    </div>
  </div>`;
  $('#m-record').onclick = () => { location.hash = '#/setup'; };
  $('#m-mmi').onclick = () => toast('MMI 면접은 다음 단계에서 만들 예정입니다.');
}

// ───────────────────────── 지원 카드 + 생기부 ─────────────────────────
function cardHTML(c, { actions = true, pick = false } = {}) {
  return `
  <div class="ucard ${pick ? 'pick' : ''}" data-id="${c.id}">
    <div class="slot">CARD ${c.slot}</div>
    <div class="uname">${esc(c.university)}</div>
    <div class="dept">${esc(c.department)}${c.admission ? ` · <span class="muted">${esc(c.admission)}</span>` : ''}</div>
    <div class="tags">
      <span class="tag ${c.has_record_interview ? 'on' : ''}">생기부 기반 면접</span>
      <span class="tag ${c.has_mmi ? 'on blue' : ''}">MMI</span>
      <span class="tag">면접 ${c.duration_min}분</span>
    </div>
    <div class="facts" data-facts></div>
    ${actions ? `<div class="actions"><button class="btn ghost sm" data-edit>수정</button><button class="btn danger sm" data-del>삭제</button></div>` : ''}
  </div>`;
}

async function fillFacts(root, cards) {
  const unis = await universities();
  for (const c of cards) {
    const el = $(`.ucard[data-id="${c.id}"] [data-facts]`, root);
    const u = unis.find((x) => x.name === c.university);
    if (!el) continue;
    if (!u) { el.textContent = '기출 자료에 없는 대학입니다. 일반 질문 위주로 진행합니다.'; continue; }
    try {
      const d = await api(`/universities/${u.id}?department=${encodeURIComponent(c.department)}`);
      const head = d.report?.difficulty?.headline;
      el.innerHTML = `기출 ${u.question_count}건${d.department_match ? ` · 학과 기출 <b>${esc(d.department_match)}</b>` : ' · 학과 기출 없음(대학 공통 활용)'}${head ? `<br>${esc(head)}` : ''}`;
    } catch {}
  }
}

async function renderSetup() {
  view.innerHTML = `
  <div class="wrap">
    <h1>수시 지원 카드 · 생기부</h1>
    <p class="sub">지원한 대학을 최대 6장까지 등록하고, 생기부 기반 면접 / MMI가 있는 곳에 체크하세요. 둘 다 있으면 둘 다 체크하면 됩니다.</p>
    <div class="cards" id="cards"></div>
    <div class="spacer"></div><div class="spacer"></div>
    <div class="grid2">
      <div class="panel">
        <h2>생기부 PDF</h2>
        <div id="rec"></div>
      </div>
      <div class="panel">
        <h2>면접 시작</h2>
        <p class="muted" style="line-height:1.7">카드와 생기부를 등록했다면 생기부 기반 면접을 시작하세요. 다음 화면에서 어느 대학을 대비할지 고릅니다.</p>
        <button class="btn lg" id="go">생기부 기반 면접 하기 →</button>
        <p class="small muted" style="margin-top:14px">헤드셋(이어폰+마이크)을 쓰면 면접관 목소리가 마이크로 다시 들어가지 않아 인식이 더 정확합니다. 크롬 또는 엣지 브라우저를 권장합니다.</p>
      </div>
    </div>
  </div>`;
  $('#go').onclick = () => { location.hash = '#/select'; };
  await Promise.all([loadCards(), loadRecord()]);
}

async function loadCards() {
  const cards = await api('/cards');
  const el = $('#cards');
  el.innerHTML = cards.map((c) => cardHTML(c)).join('') + (cards.length < 6 ? `<div class="ucard empty" id="add"><div><div style="font-size:30px;text-align:center">＋</div>지원 카드 추가 (${cards.length}/6)</div></div>` : '');
  $$('[data-edit]', el).forEach((b) => b.onclick = () => openCardModal(cards.find((c) => c.id == b.closest('.ucard').dataset.id)));
  $$('[data-del]', el).forEach((b) => b.onclick = async () => {
    if (!confirm('이 카드를 삭제할까요?')) return;
    await api('/cards/' + b.closest('.ucard').dataset.id, { method: 'DELETE' }); loadCards();
  });
  const add = $('#add'); if (add) add.onclick = () => openCardModal(null);
  fillFacts(el, cards);
}

async function openCardModal(card) {
  const unis = await universities();
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `
  <div class="modal panel">
    <h2>${card ? '지원 카드 수정' : '지원 카드 추가'}</h2>
    <form id="cf">
      <label class="field"><span>대학</span><input type="text" name="university" list="ulist" required value="${esc(card?.university || '')}" placeholder="예: 경희대학교"></label>
      <datalist id="ulist">${unis.map((u) => `<option value="${esc(u.name)}">기출 ${u.question_count}건</option>`).join('')}</datalist>
      <label class="field"><span>학과·모집단위</span><input type="text" name="department" list="dlist" required value="${esc(card?.department || '')}"></label>
      <datalist id="dlist"></datalist>
      <label class="field"><span>전형명 (선택)</span><input type="text" name="admission" value="${esc(card?.admission || '')}" placeholder="예: 네오르네상스"></label>
      <div class="grid2" style="gap:10px;margin-bottom:14px">
        <label class="check ${card?.has_record_interview ? 'on' : ''}"><input type="checkbox" name="has_record_interview" ${card?.has_record_interview ? 'checked' : ''}> 생기부 기반 면접</label>
        <label class="check ${card?.has_mmi ? 'on' : ''}"><input type="checkbox" name="has_mmi" ${card?.has_mmi ? 'checked' : ''}> MMI 면접</label>
      </div>
      <label class="field"><span>면접 시간(분) — 모집요강의 1인당 면접 시간</span><input type="number" name="duration_min" min="3" max="40" value="${card?.duration_min || 10}"></label>
      <div class="err" id="cerr"></div>
      <div class="row between"><button type="button" class="btn ghost" id="cancel">취소</button><button class="btn">저장</button></div>
    </form>
  </div>`;
  document.body.appendChild(bg);
  const f = $('#cf', bg);
  const setDepts = () => {
    const u = unis.find((x) => x.name === f.university.value.trim());
    $('#dlist', bg).innerHTML = (u ? u.departments : []).map((d) => `<option value="${esc(d)}">`).join('');
  };
  f.university.addEventListener('input', setDepts); setDepts();
  $$('.check input', bg).forEach((i) => i.onchange = () => i.parentElement.classList.toggle('on', i.checked));
  $('#cancel', bg).onclick = () => bg.remove();
  bg.addEventListener('click', (e) => { if (e.target === bg) bg.remove(); });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = {
      university: f.university.value.trim(), department: f.department.value.trim(), admission: f.admission.value.trim(),
      has_record_interview: f.has_record_interview.checked, has_mmi: f.has_mmi.checked, duration_min: Number(f.duration_min.value || 10),
    };
    if (!body.has_record_interview && !body.has_mmi) { $('#cerr', bg).textContent = '생기부 기반 면접 또는 MMI 중 하나 이상 체크해 주세요.'; return; }
    try {
      await api(card ? `/cards/${card.id}` : '/cards', { method: card ? 'PUT' : 'POST', body });
      bg.remove(); loadCards();
    } catch (err) { $('#cerr', bg).textContent = err.message; }
  };
}

async function loadRecord() {
  const { record } = await api('/record');
  const el = $('#rec');
  if (!el) return;
  const why = record?.ai_error ? ` (${esc(record.ai_error)})` : '';
  const aiTxt = { none: CLOUD && record?.ai_error ? `<span class="badge">정밀 분석 안 함${why}</span>` : '', running: '<span class="badge">Claude가 생기부를 정밀 분석 중…</span>', done: '<span class="badge gold">Claude 정밀 분석 완료</span>',
    error: CLOUD ? `<span class="badge">정밀 분석 실패${why}</span><br>생기부 내용 없이 대학·학과 기출 질문 위주로 면접합니다. PDF를 다시 올리면 다시 분석해요.` : '<span class="badge">정밀 분석 실패 — 로컬 분석 사용</span>' };
  el.innerHTML = `
    ${record ? `<div class="row between" style="margin-bottom:12px"><div><b>${esc(record.filename)}</b> <span class="muted small">· ${record.pages}쪽</span></div><button class="btn danger sm" id="rdel">삭제</button></div>
      ${!record.local ? `<p class="small muted" style="line-height:1.7">Claude가 찾은 활동: ${record.ai?.activities?.length || 0}개 ${aiTxt[record.ai_status] || ''}</p>` : ''}
      ${record.local ? `<p class="small muted" style="line-height:1.7">찾은 영역: ${esc((record.local?.sections_found || []).join(', ') || '없음')}<br>질문 거리로 뽑은 문장: ${record.local?.activities?.length || 0}개 ${aiTxt[record.ai_status] || ''}</p>` : ''}
      ${record.local && !record.local.readable ? '<p class="err">글자를 거의 읽지 못했습니다. 스캔 이미지 PDF라면 나이스/정부24에서 받은 원본 PDF를 올려 주세요.</p>' : ''}` : ''}
    <label class="drop" id="drop"><input type="file" accept="application/pdf" hidden id="file">
      <div class="big">📄</div><div><b>${record ? '다른 PDF로 바꾸기' : '생기부 PDF 업로드'}</b></div>
      <div class="small muted">클릭하거나 파일을 끌어다 놓으세요 (최대 25MB). ${CLOUD ? '파일은 내 계정(Supabase 비공개 저장소)에만 저장됩니다.' : '파일은 이 PC에만 저장됩니다.'}</div>
    </label>`;
  const drop = $('#drop'), file = $('#file');
  const upload = async (f) => {
    if (!f) return;
    const fd = new FormData(); fd.append('file', f);
    drop.innerHTML = '<div class="loading"><div class="spinner"></div>생기부를 읽는 중…</div>';
    try { const r = await api('/record', { method: 'POST', form: fd }); toast(r.notice || `${r.pages}쪽 읽기 완료`, r.notice ? 6000 : 2600); }
    catch (err) { toast(err.message, 4000); }
    loadRecord();
  };
  file.onchange = () => upload(file.files[0]);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); upload(e.dataTransfer.files[0]); };
  const del = $('#rdel'); if (del) del.onclick = async () => { if (confirm('생기부를 삭제할까요?')) { await api('/record', { method: 'DELETE' }); loadRecord(); } };
  if (record?.ai_status === 'running') { const h = setTimeout(loadRecord, 4000); cleanup = () => clearTimeout(h); }
}

// ───────────────────────── 티켓 ─────────────────────────
async function renderTickets() {
  const t = await api('/tickets');
  const R = { admin: '관리자 지급', coupon: '쿠폰', interview: '면접 사용', refund: '환불' };
  view.innerHTML = `
  <div class="wrap">
    <h1>내 티켓</h1>
    <p class="sub">티켓 1장으로 면접 1번(질문·꼬리질문·보고서 포함)을 할 수 있어요. 생기부 분석과 목소리 테스트는 티켓을 쓰지 않아요.</p>
    <div class="grid2">
      <div class="panel"><div class="muted small">남은 티켓</div><div style="font-size:44px;font-weight:800">${t.is_admin ? '무제한' : t.tickets + '장'}</div>
        <p class="small muted">티켓은 관리자에게 받거나 쿠폰 코드로 받을 수 있어요. 면접장에 들어갔다가 시작하지 않고 10분이 지나면 자동으로 돌려받아요.</p></div>
      <div class="panel"><h3>쿠폰 입력</h3>
        <form id="cpf" class="row"><input id="cpc" placeholder="예: ABCD-EFGH" style="text-transform:uppercase" autocomplete="off"><button class="btn">받기</button></form></div>
    </div>
    <div class="spacer"></div>
    <div class="panel"><h3>티켓 내역</h3>
      <table class="simple">${t.ledger.map((l) => `<tr><td class="small">${new Date(l.created_at * 1000).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })}</td><td>${R[l.reason] || l.reason}</td>
        <td style="color:${l.delta > 0 ? 'var(--good)' : 'var(--bad)'}">${l.delta > 0 ? '+' : ''}${l.delta}</td><td>${l.balance}장</td><td class="small muted">${esc(l.note)}</td></tr>`).join('') || '<tr><td class="muted">아직 내역이 없어요</td></tr>'}</table></div>
  </div>`;
  $('#cpf').onsubmit = async (e) => {
    e.preventDefault();
    try { const r = await api('/coupon', { method: 'POST', body: { code: $('#cpc').value } }); toast(`티켓을 받았어요! 이제 ${r.tickets}장`, 4000); await refreshMe(); renderTickets(); }
    catch (err) { toast(err.message, 4000); }
  };
}

// ───────────────────────── 대비할 학교 선택 ─────────────────────────
async function renderSelect() {
  const [cards, rec] = await Promise.all([api('/cards'), api('/record')]);
  const usable = cards.filter((c) => c.has_record_interview);
  view.innerHTML = `
  <div class="wrap">
    <h1>어느 대학 면접을 대비할까요?</h1>
    <p class="sub">생기부 기반 면접으로 체크한 카드만 보입니다.${rec.record ? '' : ' <b style="color:var(--accent)">생기부 PDF가 아직 없어요 — 생기부 없이 하면 일반 질문 위주가 됩니다.</b>'}</p>
    <div class="cards" id="pick">${usable.map((c) => cardHTML(c, { actions: false, pick: true })).join('') || '<p class="muted">생기부 기반 면접 카드가 없습니다. <a href="#/setup" style="color:var(--accent)">카드 등록하기</a></p>'}</div>
    <div class="spacer"></div>
    <div class="row"><button class="btn lg" id="start" disabled>면접장으로 이동</button><a class="btn ghost" href="#/setup">카드 · 생기부 수정</a></div>
  </div>`;
  let chosen = null;
  $$('.ucard.pick').forEach((el) => el.onclick = () => {
    $$('.ucard.pick').forEach((x) => x.classList.remove('selected'));
    el.classList.add('selected'); chosen = el.dataset.id; $('#start').disabled = false;
  });
  fillFacts(view, usable);
  $('#start').onclick = () => { location.hash = '#/interview/' + chosen; };
}

// ───────────────────────── 면접 ─────────────────────────
async function renderInterview(cardId) {
  view.innerHTML = `
  <div class="stage" id="stage">
    <div id="canvas-host" style="position:absolute;inset:0"></div>
    <div class="fade" id="fade" style="opacity:1"></div>
    <div class="hud-timer" id="timer"><small>남은 시간</small><span id="tval">--:--</span></div>
    <button class="btn ghost sm hud-exit" id="exit">나가기</button>
    <div class="hud-mic" id="mic"><span class="dot"></span><span id="mic-txt">듣고 있어요</span><span class="lvl"><b id="lvl"></b></span><span class="muted">· 답변 끝: Space</span></div>
    <div class="hud-type hidden" id="typebox"><input type="text" id="typein" placeholder="음성 인식을 쓸 수 없어 입력으로 답합니다. 입력 후 Enter"><button class="btn sm" id="typesend">답변</button></div>
    <div class="center-msg" id="cmsg"></div>
    <div class="preflight" id="pre">
      <div class="panel">
        <h2>면접장 입장 전 확인</h2>
        <ul class="checklist" id="checks"><li>준비 중…</li></ul>
        <p class="small muted" style="line-height:1.7">· 문 앞에서 "다음 학생 들어오세요" 소리가 들리면 자동으로 들어갑니다.<br>· 의자 옆에 서면 <b>직접 인사</b>하세요. 인사하는 순간 면접 시간이 시작됩니다.<br>· 답변을 마치고 잠시 멈추면 다음 질문으로 넘어갑니다. 바로 넘기려면 <b>Space</b>.<br>· 면접관과 내 말은 화면에 글자로 나오지 않습니다. 기록은 면접 후 보고서에서 볼 수 있어요.</p>
        <div class="row between"><a class="btn ghost" href="#/select">뒤로</a><button class="btn lg" id="enter" disabled>면접장 입장</button></div>
      </div>
    </div>
  </div>`;
  let aborted = false;
  let scene = null;
  const listener = new Listener();
  let timerH = null;
  const keyH = (e) => { if (e.code === 'Space' && listener.listening && document.activeElement?.id !== 'typein') { e.preventDefault(); listener.stop(); } };
  window.addEventListener('keydown', keyH);
  cleanup = () => {
    aborted = true; listener.stop(); stopEdge(); clearInterval(timerH); window.removeEventListener('keydown', keyH);
    scene && scene.dispose();
    listener.stream && listener.stream.getTracks().forEach((t) => t.stop());
  };
  $('#exit').onclick = () => { if (confirm('면접을 중단하고 나갈까요? (기록은 저장되지 않을 수 있습니다)')) location.hash = '#/select'; };

  // 사전 점검
  const st = await refreshStatus();
  const checks = [];
  const typeMode = !sttSupported || new URLSearchParams(location.search).has('type');
  let micOk = false;
  try { await listener.initMic(); micOk = true; } catch {}
  checks.push(['마이크', micOk ? ['허용됨', 'ok'] : ['사용 불가 — 브라우저 주소창에서 마이크를 허용하세요', 'err']]);
  checks.push(['음성 인식(한국어)', sttSupported ? ['크롬/엣지 음성 인식 사용', 'ok'] : ['이 브라우저는 미지원 — 입력창으로 답변', 'warn']]);
  // 면접관 목소리: 1 = 내 목소리(서버 미리 생성 진행률), 2·3 = 엣지 음성 찾음 여부
  const voices = await interviewerVoices(st?.voices);
  let edgeMissing = false;
  for (const n of [1, 2, 3]) {
    const v = voices[n];
    const label = `면접관 ${n} (${SEAT[n]})`;
    if (v.engine === 'qwen') checks.push([label, ['내 목소리 준비 확인 중…', 'warn'], `vq${n}`]);
    else if (v.found) checks.push([label, [`${v.key} 찾음 — ${v.name}`, 'ok'], `ve${n}`]);
    else { edgeMissing = true; checks.push([label, [`${v.key} 없음 → ${v.name ? '대체: ' + v.name : '기본 음성'}`, 'warn'], `ve${n}`]); }
  }
  checks.push(['질문 생성', st?.claude?.enabled ? ['Claude 실시간 꼬리질문', 'ok'] : ['생기부·기출 기반 질문 계획(API 미사용)', 'warn']]);
  if (edgeMissing) checks.push(['안내', ['면접관 2·3 목소리(SunHi·InJoon)는 엣지 브라우저에만 있습니다. 엣지 브라우저에서 열어 주세요. 그대로 진행하면 다른 한국어 음성으로 대신 말합니다.', 'warn']]);
  $('#checks').innerHTML = checks.map(([k, [v, c], id]) => `<li${id ? ` id="${id}"` : ''}><span>${k}</span><b class="${c}">${esc(v)}</b></li>`).join('');

  // 면접관 1 고정 대사(들어오세요·앉으세요·첫 질문·마지막 할 말·마무리·맞장구)를 내 목소리로 미리 생성 → 다 되면 입장 가능
  const setCheck = (id, text, cls) => { const el = $('#' + id + ' b'); if (el) { el.textContent = text; el.className = cls; } };
  const qwenIds = [1, 2, 3].filter((n) => voices[n].engine === 'qwen').map((n) => 'vq' + n);
  for (;;) {
    if (aborted) return;
    let p;
    try { p = await api(`/interviews/prepare/${cardId}`, { method: 'POST' }); }
    catch (err) { qwenIds.forEach((id) => setCheck(id, '준비 실패: ' + err.message, 'err')); return; }
    if (p.tts_state === 'error' || p.tts_state === 'off') {
      qwenIds.forEach((id) => setCheck(id, '음성 엔진 사용 불가 — 서버 창의 오류를 확인하세요', 'err'));
      return;
    }
    const msg = p.tts_state !== 'ready' ? '음성 모델 불러오는 중…'
      : p.ready ? `내 목소리 준비됨 (고정 대사 ${p.total}개)` : `내 목소리 만드는 중… ${p.done}/${p.total}`;
    qwenIds.forEach((id) => setCheck(id, msg, p.ready ? 'ok' : 'warn'));
    if (p.ready) break;
    await sleep(2000);
  }
  if (CLOUD && state.me && !state.me.is_admin) {
    await refreshMe();
    if (!(state.me.tickets > 0)) { $('#enter').textContent = '티켓이 없어요'; $('#enter').onclick = () => { location.hash = '#/tickets'; }; $('#enter').disabled = false; return; }
    $('#enter').textContent = `면접장 입장 (티켓 1장 사용 · 남은 ${state.me.tickets}장)`;
  }
  $('#enter').disabled = false;
  await new Promise((r) => { $('#enter').onclick = r; });
  if (aborted) return;
  audioContext(); // 사용자 클릭으로 오디오 잠금 해제
  primeSpeech(); // iPad Safari: 브라우저 음성도 이 클릭에서 깨워 둔다

  let iv;
  try { iv = await api('/interviews', { method: 'POST', body: { card_id: Number(cardId) } }); }
  catch (err) { toast(err.message, 4000); location.hash = err.message.includes('티켓') ? '#/tickets' : '#/select'; return; }
  if (CLOUD) refreshMe();
  // 면접관 1 고정 대사(서버에서 이미 생성됨)를 브라우저로 미리 받기 — 내 목소리 면접관일 때만
  if (voices[1].engine === 'qwen') {
    const L = iv.lines;
    [L.call_in, L.sit_down, L.first_question, L.last_words, L.closing, ...L.fillers].forEach((t) => fetchSpeech(t).catch(() => {}));
  }

  const { InterviewScene } = await import('./scene.js');
  scene = new InterviewScene($('#canvas-host'), { university: iv.university, department: iv.department });
  scene.init();
  scene.fadeEl = $('#fade');
  $('#pre').remove();
  if (typeMode) $('#typebox').classList.remove('hidden');
  const send = () => { const v = $('#typein').value.trim(); if (v) { listener.pushTyped(v); $('#typein').value = ''; setTimeout(() => listener.stop(), 50); } };
  $('#typesend').onclick = send;
  $('#typein').onkeydown = (e) => { if (e.key === 'Enter') send(); };

  const micEl = $('#mic'), lvl = $('#lvl');
  listener.onLevel = (v) => { lvl.style.width = Math.round(v * 100) + '%'; };
  const cmsg = (t, ms = 2200) => { const el = $('#cmsg'); el.textContent = t; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), ms); };

  // 진행 기록(디버그용): 면접관·엔진·음성, 답변 종료 → 다음 발화 시작까지 대기(ms)
  const ivLog = window.__ivLog = [];
  let lastAnswerEnd = 0;
  const say = async (speaker, text, opts = {}) => {
    if (aborted) return;
    const v = voices[speaker] || {};
    const t0 = performance.now();
    scene.setSpeaker(speaker);
    let started = 0;
    try {
      await speakAs(voices, speaker, text, { ...opts, onLevel: (lv) => { if (!started && lv > 0) started = performance.now(); scene.setLevel(speaker, lv); } });
    } catch (err) { cmsg('음성 재생 실패: ' + err.message, 3000); await sleep(1200); }
    scene.setSpeaker(null);
    ivLog.push({ speaker, engine: v.engine, voice: v.engine === 'edge' ? v.name : 'qwen(내 목소리)', text: text.slice(0, 40),
      waitFromAnswerMs: lastAnswerEnd ? Math.round((started || t0) - lastAnswerEnd) : null, speakMs: Math.round(performance.now() - t0) });
    lastAnswerEnd = 0;
  };
  const hear = async (o) => {
    micEl.classList.add('show'); scene.setStudentTalking(true);
    const r = await listener.listen({ ...o, useLevel: !typeMode, maxWaitMs: typeMode ? Math.max(o.maxWaitMs, 120000) : o.maxWaitMs });
    micEl.classList.remove('show'); scene.setStudentTalking(false);
    lastAnswerEnd = performance.now();
    return r;
  };

  // 1) 문 앞 → "다음 학생 들어오세요"
  await scene.fade(0, 1400);
  await sleep(900);
  await say(1, iv.lines.call_in, { muffled: true });
  if (aborted) return;
  await sleep(400);
  await scene.openDoor();
  await scene.walkIn();
  if (aborted) return;

  // 2) 인사 감지 → 타이머 시작
  cmsg('인사하세요', 1800);
  $('#mic-txt').textContent = '인사를 기다리는 중';
  let greet = await hear({ silenceMs: 1300, maxWaitMs: 30000 });
  if (aborted) return;
  const bowP = scene.bow();
  const total = iv.duration_sec;
  const t0 = performance.now();
  const timerEl = $('#timer'), tval = $('#tval');
  timerEl.classList.add('show');
  const remain = () => Math.max(0, total - (performance.now() - t0) / 1000);
  const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  timerH = setInterval(() => {
    const r = remain(); tval.textContent = fmt(r); timerEl.classList.toggle('low', r <= 60);
    if (r <= 0 && listener.listening) listener.stop();
  }, 250);
  tval.textContent = fmt(total);
  const firstQ = api(`/interviews/${iv.id}/greet`, { method: 'POST', body: { text: greet.text } });
  await bowP;
  await say(1, iv.lines.sit_down);
  await scene.sitDown();
  $('#mic-txt').textContent = '듣고 있어요';

  // 3) 질의응답 루프
  let q = await firstQ.catch((e) => { toast(e.message); return null; });
  let turnNo = 0, lastFiller = -9, lastFillerText = '';
  while (q && !aborted) {
    await sleep(120);
    await say(q.speaker, q.text);
    if (q.end || aborted) break;
    const timeout = remain() <= 0;
    const ans = timeout ? { text: '', duration: 0 } : await hear({ silenceMs: 2200, maxWaitMs: 25000, maxMs: Math.max(5000, remain() * 1000) });
    if (aborted) return;
    const next = api(`/interviews/${iv.id}/answer`, { method: 'POST', body: { text: ans.text, duration: ans.duration, timeout: timeout || remain() <= 0 } });
    // 맞장구는 다음 질문이 1.8초 안에 안 올 때만, 그리고 최소 3턴에 한 번 이하로 (같은 말 연속 금지)
    turnNo++;
    const res = next.catch((e) => { toast(e.message); return null; });
    if (iv.mode === 'ai' && ans.text && turnNo - lastFiller >= 3) {
      const late = await Promise.race([res.then(() => false), sleep(1800).then(() => true)]);
      if (late && !aborted) {
        const pool = iv.lines.fillers.filter((f) => f !== lastFillerText);
        lastFillerText = pool[Math.floor(Math.random() * pool.length)];
        lastFiller = turnNo;
        await say(q.speaker, lastFillerText);
      }
    }
    q = await res;
  }
  if (aborted) return;
  clearInterval(timerH);
  await api(`/interviews/${iv.id}/finish`, { method: 'POST' }).catch(() => {});
  await sleep(600);
  await scene.fade(1, 1500);
  location.hash = '#/report/' + iv.id;
}

// ───────────────────────── 보고서 ─────────────────────────
async function renderReport(id) {
  view.innerHTML = `<div class="wrap"><div class="loading"><div class="spinner"></div>피드백 보고서를 만드는 중입니다… (Claude 연결 시 1~2분)</div></div>`;
  let iv;
  for (;;) {
    iv = await api('/interviews/' + id);
    if (iv.report_status === 'done' || iv.report_status === 'error' || iv.status !== 'done') break;
    await sleep(2500);
    if (!location.hash.startsWith('#/report/' + id)) return;
  }
  const r = iv.report;
  if (!r) {
    const partial = (iv.transcript || []).some((t) => t.role === 'student' && t.kind !== 'greeting');
    view.innerHTML = `<div class="wrap"><h1>보고서가 없습니다</h1><p class="sub">면접이 끝까지 진행되지 않았습니다.${partial ? ' 저장된 곳까지의 답변으로 보고서를 만들 수 있어요.' : ''}</p>${partial ? '<button class="btn" id="mkrep">여기까지로 보고서 만들기</button>' : ''}</div>`;
    const b = $('#mkrep');
    if (b) b.onclick = async () => { b.disabled = true; await api(`/interviews/${id}/finish`, { method: 'POST' }); renderReport(id); };
    return;
  }
  const li = (arr) => (arr && arr.length ? `<ul class="clean">${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">-</p>');
  const st = r.stats || {};
  view.innerHTML = `
  <div class="wrap">
    <div class="row between no-print"><a class="btn ghost sm" href="#/history">← 면접 기록</a>
      <div class="row"><span class="badge ${r.mode === 'ai' ? 'gold' : ''}">${r.mode === 'ai' ? 'Claude 상세 분석' : '기본 분석 (Claude 미연결)'}</span><button class="btn ghost sm" onclick="print()">인쇄 / PDF 저장</button></div></div>
    <div class="spacer"></div>
    <div class="panel"><div class="row" style="gap:30px;align-items:center;flex-wrap:wrap">
      <div class="score-ring" style="--p:${r.overall?.score || 0}"><div><span><b>${r.overall?.score ?? '-'}</b><br><span class="muted small">/ 100 · ${esc(r.overall?.grade || '')}</span></span></div></div>
      <div style="flex:1;min-width:280px"><div class="muted small">${esc(iv.university)} · ${esc(iv.department)} · ${new Date((iv.started_at || 0) * 1000).toLocaleString('ko-KR')}</div>
        <h1 style="font-size:26px;margin:6px 0 10px">면접 피드백 보고서</h1><p style="line-height:1.8;margin:0">${esc(r.overall?.summary || '')}</p></div>
    </div></div>
    <div class="spacer"></div>
    <div class="grid2">
      <div class="panel"><h3>잘한 점</h3>${li(r.strengths)}</div>
      <div class="panel"><h3>부족한 점</h3>${li(r.improvements)}</div>
    </div>
    <div class="spacer"></div>
    <div class="panel"><h3>말하기 · 전달</h3>
      <table class="simple"><tr><th>속도</th><td>${esc(r.delivery?.speed)}</td></tr><tr><th>군말</th><td>${esc(r.delivery?.fillers)}</td></tr>
      <tr><th>구성</th><td>${esc(r.delivery?.structure)}</td></tr>${r.delivery?.attitude ? `<tr><th>태도</th><td>${esc(r.delivery.attitude)}</td></tr>` : ''}</table>
      ${li(r.delivery?.notes)}
      <p class="small muted">질문 ${st.questions ?? '-'}개 · 답변 평균 ${st.avg_answer_sec ?? '-'}초 · 분당 ${st.chars_per_min ?? '-'}자 · 군말 ${st.filler_total ?? '-'}회</p></div>
    <div class="spacer"></div>
    <h2>질문별 피드백</h2>
    ${(r.per_question || []).map((p) => `
      <div class="qa"><div class="row between"><span class="who">면접관 ${p.interviewer}</span>${p.score != null ? `<span class="badge">${p.score}점</span>` : ''}</div>
        <div class="q">${esc(p.question)}</div>${p.intent ? `<div class="small muted">질문 의도: ${esc(p.intent)}</div>` : ''}
        <div class="a">${esc(p.corrected_answer || p.answer || '(무응답)')}${p.corrected_answer && p.answer && p.corrected_answer !== p.answer ? `<div class="small muted" style="margin-top:6px">음성인식 원문: ${esc(p.answer)}</div>` : ''}</div>
        <div class="tip">${esc(p.assessment)}</div>
        ${p.missing_points?.length ? `<div class="small" style="margin-top:8px"><b>빠진 내용</b>${li(p.missing_points)}</div>` : ''}
        ${p.better_answer ? `<div class="better"><b>이렇게 답해 보세요</b><br>${esc(p.better_answer)}</div>` : ''}
      </div>`).join('')}
    <div class="spacer"></div>
    <h2>생기부에서 더 숙지할 내용</h2>
    ${(r.record_review || []).map((x) => `<div class="qa"><div class="q">${esc(x.item)}</div><p class="tip">${esc(x.why)}</p>
      ${x.study_points?.length ? `<div class="small"><b>정리할 것</b>${li(x.study_points)}</div>` : ''}
      ${x.prep_questions?.length ? `<div class="small" style="margin-top:6px"><b>예상 질문</b>${li(x.prep_questions)}</div>` : ''}</div>`).join('') || '<p class="muted">-</p>'}
    ${r.university_fit ? `<div class="panel"><h3>${esc(iv.university)} 면접 성향과 비교</h3><p style="line-height:1.8">${esc(r.university_fit)}</p></div><div class="spacer"></div>` : ''}
    <div class="grid2">
      <div class="panel"><h3>다음에 나올 수 있는 질문</h3>${li(r.next_questions)}</div>
      <div class="panel"><h3>실천 계획</h3>${li(r.action_plan)}</div>
    </div>
    <div class="spacer"></div>
    <div class="panel transcript"><div class="row between"><h3>면접 기록 (말한 내용)</h3><span class="small muted no-print">면접관 대사를 누르면 다시 들을 수 있어요</span></div>
      ${(iv.transcript || []).map((t) => t.role === 'interviewer'
        ? `<div class="line" data-say="${esc(t.text)}" data-speaker="${t.speaker}" style="cursor:pointer"><b>면접관 ${t.speaker}</b>${esc(t.text)}</div>`
        : `<div class="line me"><b>나</b>${esc(t.corrected || t.text || '(무응답)')}</div>`).join('')}
    </div>
  </div>`;
  let voices = null;
  $$('[data-say]').forEach((el) => el.onclick = async () => {
    audioContext();
    voices = voices || await interviewerVoices((state.status || await refreshStatus())?.voices);
    speakAs(voices, Number(el.dataset.speaker), el.dataset.say).catch((e) => toast(e.message));
  });
}

async function renderHistory() {
  const list = await api('/interviews');
  view.innerHTML = `
  <div class="wrap"><h1>면접 기록</h1><p class="sub">지난 면접의 답변 기록과 피드백 보고서를 다시 볼 수 있습니다.</p>
  <div class="panel">${list.length ? `<table class="simple"><tr><th>일시</th><th>대학 · 학과</th><th>방식</th><th>보고서</th></tr>
    ${list.map((x) => `<tr><td>${new Date((x.started_at || x.created_at) * 1000).toLocaleString('ko-KR')}</td><td>${esc(x.university)} · ${esc(x.department)}</td>
      <td>${x.mode === 'ai' ? 'Claude' : '로컬'}</td><td>${x.status === 'done' ? `<a class="btn ghost sm" href="#/report/${x.id}">보기</a>` : '<span class="muted">중단됨</span>'}</td></tr>`).join('')}</table>`
    : '<p class="muted">아직 면접 기록이 없습니다.</p>'}</div></div>`;
}

// ───────────────────────── 목소리 테스트 (질문 → 답변 → 내 목소리) ─────────────────────────
async function renderVoice() {
  view.innerHTML = `
  <div class="wrap">
    <h1>목소리 테스트</h1>
    <p class="sub">질문을 입력하면 AI가 한국어로 답하고, 그 답변을 <b>내 목소리</b>(Qwen3-TTS, 내 PC에서 생성)로 바로 읽어 줍니다.<br>
    Claude가 꺼져 있으면 예시 답변으로 동작합니다.</p>
    <div class="grid2">
      <div class="panel">
        <label class="field"><span>질문</span><textarea id="q" placeholder="예: 우리 학과에 지원한 동기가 무엇인가요?"></textarea></label>
        <div class="row"><button class="btn" id="ask">답변 듣기</button><span class="small muted">Ctrl+Enter</span></div>
        <div class="spacer"></div>
        <h3>면접관별 목소리 미리 듣기</h3>
        <div class="row" style="flex-wrap:wrap;gap:8px">${[1, 2, 3].map((n) => `<button class="btn ghost sm" data-iv="${n}">면접관 ${n} (${SEAT[n]}) · 다음 학생 들어오세요</button>`).join('')}</div>
        <p class="small muted" id="ivvoices">목소리 확인 중…</p>
        <div class="spacer"></div>
        <h3>면접 대사로 바로 테스트 (면접관 1 · 내 목소리)</h3>
        <div class="row" style="flex-wrap:wrap;gap:8px">${['다음 학생 들어오세요.', '네, 반갑습니다. 앉으세요.', '먼저 간단하게 자기소개와 함께 우리 학과에 지원한 동기를 말씀해 주세요.', '시간이 얼마 남지 않았네요. 마지막으로 꼭 하고 싶은 말이 있으면 해 주세요.']
          .map((t) => `<button class="btn ghost sm" data-line="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      </div>
      <div class="panel">
        <div class="row between"><h3 style="margin:0">답변</h3><span id="mode" class="badge"></span></div>
        <div class="spacer"></div>
        <div class="answer-box" id="ans"><span class="muted">아직 답변이 없습니다.</span></div>
        <div class="spacer"></div>
        <div class="row between"><div class="wave" id="wave">${'<i></i>'.repeat(24)}</div>
          <div class="row"><span id="took" class="small muted"></span><button class="btn blue" id="replay" disabled>다시 듣기</button></div></div>
      </div>
    </div>
  </div>`;
  let last = '';
  const bars = $$('#wave i');
  const onLevel = (v) => bars.forEach((b, i) => { b.style.height = Math.max(4, v * 32 * (0.5 + 0.5 * Math.abs(Math.sin(i * 1.7 + performance.now() / 120)))) + 'px'; });
  const speak = async (text) => {
    audioContext();
    $('#replay').disabled = true;
    const t0 = performance.now();
    $('#took').textContent = '내 목소리로 생성 중…';
    try {
      await fetchSpeech(text);
      $('#took').textContent = `생성 ${((performance.now() - t0) / 1000).toFixed(1)}초`;
      await playSpeech(text, { onLevel });
    } catch (e) {
      // 내 목소리 파일이 없는 문장(클라우드) → 브라우저 한국어 음성으로
      if (!CLOUD) { $('#took').textContent = ''; toast(e.message, 4000); }
      else { $('#took').textContent = '브라우저 음성'; const r = await resolveVoice('Hyunsu', []); await speakEdge(text, r.voice || 'Hyunsu', { onLevel }).catch(() => {}); }
    }
    $('#replay').disabled = !last;
  };
  const ask = async () => {
    const q = $('#q').value.trim();
    if (!q) return;
    audioContext(); // 클릭 시점에 오디오 잠금 해제 (생성이 오래 걸려도 자동 재생되도록)
    $('#ask').disabled = true;
    $('#ans').innerHTML = '<div class="loading"><div class="spinner"></div>답변 만드는 중…</div>';
    try {
      const r = await api('/voice/ask', { method: 'POST', body: { question: q } });
      last = r.answer;
      $('#ans').textContent = r.answer;
      $('#mode').textContent = r.mode === 'claude' ? 'Claude 답변' : '예시 답변';
      await speak(r.answer);
    } catch (e) { $('#ans').textContent = e.message; }
    $('#ask').disabled = false;
  };
  $('#ask').onclick = ask;
  $('#q').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ask(); };
  $('#replay').onclick = () => speak(last);
  $$('[data-line]').forEach((b) => b.onclick = () => { last = b.dataset.line; $('#ans').textContent = last; $('#mode').textContent = '면접 대사'; speak(last); });

  // 면접관 1·2·3 각각 "다음 학생 들어오세요" — 자리별 엔진(내 목소리 / 엣지 음성)으로
  const st = state.status || await refreshStatus();
  const voices = await interviewerVoices(st?.voices);
  $('#ivvoices').innerHTML = [1, 2, 3].map((n) => {
    const v = voices[n];
    const desc = v.engine === 'qwen' ? '내 목소리(Qwen3-TTS)' : v.engine === 'server' ? esc(v.name) : v.found ? esc(v.name)
      : `<span style="color:var(--bad)">${esc(v.key)} 없음 → ${v.name ? '대체: ' + esc(v.name) : '기본 음성'} (기기 음성 사용 — 패드는 설정에서 한국어 고음질 음성을 받으면 좋아져요)</span>`;
    return `면접관 ${n}: ${desc}`;
  }).join('<br>');
  $$('[data-iv]').forEach((b) => b.onclick = async () => {
    const n = Number(b.dataset.iv);
    const line = '다음 학생 들어오세요.';
    $('#mode').textContent = `면접관 ${n}`; $('#ans').textContent = line;
    if (voices[n].engine === 'qwen') { last = line; return speak(line); }
    $('#took').textContent = '';
    try { await speakAs(voices, n, line, { onLevel }); } catch (e) { toast(e.message, 4000); }
  });
}

router();
