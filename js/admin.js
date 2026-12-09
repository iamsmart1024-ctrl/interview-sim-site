// 관리자 페이지 (관리자 계정에만 보임. 서버도 관리자만 허용)
import { api, esc } from './api.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const dt = (sec) => (sec ? new Date(sec * 1000).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) : '-');
const usd = (n) => '$' + (n || 0).toFixed(n >= 10 ? 1 : 3);
const num = (n) => (n || 0).toLocaleString('ko-KR');
const REASON = { admin: '관리자', coupon: '쿠폰', interview: '면접 사용', refund: '환불' };
const KIND = { record_analysis: '생기부 분석', turn: '면접 질문', report: '보고서', other: '목소리 테스트 등' };

export async function renderAdmin(view, { toast, me }) {
  if (!me?.is_admin) { view.innerHTML = '<div class="wrap"><h1>관리자만 볼 수 있습니다</h1></div>'; return; }
  view.innerHTML = `
  <div class="wrap">
    <h1>관리자</h1>
    <p class="sub">회원·티켓·쿠폰·사용량을 관리합니다. 티켓 1장 = 면접 1회 (관리자 계정은 티켓 없이 이용).</p>
    <div class="row" style="gap:8px;margin-bottom:18px">
      <button class="btn sm" data-tab="users">회원 · 티켓</button>
      <button class="btn ghost sm" data-tab="coupons">쿠폰</button>
      <button class="btn ghost sm" data-tab="usage">사용량 · 비용</button>
    </div>
    <div id="adm"></div>
  </div>`;
  const tabs = { users: renderUsers, coupons: renderCoupons, usage: renderUsage };
  const show = async (t) => {
    $$('[data-tab]').forEach((b) => b.className = 'btn sm' + (b.dataset.tab === t ? '' : ' ghost'));
    $('#adm').innerHTML = '<div class="loading"><div class="spinner"></div>불러오는 중…</div>';
    try { await tabs[t]($('#adm'), { toast, me }); } catch (e) { $('#adm').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  };
  $$('[data-tab]').forEach((b) => b.onclick = () => show(b.dataset.tab));
  show('users');
}

// ───────────── 회원 · 티켓 ─────────────
async function renderUsers(el, ctx) {
  const users = await api('/admin/users');
  el.innerHTML = `
  <div class="panel" style="overflow-x:auto">
    <div class="row between"><h3 style="margin:0">회원 ${users.length}명</h3><input id="q" placeholder="이름·아이디 검색" style="max-width:220px"></div>
    <table class="simple" id="ut"><tr><th>이름 (아이디)</th><th>티켓</th><th>면접</th><th>최근 면접</th><th>Claude 비용</th><th>상태</th><th>티켓 관리</th><th></th></tr>
    ${users.map((u) => `<tr data-id="${u.id}" data-k="${esc((u.name + ' ' + u.username).toLowerCase())}">
      <td><b>${esc(u.name)}</b> <span class="muted small">${esc(u.username)}</span>${u.is_admin ? ' <span class="badge gold">관리자</span>' : ''}</td>
      <td><b>${u.is_admin ? '∞' : u.tickets}</b></td><td>${u.interviews}</td><td class="small">${dt(u.last)}</td><td>${usd(u.cost)}</td>
      <td>${u.suspended ? '<span style="color:var(--bad)">정지</span>' : '정상'}</td>
      <td style="white-space:nowrap">${u.is_admin ? '' : `<button class="btn ghost sm" data-t="1">+1</button> <button class="btn ghost sm" data-t="5">+5</button> <button class="btn ghost sm" data-t="?">직접</button>`}</td>
      <td style="white-space:nowrap"><button class="btn ghost sm" data-detail>상세</button>${u.is_admin ? '' : ` <button class="btn ghost sm" data-suspend="${u.suspended ? 0 : 1}">${u.suspended ? '정지 해제' : '정지'}</button> <button class="btn danger sm" data-del>삭제</button>`}</td>
    </tr>`).join('')}</table>
  </div>
  <div class="spacer"></div><div id="detail"></div>`;
  $('#q').oninput = (e) => { const q = e.target.value.trim().toLowerCase(); $$('#ut tr[data-id]').forEach((tr) => tr.style.display = !q || tr.dataset.k.includes(q) ? '' : 'none'); };
  const reload = () => renderUsers(el, ctx);
  $$('#ut tr[data-id]').forEach((tr) => {
    const id = tr.dataset.id, name = tr.querySelector('b').textContent;
    tr.querySelectorAll('[data-t]').forEach((b) => b.onclick = async () => {
      let delta = Number(b.dataset.t), note = '';
      if (b.dataset.t === '?') {
        const v = prompt(`${name} 님 티켓을 몇 장 더할까요? (빼려면 -3처럼 입력)`, '1');
        if (v === null) return;
        delta = Math.trunc(Number(v));
        if (!delta) return ctx.toast('숫자를 입력해 주세요.');
        note = prompt('메모 (선택)', '') || '';
      }
      try { const r = await api(`/admin/users/${id}/tickets`, { method: 'POST', body: { delta, note } }); ctx.toast(`${name} 님 티켓 ${delta > 0 ? '+' : ''}${delta} → ${r.tickets}장`); reload(); }
      catch (e) { ctx.toast(e.message, 4000); }
    });
    const sus = tr.querySelector('[data-suspend]');
    if (sus) sus.onclick = async () => {
      const on = sus.dataset.suspend === '1';
      if (!confirm(on ? `${name} 님을 정지할까요? 로그인과 이용이 막힙니다.` : `${name} 님 정지를 풀까요?`)) return;
      try { await api(`/admin/users/${id}/suspend`, { method: 'POST', body: { suspended: on } }); reload(); } catch (e) { ctx.toast(e.message, 4000); }
    };
    const del = tr.querySelector('[data-del]');
    if (del) del.onclick = async () => {
      if (!confirm(`${name} 님 계정을 삭제할까요?\n카드·생기부·면접 기록·티켓 내역이 모두 지워지고 되돌릴 수 없습니다.`)) return;
      if (prompt('삭제하려면 아이디를 그대로 입력하세요.') !== tr.querySelector('.muted').textContent) return ctx.toast('아이디가 달라 취소했습니다.');
      try { await api(`/admin/users/${id}`, { method: 'DELETE' }); ctx.toast('삭제했습니다.'); reload(); } catch (e) { ctx.toast(e.message, 4000); }
    };
    tr.querySelector('[data-detail]').onclick = () => showDetail(id);
  });
  async function showDetail(id) {
    const box = $('#detail');
    box.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    const d = await api('/admin/users/' + id);
    const p = d.profile;
    box.innerHTML = `
    <div class="panel">
      <div class="row between"><h3 style="margin:0">${esc(p.name)} <span class="muted small">${esc(p.username)}</span></h3><span class="small muted">가입 ${new Date(p.created_at).toLocaleDateString('ko-KR')}</span></div>
      <p class="small muted">생기부: ${d.record ? `${esc(d.record.filename)} · ${d.record.pages}쪽 · 분석 ${esc(d.record.ai_status)}` : '없음'}
       · Claude 비용: ${Object.entries(d.cost_by_kind).map(([k, v]) => `${KIND[k] || k} ${usd(v)}`).join(', ') || '없음'}</p>
      <div class="grid2">
        <div><h3>면접 기록 ${d.interviews.length}건</h3>
          <table class="simple">${d.interviews.map((i) => `<tr><td class="small">${dt(i.created_at)}</td><td>${esc(i.university)} ${esc(i.department)}</td>
            <td class="small">${i.status === 'done' ? '완료' : i.status === 'running' ? '중단' : '시작 전'}${i.ticket_refunded ? ' · 환불' : ''}</td>
            <td>${i.status !== 'ready' ? `<a class="btn ghost sm" href="#/report/${i.id}">보고서</a>` : ''}</td></tr>`).join('') || '<tr><td class="muted">없음</td></tr>'}</table></div>
        <div><h3>티켓 내역</h3>
          <table class="simple">${d.ledger.map((l) => `<tr><td class="small">${dt(l.created_at)}</td><td>${REASON[l.reason] || l.reason}</td>
            <td style="color:${l.delta > 0 ? 'var(--good)' : 'var(--bad)'}">${l.delta > 0 ? '+' : ''}${l.delta}</td><td>${l.balance}장</td><td class="small muted">${esc(l.note)}</td></tr>`).join('') || '<tr><td class="muted">없음</td></tr>'}</table></div>
      </div>
    </div>`;
    box.scrollIntoView({ behavior: 'smooth' });
  }
}

// ───────────── 쿠폰 ─────────────
async function renderCoupons(el, ctx) {
  const list = await api('/admin/coupons');
  el.innerHTML = `
  <div class="panel">
    <h3>새 쿠폰 만들기</h3>
    <form id="cf" class="row" style="flex-wrap:wrap;gap:10px;align-items:flex-end">
      <label class="field" style="width:110px"><span>티켓 수</span><input name="tickets" type="number" min="1" max="100" value="1" required></label>
      <label class="field" style="width:130px"><span>사용 가능 횟수</span><input name="max_uses" type="number" min="1" max="10000" value="1" required></label>
      <label class="field" style="width:130px"><span>유효 기간(일)</span><input name="expires_days" type="number" min="0" value="0" title="0이면 기한 없음"></label>
      <label class="field" style="width:170px"><span>코드 (비우면 자동)</span><input name="code" placeholder="예: SPRING-2027"></label>
      <label class="field" style="flex:1;min-width:160px"><span>메모</span><input name="note" placeholder="예: OO반 3월"></label>
      <button class="btn">만들기</button>
    </form>
    <p class="small muted">한 사람은 같은 쿠폰을 한 번만 쓸 수 있어요. 사용 가능 횟수는 전체 사람 수 기준입니다.</p>
  </div>
  <div class="spacer"></div>
  <div class="panel" style="overflow-x:auto"><h3>쿠폰 ${list.length}개</h3>
    <table class="simple"><tr><th>코드</th><th>티켓</th><th>사용</th><th>기한</th><th>메모</th><th>상태</th><th></th></tr>
    ${list.map((c) => `<tr><td><b style="font-family:monospace;font-size:15px">${esc(c.code)}</b></td><td>${c.tickets}장</td><td>${c.used} / ${c.max_uses}</td>
      <td class="small">${c.expires_at ? dt(c.expires_at) : '없음'}</td><td class="small muted">${esc(c.note)}</td>
      <td>${c.active ? '사용 중' : '<span class="muted">중지</span>'}</td>
      <td style="white-space:nowrap"><button class="btn ghost sm" data-copy="${esc(c.code)}">복사</button> <button class="btn ghost sm" data-act="${esc(c.code)}" data-on="${c.active ? 0 : 1}">${c.active ? '중지' : '다시 사용'}</button></td></tr>`).join('') || '<tr><td class="muted">아직 없음</td></tr>'}
    </table></div>`;
  $('#cf').onsubmit = async (e) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.target));
    try { const c = await api('/admin/coupons', { method: 'POST', body: b }); ctx.toast(`쿠폰 ${c.code} 를 만들었어요.`, 4000); renderCoupons(el, ctx); }
    catch (err) { ctx.toast(err.message, 4000); }
  };
  $$('[data-copy]').forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); ctx.toast('복사했어요.'); } catch { prompt('복사하세요', b.dataset.copy); } });
  $$('[data-act]').forEach((b) => b.onclick = async () => {
    try { await api('/admin/coupons/' + b.dataset.act, { method: 'POST', body: { active: b.dataset.on === '1' } }); renderCoupons(el, ctx); } catch (e) { ctx.toast(e.message, 4000); }
  });
}

