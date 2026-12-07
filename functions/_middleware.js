// Pages Functions middleware cho Examination trên hoatrangproject.
//
// Chỉ chặn các route của Examination, mọi route khác (trang chính, lý thuyết,
// thực hành, ...) đi thẳng qua context.next() không động vào.
//   /api/examination*  → yêu cầu phiên đăng nhập, rồi gọi handleExaminationApi.
//   /examination[/]    → chưa đăng nhập thì trả trang khóa, đã đăng nhập thì
//                        trả file tĩnh public/examination/index.html (qua
//                        env.ASSETS, giống serveExaminationPage bên AllinOne).
//   /api/password-auth → đi qua, do functions/api/password-auth.js xử lý.
import { hasPasswordSession } from './_lib/auth.js';
import {
  handleExaminationApi,
  serveExaminationPage,
  examinationLoginPage,
} from './_lib/examination-handler.js';

function unauthorizedJson() {
  return new Response(JSON.stringify({ error: 'Authentication required.' }), {
    status: 401,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  if (url.pathname.startsWith('/api/examination')) {
    if (!(await hasPasswordSession(request, env))) return unauthorizedJson();
    const response = await handleExaminationApi(request, env, url);
    if (response) return response;
    return next();
  }

  if (
    url.pathname === '/examination' ||
    url.pathname === '/examination/' ||
    url.pathname === '/examination/index.html'
  ) {
    if (!(await hasPasswordSession(request, env))) return examinationLoginPage();
    return serveExaminationPage(request, env);
  }

  return next();
}
