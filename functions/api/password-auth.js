// POST /api/password-auth — mở khóa Examination bằng mật khẩu riêng.
import { handlePasswordAuth } from '../../_lib/auth.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }
  return handlePasswordAuth(request, env);
}