// ───────────── 사용량 · 비용 ─────────────
async function renderUsage(el, ctx, days = 30) {
  const u = await api('/admin/usage?days=' + days);
  const tokens = (r) => `입력 ${num(r.input_tokens)} · 출력 ${num(r.output_tokens)} · 캐시 ${num(r.cache_read_tokens)}`;
  el.innerHTML = `
  <div class="row" style="gap:8px;margin-bottom:14px">${[7, 30, 90].map((d) => `<button class="btn ${d === days ? '' : 'ghost'} sm" data-days="${d}">최근 ${d}일</button>`).join('')}</div>
  <div class="grid2">
    <div class="panel"><h3>최근 ${u.days}일 합계</h3>
      <div style="font-size:34px;font-weight:800">${usd(u.total.cost)}</div>
      <p class="small muted">Claude 호출 ${num(u.total.calls)}번 · ${tokens(u.total)}<br>
      가격(100만 토큰당): 입력 $${u.price_per_mtok.input}, 출력 $${u.price_per_mtok.output}, 캐시 읽기 $${u.price_per_mtok.cache_read}, 캐시 쓰기 $${u.price_per_mtok.cache_write} — 실제 청구액은 Anthropic 콘솔에서 확인하세요.</p></div>
    <div class="panel"><h3>용도별</h3><table class="simple">${u.by_kind.map((k) => `<tr><td>${KIND[k.kind] || k.kind}</td><td>${num(k.calls)}번</td><td>${usd(k.cost)}</td></tr>`).join('') || '<tr><td class="muted">없음</td></tr>'}</table></div>
  </div>
  <div class="spacer"></div>
  <div class="grid2">
    <div class="panel"><h3>회원별</h3><table class="simple">${u.by_user.map((r) => `<tr><td>${esc(r.name)} <span class="muted small">${esc(r.username)}</span></td><td>${num(r.calls)}번</td><td>${usd(r.cost)}</td></tr>`).join('') || '<tr><td class="muted">없음</td></tr>'}</table></div>
    <div class="panel"><h3>날짜별</h3><table class="simple">${u.by_day.map((r) => `<tr><td>${r.date}</td><td>${num(r.calls)}번</td><td>${usd(r.cost)}</td></tr>`).join('') || '<tr><td class="muted">없음</td></tr>'}</table></div>
  </div>`;
  $$('[data-days]').forEach((b) => b.onclick = () => renderUsage(el, ctx, Number(b.dataset.days)));
}
