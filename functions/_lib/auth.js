// Auth riêng cho Examination trên hoatrangproject (Pages Functions).
//
// Mật khẩu RIÊNG, khác AllinOne: chỉ mã hash SHA-256 nằm trong code, mật khẩu
// thật không xuất hiện ở đâu. Thầy chọn mật khẩu mới → tính hash bằng trang
// sha256-password.html → gửi hash cho Muse điền vào EXAM_PASSWORD_HASH bên dưới.
// Phiên đăng nhập: cookie ts_password_session (8h), token lưu trong KV
// SHORT_LINKS dưới khóa auth:password:<uuid> — giống cơ chế bên AllinOne,
// chỉ khác giá trị hash (và khác tài khoản Cloudflare nên không dùng chung).
export const EXAM_PASSWORD_HASH = '6beb8c464a474a118a266a84747d54e88e908d904573cf25cd0896865891a221';

const PASSWORD_SESSION_COOKIE = 'ts_password_session';
const PASSWORD_SESSION_TTL = 60 * 60 * 8; // 8 giờ
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extraHeaders } });
}
function getCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return '';
}
async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function sessionCookie(request, name, token, ttl) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${encodeURIComponent(token)}; Path=/; Max-Age=${ttl}; HttpOnly; SameSite=Strict${secure}`;
}
export async function hasPasswordSession(request, env) {
  if (!env.SHORT_LINKS) return false;
  const token = getCookie(request, PASSWORD_SESSION_COOKIE);
  if (!token || !/^[0-9a-f-]{36}$/i.test(token)) return false;
  return !!(await env.SHORT_LINKS.get(`auth:password:${token}`));
}
// POST /api/password-auth — chỉ dùng cho Examination (không có Password
// Generator trên hoatrangproject).
export async function handlePasswordAuth(request, env) {
  if (!env.SHORT_LINKS) return json({ error: 'Storage is not configured.' }, 503);
  const body = await request.json().catch(() => ({}));
  if ((await sha256Hex(body.password || '')) !== EXAM_PASSWORD_HASH) {
    return json({ error: 'Mật khẩu không đúng.' }, 401, { 'cache-control': 'no-store' });
  }
  const token = crypto.randomUUID();
  await env.SHORT_LINKS.put(`auth:password:${token}`, '1', { expirationTtl: PASSWORD_SESSION_TTL });
  return json({ ok: true }, 200, {
    'set-cookie': sessionCookie(request, PASSWORD_SESSION_COOKIE, token, PASSWORD_SESSION_TTL),
    'cache-control': 'no-store',
  });
}
