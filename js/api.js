// 서버 연결.
// - 내 PC(로컬 서버)에서 열면: 같은 주소의 /api (쿠키 로그인)
// - GitHub Pages(클라우드)에서 열면: config.js 의 Supabase 주소로 Edge Function(api) + Supabase 로그인
const CFG = window.ISIM_CONFIG || {};
export const CLOUD = !!CFG.supabaseUrl;
const BASE = CLOUD ? CFG.supabaseUrl.replace(/\/$/, '') + '/functions/v1/api' : '/api';
const AUTH = CLOUD ? CFG.supabaseUrl.replace(/\/$/, '') + '/auth/v1' : '';
const KEY = CFG.supabaseKey || '';
const SKEY = 'isim_session';
const EMAIL_DOMAIN = 'isim.example.com';

const loadSession = () => { try { return JSON.parse(localStorage.getItem(SKEY)); } catch { return null; } };
const saveSession = (s) => (s ? localStorage.setItem(SKEY, JSON.stringify(s)) : localStorage.removeItem(SKEY));

async function authToken(params, body) {
  const res = await fetch(`${AUTH}/token?grant_type=${params}`, {
    method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(res.status === 400 ? '아이디 또는 비밀번호가 맞지 않습니다.' : `로그인 실패 (${res.status})`);
    err.status = 401; throw err;
  }
  const s = { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: data.expires_at || (Date.now() / 1000 + (data.expires_in || 3600)) };
  saveSession(s);
  return s;
}

let refreshing = null;
async function accessToken(force = false) {
  const s = loadSession();
  if (!s) return null;
  if (!force && s.expires_at - Date.now() / 1000 > 60) return s.access_token;
  if (!refreshing) refreshing = authToken('refresh_token', { refresh_token: s.refresh_token }).catch(() => { saveSession(null); return null; }).finally(() => { refreshing = null; });
  const n = await refreshing;
  return n && n.access_token;
}

/** 원시 요청 (음성 파일 등). 클라우드면 로그인 토큰을 붙인다. */
export async function rawFetch(path, opt = {}) {
  const o = { ...opt, headers: { ...(opt.headers || {}) } };
  if (!CLOUD) { o.credentials = 'same-origin'; return fetch(BASE + path, o); }
  o.headers.apikey = KEY;
  let tok = await accessToken();
  if (tok) o.headers.Authorization = 'Bearer ' + tok;
  let res = await fetch(BASE + path, o);
  if (res.status === 401 && tok) {
    tok = await accessToken(true);
    if (tok) { o.headers.Authorization = 'Bearer ' + tok; res = await fetch(BASE + path, o); }
  }
  return res;
}

export async function api(path, { method = 'GET', body, form } = {}) {
  if (CLOUD) {
    // 로그인·로그아웃은 Supabase 로그인으로 처리 (아이디 → 내부용 이메일)
    if (path === '/login') {
      await authToken('password', { email: `${String(body.username).trim().toLowerCase()}@${EMAIL_DOMAIN}`, password: body.password });
      return { ok: true };
    }
    if (path === '/signup') {
      await api('/signup-create', { method: 'POST', body });
      await authToken('password', { email: `${String(body.username).trim().toLowerCase()}@${EMAIL_DOMAIN}`, password: body.password });
      return { ok: true };
    }
    if (path === '/signup-create') path = '/signup';
    if (path === '/logout') {
      const tok = loadSession()?.access_token;
      saveSession(null);
      if (tok) fetch(`${AUTH}/logout`, { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + tok } }).catch(() => {});
      return { ok: true };
    }
  }
  const opt = { method, headers: {} };
  if (form) opt.body = form;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const res = await rawFetch(path, opt);
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error((data && (data.error || data.msg || data.message)) || `요청 실패 (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
