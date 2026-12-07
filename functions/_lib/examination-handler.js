// Examination tool: classes of exam papers (photos taken with a phone),
// scores + notes, CSV export.
//
// Structure (3 levels): Môn học (subject) -> Kỳ (term) -> Lớp (class).
//   /examination/                          — list of subjects
//   /examination/?subject=<id>            — terms of one subject
//   /examination/?subject=<id>&term=<id>  — classes of one term
//   ...&class=<id>[&student=<id>]         — one class (+ one paper popup)
// Old flat links (?class=... alone) are dead: the middleware returns a bare
// HTTP 404 for them, and the page shows a bare 404 view for unknown ids.
//
// Storage:
//   KV SHORT_LINKS:  exam:subject:<uuid>           -> { id, name, created, updated }
//                    exam:term:<uuid>              -> { id, subjectId, name, created, updated }
//                    exam:class:<uuid>             -> { id, subjectId, termId, subject, className, title, created, updated }
//                    exam:student:<classId>:<uuid> -> { id, classId, displayName, kind, photos,
//                                                       fileName, size, score, note, examCode, studentClass, created, updated }
//                    exam:term-paper:<termId>      -> { name, fileName, size, created, updated }
//                    exam:term-answers:<termId>    -> { name, fileName, size, created, updated }
//                    photos: [{ id, key, size, created }] — one R2 object per photo.
//   R2 FILE_SHARES:  exams/<classId>/<studentId>/<photoId>.jpg (photos)
//                    exams/<classId>/<studentId>.pdf (legacy PDF papers, still viewable)
//                    exams/terms/<termId>/paper.pdf (đề thi — 1 file PDF cho cả kỳ,
//                      trong đó có nhiều mã đề)
//                    exams/terms/<termId>/answers.xlsx (đáp án trắc nghiệm của kỳ)
//
// Each term has ONE exam PDF (it contains many exam codes — mã đề) and ONE
// multiple-choice answer key, shared by all classes in the term.
// A student paper carries its exam code (examCode, e.g. "101") as plain
// text, typed when the paper is added. The grader opens the term exam PDF
// inside the student popup to compare answers while grading, and downloads
// the multiple-choice answer key (XLSX) from the term view.
//
// Auth: enforced by functions/_middleware.js (Pages Functions). Every
// /api/examination request and the /examination page require the Examination
// password session (mật khẩu riêng của Examination trên hoatrangproject,
// cookie ts_password_session, 8h). This module never checks passwords.
//
// Naming: a student is named `Nguyen van A_SV1234` (typed in, not taken from
// a file name). Students sort by the name part before `_SV...` (Vietnamese
// collation), then by student code. Adding photos to an existing name appends
// them to that student's paper and keeps the score + note.

const SUBJECT_PREFIX = 'exam:subject:';
const TERM_PREFIX = 'exam:term:';
const CLASS_PREFIX = 'exam:class:';
const STUDENT_PREFIX = 'exam:student:';
const PAPER_PREFIX = 'exam:term-paper:';
const ANSWERS_PREFIX = 'exam:term-answers:';
const FILE_PREFIX = 'exams/';
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // per photo (browser compresses first)
const MAX_PHOTOS = 20; // photos per student paper
const MAX_ANSWERS_BYTES = 10 * 1024 * 1024; // đáp án trắc nghiệm XLSX
const MAX_SCORE_LEN = 50;
const MAX_NOTE_LEN = 5000;
const MAX_PROMPT_LEN = 10000; // prompt chấm bài của mỗi lớp
const UUID_RE = /^[0-9a-f-]{36}$/i;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders },
  });
}

function safeFilename(value) {
  return String(value || 'download')
    .replace(/[\r\n]/g, '')
    .replace(/[\\/]/g, '_')
    .slice(0, 220) || 'download';
}

function contentDisposition(filename, inline = false) {
  const ascii = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const kind = inline ? 'inline' : 'attachment';
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function classTitle(subject, className) {
  return `${subject} – ${className}`;
}

// Split `Tran Thi Anh_SV1234` into { name: 'Tran Thi Anh', code: 'SV1234' }.
// Falls back to the whole string as the name when there is no `_code` suffix.
export function parseStudent(displayName) {
  const match = String(displayName || '').match(/^(.*)_([^_]+)$/);
  if (match && match[1].trim()) return { name: match[1], code: match[2] };
  return { name: String(displayName || ''), code: '' };
}

function sortKey(displayName) {
  const { name, code } = parseStudent(displayName);
  return { name: name.replace(/_/g, ' ').replace(/\s+/g, ' ').trim(), code };
}

function viCompare(a, b, numeric = false) {
  try {
    return String(a).localeCompare(String(b), 'vi', { sensitivity: 'base', numeric });
  } catch {
    return String(a).localeCompare(String(b));
  }
}

export function compareStudents(a, b) {
  const ka = sortKey(a.displayName);
  const kb = sortKey(b.displayName);
  return viCompare(ka.name, kb.name) || viCompare(ka.code, kb.code) || viCompare(a.displayName, b.displayName);
}

async function listAll(store, prefix) {
  const items = [];
  let cursor;
  do {
    const options = { prefix };
    if (cursor) options.cursor = cursor;
    const page = await store.list(options);
    // Đọc song song: các record độc lập nhau, đọc nối tiếp từng cái làm
    // trang chủ (đọc hết mọi lớp) và trang lớp đông (85 bài) mất nhiều giây.
    const got = await Promise.all(page.keys.map((key) => store.get(key.name, 'json')));
    for (const item of got) if (item) items.push(item);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return items;
}

async function getClass(store, classId) {
  if (!UUID_RE.test(classId)) return null;
  return store.get(`${CLASS_PREFIX}${classId}`, 'json');
}

async function getSubject(store, subjectId) {
  if (!UUID_RE.test(subjectId)) return null;
  return store.get(`${SUBJECT_PREFIX}${subjectId}`, 'json');
}

async function getTerm(store, termId) {
  if (!UUID_RE.test(termId)) return null;
  return store.get(`${TERM_PREFIX}${termId}`, 'json');
}

async function listTerms(store, subjectId) {
  const terms = await listAll(store, TERM_PREFIX);
  return terms.filter((t) => t.subjectId === subjectId).sort((a, b) => (b.created || 0) - (a.created || 0));
}

async function listClassesOfSubject(store, subjectId) {
  const classes = await listAll(store, CLASS_PREFIX);
  return classes.filter((c) => c.subjectId === subjectId);
}

async function listClassesOfTerm(store, termId) {
  const classes = await listAll(store, CLASS_PREFIX);
  return classes.filter((c) => c.termId === termId).sort((a, b) => (b.created || 0) - (a.created || 0));
}

async function classCounts(store, classId) {
  const students = await listStudents(store, classId);
  return {
    studentCount: students.length,
    gradedCount: students.filter((s) => String(s.score || '').trim() !== '').length,
  };
}

// Xóa 1 lớp + toàn bộ bài + ảnh của lớp (dùng chung cho xóa lớp, xóa kỳ,
// xóa môn). Đề thi + đáp án thuộc về KỲ, không thuộc lớp, nên xóa lớp
// không động vào chúng.
async function deleteClassCascade(store, env, cls) {
  const classId = cls.id;
  const students = await listStudents(store, classId);
  await Promise.allSettled([
    ...students.map(async (s) => {
      await env.FILE_SHARES.delete(`${FILE_PREFIX}${classId}/${s.id}.pdf`);
      for (const p of (s.photos || [])) await env.FILE_SHARES.delete(p.key);
      await store.delete(`${STUDENT_PREFIX}${classId}:${s.id}`);
    }),
  ]);
  await store.delete(`${CLASS_PREFIX}${classId}`);
}

// Xóa 1 kỳ + toàn bộ lớp trong kỳ + đề thi + đáp án của kỳ.
async function deleteTermCascade(store, env, term) {
  const classes = await listClassesOfTerm(store, term.id);
  await Promise.all(classes.map((c) => deleteClassCascade(store, env, c)));
  await Promise.allSettled([
    env.FILE_SHARES.delete(`${FILE_PREFIX}terms/${term.id}/paper.pdf`),
    env.FILE_SHARES.delete(`${FILE_PREFIX}terms/${term.id}/answers.xlsx`),
    store.delete(`${PAPER_PREFIX}${term.id}`),
    store.delete(`${ANSWERS_PREFIX}${term.id}`),
  ]);
  await store.delete(`${TERM_PREFIX}${term.id}`);
}

async function listStudents(store, classId) {
  const students = await listAll(store, `${STUDENT_PREFIX}${classId}:`);
  students.sort(compareStudents);
  return students;
}

// One file per term: the exam PDF or the multiple-choice answer key (XLSX).
function publicTermFile(subjectId, termId, rec, kind) {
  if (!rec) return null;
  return {
    name: rec.name,
    fileName: rec.fileName,
    size: rec.size || 0,
    fileUrl: `/api/examination/subjects/${subjectId}/terms/${termId}/${kind}/file`,
    created: rec.created || 0,
  };
}

function publicStudent(classId, student) {
  const { name, code } = parseStudent(student.displayName);
  const photos = Array.isArray(student.photos) ? student.photos : [];
  const kind = student.kind || (photos.length ? 'photos' : 'pdf');
  const size = kind === 'photos'
    ? photos.reduce((a, p) => a + (p.size || 0), 0)
    : (student.size || 0);
  return {
    id: student.id,
    displayName: student.displayName,
    name,
    studentCode: code,
    kind,
    fileName: student.fileName || `${student.displayName}.pdf`,
    size,
    score: student.score || '',
    note: student.note || '',
    approved: !!student.approved,
    examCode: student.examCode || null,
    studentClass: student.studentClass || null,
    created: student.created || 0,
    updated: student.updated || 0,
    photoCount: photos.length,
    photos: photos.map((p) => ({
      id: p.id,
      size: p.size || 0,
      url: `/api/examination/classes/${classId}/students/${student.id}/photos/${p.id}`,
    })),
    fileUrl: kind === 'pdf'
      ? `/api/examination/classes/${classId}/students/${student.id}/file`
      : null,
  };
}

function csvCell(value) {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function examinationLoginPage() {
  return new Response(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Examination · Đã khóa</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F4F2F8;color:#0F172A;font-family:"Fira Sans",system-ui,sans-serif}.box{width:min(420px,calc(100% - 32px));background:#fff;border:2px solid #E8E6EF;border-radius:22px;padding:28px}.mark{width:48px;height:48px;border-radius:16px;background:#2563EB;color:white;display:grid;place-items:center;font-size:23px;margin-bottom:18px}h1{margin:0;font-size:26px}p{color:#7A7390;font-size:14px}.input{width:100%;margin-top:10px;padding:13px 14px;border:2px solid #E8E6EF;border-radius:14px;background:#F8FAFC;font-size:16px}.input:focus{outline:none;border-color:#2563EB}.btn{width:100%;margin-top:12px;padding:12px;border:0;border-radius:999px;background:#2563EB;color:#fff;font-weight:600;cursor:pointer}.msg{min-height:20px;margin-top:10px;color:#c43d32;font-size:13px}.back{display:inline-block;margin-top:16px;color:#7A7390;text-decoration:none;font-size:13px}</style></head><body><main class="box"><div class="mark">🔒</div><h1>Examination</h1><p>Công cụ này được bảo vệ. Nhập mật khẩu để tiếp tục.</p><form id="f"><input class="input" id="p" type="password" autocomplete="current-password" placeholder="Mật khẩu truy cập" autofocus><button class="btn">Mở khóa</button><div class="msg" id="m"></div></form><a class="back" href="/">← Trang chính</a></main><script>document.getElementById('f').onsubmit=async e=>{e.preventDefault();const p=document.getElementById('p'),m=document.getElementById('m');m.textContent='Đang kiểm tra...';try{const r=await fetch('/api/password-auth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:p.value})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Mật khẩu không đúng.');location.reload()}catch(x){m.textContent=x.message;p.select()}};</script></body></html>`, { status: 401, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export async function serveExaminationPage(request, env) {
  const assetUrl = new URL(request.url);
  assetUrl.pathname = '/examination/';
  const response = await env.ASSETS.fetch(new Request(assetUrl, request));
  const headers = new Headers(response.headers);
  headers.set('cache-control', 'no-store, no-cache, must-revalidate');
  headers.set('pragma', 'no-cache');
  headers.set('expires', '0');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export async function handleExaminationApi(request, env, url) {
  if (!env.SHORT_LINKS) return json({ error: 'Storage is not configured.' }, 503);
  if (!env.FILE_SHARES) return json({ error: 'File storage is not configured.' }, 503);
  const store = env.SHORT_LINKS;

  // GET /api/examination/subjects — list subjects, newest first, with counts.
  if (url.pathname === '/api/examination/subjects' && request.method === 'GET') {
    const subjects = await listAll(store, SUBJECT_PREFIX);
    subjects.sort((a, b) => (b.created || 0) - (a.created || 0));
    const out = await Promise.all(subjects.map(async (s) => {
      const terms = await listTerms(store, s.id);
      const classes = await listClassesOfSubject(store, s.id);
      const counts = await Promise.all(classes.map((c) => classCounts(store, c.id)));
      return {
        id: s.id, name: s.name, created: s.created || 0, updated: s.updated || 0,
        termCount: terms.length, classCount: classes.length,
        studentCount: counts.reduce((a, x) => a + x.studentCount, 0),
        gradedCount: counts.reduce((a, x) => a + x.gradedCount, 0),
      };
    }));
    return json({ subjects: out });
  }

  // POST /api/examination/subjects — create a subject (name only).
  if (url.pathname === '/api/examination/subjects' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || '').trim().slice(0, 100);
    if (!name) return json({ error: 'Vui lòng nhập tên môn học.' }, 400);
    const now = Date.now();
    const item = { id: crypto.randomUUID(), name, created: now, updated: now };
    await store.put(`${SUBJECT_PREFIX}${item.id}`, JSON.stringify(item));
    return json({ subject: { ...item, termCount: 0, classCount: 0, studentCount: 0, gradedCount: 0 } }, 201);
  }

  // GET/DELETE /api/examination/subjects/:sid/terms/:tid
  // POST /api/examination/subjects/:sid/terms/:tid/classes — create a class
  // inside a term (class name only; subject + term are inherited).
  const termMatch = url.pathname.match(/^\/api\/examination\/subjects\/([0-9a-f-]{36})\/terms\/([0-9a-f-]{36})(\/classes)?$/i);
  if (termMatch) {
    const subjectId = termMatch[1], termId = termMatch[2], isClasses = !!termMatch[3];
    const subject = await getSubject(store, subjectId);
    if (!subject) return json({ error: 'Không tìm thấy môn học.' }, 404);
    const term = await getTerm(store, termId);
    if (!term || term.subjectId !== subjectId) return json({ error: 'Không tìm thấy kỳ.' }, 404);
    if (isClasses) {
      if (request.method !== 'POST') return json({ error: 'Not found.' }, 404);
      const body = await request.json().catch(() => ({}));
      const className = String(body.className || '').trim().slice(0, 100);
      if (!className) return json({ error: 'Vui lòng nhập tên lớp.' }, 400);
      const now = Date.now();
      const item = { id: crypto.randomUUID(), subjectId, termId, subject: subject.name, className, title: classTitle(subject.name, className), created: now, updated: now };
      await store.put(`${CLASS_PREFIX}${item.id}`, JSON.stringify(item));
      return json({ class: { ...item, studentCount: 0, gradedCount: 0, hasPrompt: false } }, 201);
    }
    if (request.method === 'GET') {
      const classes = await listClassesOfTerm(store, termId);
      const out = await Promise.all(classes.map(async (c) => {
        const counts = await classCounts(store, c.id);
        return {
          id: c.id, subjectId: c.subjectId || null, termId: c.termId || null,
          subject: c.subject, className: c.className,
          title: c.title || classTitle(c.subject, c.className),
          created: c.created || 0, updated: c.updated || 0,
          studentCount: counts.studentCount, gradedCount: counts.gradedCount,
          hasPrompt: !!(c.prompt && String(c.prompt).trim()),
        };
      }));
      // Đề thi + đáp án của kỳ (dùng chung cho mọi lớp trong kỳ).
      const paper = await store.get(`${PAPER_PREFIX}${termId}`, 'json');
      const answers = await store.get(`${ANSWERS_PREFIX}${termId}`, 'json');
      return json({
        subject: { id: subject.id, name: subject.name },
        term: { id: term.id, subjectId: term.subjectId, name: term.name, created: term.created || 0, updated: term.updated || 0 },
        classes: out,
        paper: publicTermFile(subjectId, termId, paper, 'paper'),
        answers: publicTermFile(subjectId, termId, answers, 'answers'),
      });
    }
    if (request.method === 'DELETE') {
      await deleteTermCascade(store, env, term);
      return new Response(null, { status: 204 });
    }
    return json({ error: 'Not found.' }, 404);
  }

  // The term exam PDF and the multiple-choice answer key (XLSX).
  // One file of each per term, shared by all classes in the term;
  // uploading again replaces the old file.
  //   GET    .../subjects/:sid/terms/:tid/paper          — metadata { paper } (null when none)
  //   POST   .../subjects/:sid/terms/:tid/paper          — upload one PDF (raw body, x-file-name header)
  //   GET    .../subjects/:sid/terms/:tid/paper/file     — view the PDF inline
  //   DELETE .../subjects/:sid/terms/:tid/paper          — remove the exam PDF
  //   .../answers works the same for the XLSX answer key.
  const termFileMatch = url.pathname.match(/^\/api\/examination\/subjects\/([0-9a-f-]{36})\/terms\/([0-9a-f-]{36})\/(paper|answers)(\/file)?$/i);
  if (termFileMatch) {
    const subjectId = termFileMatch[1];
    const termId = termFileMatch[2];
    const kind = termFileMatch[3].toLowerCase(); // 'paper' | 'answers'
    const isFile = !!termFileMatch[4];
    const subject = await getSubject(store, subjectId);
    if (!subject) return json({ error: 'Không tìm thấy môn học.' }, 404);
    const term = await getTerm(store, termId);
    if (!term || term.subjectId !== subjectId) return json({ error: 'Không tìm thấy kỳ.' }, 404);
    const isPaper = kind === 'paper';
    const prefix = isPaper ? PAPER_PREFIX : ANSWERS_PREFIX;
    const r2Key = `${FILE_PREFIX}terms/${termId}/${isPaper ? 'paper.pdf' : 'answers.xlsx'}`;
    const maxBytes = isPaper ? MAX_FILE_BYTES : MAX_ANSWERS_BYTES;
    const label = isPaper ? 'đề thi' : 'đáp án trắc nghiệm';
    const extRe = isPaper ? /\.pdf$/i : /\.xlsx$/i;
    const mime = isPaper ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    if (!isFile && request.method === 'GET') {
      const rec = await store.get(`${prefix}${termId}`, 'json');
      return json({ [kind]: publicTermFile(subjectId, termId, rec, kind) });
    }

    if (!isFile && request.method === 'POST') {
      if (!request.body) return json({ error: 'Không nhận được file.' }, 400);
      const length = Number(request.headers.get('content-length') || 0);
      if (length > maxBytes) return json({ error: isPaper ? 'File PDF tối đa 20 MB.' : 'File XLSX tối đa 10 MB.' }, 413);
      const defaultName = isPaper ? 'De Thi.pdf' : 'Dap an.xlsx';
      let fileName = defaultName;
      try { fileName = decodeURIComponent(request.headers.get('x-file-name') || defaultName); } catch {}
      fileName = safeFilename(fileName);
      if (!extRe.test(fileName)) return json({ error: isPaper ? 'Chỉ nhận file PDF.' : 'Chỉ nhận file XLSX.' }, 400);
      const type = (request.headers.get('content-type') || '').toLowerCase();
      if (type && type !== mime && type !== 'application/octet-stream') {
        return json({ error: isPaper ? 'Chỉ nhận file PDF.' : 'Chỉ nhận file XLSX.' }, 400);
      }
      await env.FILE_SHARES.put(r2Key, request.body, {
        httpMetadata: { contentType: mime },
        customMetadata: { originalName: fileName, termId },
      });
      const head = await env.FILE_SHARES.head(r2Key);
      if (head && head.size > maxBytes) {
        await env.FILE_SHARES.delete(r2Key);
        return json({ error: isPaper ? 'File PDF tối đa 20 MB.' : 'File XLSX tối đa 10 MB.' }, 413);
      }
      const prev = await store.get(`${prefix}${termId}`, 'json');
      const now = Date.now();
      const item = {
        name: fileName.replace(/\.(pdf|xlsx)$/i, '').trim() || (isPaper ? 'De Thi' : 'Dap an'),
        fileName,
        size: head?.size ?? length,
        created: prev?.created || now,
        updated: now,
      };
      await store.put(`${prefix}${termId}`, JSON.stringify(item));
      return json({ [kind]: publicTermFile(subjectId, termId, item, kind) }, prev ? 200 : 201);
    }

    if (isFile && request.method === 'GET') {
      const rec = await store.get(`${prefix}${termId}`, 'json');
      if (!rec) return new Response('Not found.', { status: 404 });
      const object = await env.FILE_SHARES.get(r2Key);
      if (!object) return new Response('File not found.', { status: 404 });
      const headers = new Headers();
      object.writeHttpMetadata(headers);
      headers.set('content-type', mime);
      headers.set('content-disposition', contentDisposition(rec.fileName || (isPaper ? 'de-thi.pdf' : 'dap-an.xlsx'), url.searchParams.get('download') !== '1'));
      headers.set('content-length', String(object.size));
      headers.set('cache-control', 'private, max-age=0, no-store');
      return new Response(object.body, { headers });
    }

    if (!isFile && request.method === 'DELETE') {
      const rec = await store.get(`${prefix}${termId}`, 'json');
      if (!rec) return json({ error: `Không có file ${label}.` }, 404);
      await env.FILE_SHARES.delete(r2Key);
      await store.delete(`${prefix}${termId}`);
      return new Response(null, { status: 204 });
    }

    return json({ error: 'Not found.' }, 404);
  }

  // GET/POST /api/examination/subjects/:sid/terms — terms of one subject.
  const termsMatch = url.pathname.match(/^\/api\/examination\/subjects\/([0-9a-f-]{36})\/terms$/i);
  if (termsMatch) {
    const subjectId = termsMatch[1];
    const subject = await getSubject(store, subjectId);
    if (!subject) return json({ error: 'Không tìm thấy môn học.' }, 404);
    if (request.method === 'GET') {
      const terms = await listTerms(store, subjectId);
      const out = await Promise.all(terms.map(async (t) => {
        const classes = await listClassesOfTerm(store, t.id);
        const counts = await Promise.all(classes.map((c) => classCounts(store, c.id)));
        return {
          id: t.id, subjectId: t.subjectId, name: t.name, created: t.created || 0, updated: t.updated || 0,
          classCount: classes.length,
          studentCount: counts.reduce((a, x) => a + x.studentCount, 0),
          gradedCount: counts.reduce((a, x) => a + x.gradedCount, 0),
        };
      }));
      return json({ subject: { id: subject.id, name: subject.name }, terms: out });
    }
    if (request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const name = String(body.name || '').trim().slice(0, 100);
      if (!name) return json({ error: 'Vui lòng nhập tên kỳ.' }, 400);
      const now = Date.now();
      const item = { id: crypto.randomUUID(), subjectId, name, created: now, updated: now };
      await store.put(`${TERM_PREFIX}${item.id}`, JSON.stringify(item));
      return json({ term: { ...item, classCount: 0, studentCount: 0, gradedCount: 0 } }, 201);
    }
    return json({ error: 'Not found.' }, 404);
  }

  // DELETE /api/examination/subjects/:sid — delete a subject and everything
  // inside it (terms, classes, students, photos, exam PDFs, answer keys).
  const subjectMatch = url.pathname.match(/^\/api\/examination\/subjects\/([0-9a-f-]{36})$/i);
  if (subjectMatch) {
    const subject = await getSubject(store, subjectMatch[1]);
    if (!subject) return json({ error: 'Không tìm thấy môn học.' }, 404);
    if (request.method === 'DELETE') {
      const terms = await listTerms(store, subject.id);
      await Promise.all(terms.map((t) => deleteTermCascade(store, env, t)));
      await store.delete(`${SUBJECT_PREFIX}${subject.id}`);
      return new Response(null, { status: 204 });
    }
    return json({ error: 'Not found.' }, 404);
  }

  const classMatch = url.pathname.match(/^\/api\/examination\/classes\/([0-9a-f-]{36})$/i);
  if (classMatch) {
    const classId = classMatch[1];
    const cls = await getClass(store, classId);
    if (!cls) return json({ error: 'Không tìm thấy lớp.' }, 404);

    if (request.method === 'GET') {
      const students = await listStudents(store, classId);
      // Đề thi + đáp án thuộc về KỲ của lớp, lấy theo termId của lớp.
      const termId = cls.termId || null;
      const subjectId = cls.subjectId || null;
      const paper = termId ? await store.get(`${PAPER_PREFIX}${termId}`, 'json') : null;
      const answers = termId ? await store.get(`${ANSWERS_PREFIX}${termId}`, 'json') : null;
      return json({
        class: cls,
        students: students.map((s) => publicStudent(classId, s)),
        paper: termId ? publicTermFile(subjectId, termId, paper, 'paper') : null,
        answers: termId ? publicTermFile(subjectId, termId, answers, 'answers') : null,
      });
    }

    // PUT — lưu prompt chấm bài của lớp (đáp án + barem để AI chấm theo).
    if (request.method === 'PUT') {
      const body = await request.json().catch(() => ({}));
      const prompt = String(body.prompt ?? '').slice(0, MAX_PROMPT_LEN);
      const item = { ...cls, prompt, updated: Date.now() };
      await store.put(`${CLASS_PREFIX}${classId}`, JSON.stringify(item));
      return json({ class: item });
    }

    if (request.method === 'DELETE') {
      await deleteClassCascade(store, env, cls);
      return new Response(null, { status: 204 });
    }
  }

  // GET /api/examination/classes/:id/export — CSV 6 cột: STT,Tên Sinh Viên,Mã SV,Lớp,Mã Đề,Điểm Số.
  const exportMatch = url.pathname.match(/^\/api\/examination\/classes\/([0-9a-f-]{36})\/export$/i);
  if (exportMatch && request.method === 'GET') {
    const classId = exportMatch[1];
    const cls = await getClass(store, classId);
    if (!cls) return json({ error: 'Không tìm thấy lớp.' }, 404);
    const students = await listStudents(store, classId);
    const lines = ['STT,Tên Sinh Viên,Mã SV,Lớp,Mã Đề,Điểm Số'];
    students.forEach((s, i) => {
      const { name, code } = parseStudent(s.displayName);
      lines.push([i + 1, name, code, s.studentClass || '', s.examCode || '', s.score || ''].map(csvCell).join(','));
    });
    const csv = `\uFEFF${lines.join('\n')}\n`;
    const filename = `diem-${cls.subject}-${cls.className}.csv`.replace(/\s+/g, '-');
    return new Response(csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': contentDisposition(safeFilename(filename)),
        'cache-control': 'no-store',
      },
    });
  }

  // POST /api/examination/classes/:id/students — two modes:
  //   JSON { displayName } creates the student (photos are added afterwards
  //   via the /photos endpoint). Same name (case-insensitive) returns the
  //   existing student so new photos append to it, keeping score + note.
  //   Raw PDF body (x-file-name header) is the legacy upload path: same
  //   display name replaces that student's PDF and keeps score + note.
  const uploadMatch = url.pathname.match(/^\/api\/examination\/classes\/([0-9a-f-]{36})\/students$/i);
  if (uploadMatch && request.method === 'POST') {
    const classId = uploadMatch[1];
    const cls = await getClass(store, classId);
    if (!cls) return json({ error: 'Không tìm thấy lớp.' }, 404);
    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const body = await request.json().catch(() => ({}));
      const displayName = String(body.displayName || '').trim().slice(0, 200);
      if (!displayName) return json({ error: 'Vui lòng nhập tên sinh viên.' }, 400);
      // Lớp của sinh viên (vd "K65.KTCDT") — ô nhập text tự do, bắt buộc khi
      // tạo bài mới (đa số là K65.KTCDT nhưng cũng có lớp khác, vd
      // K64.KSKTNLDHKK, nên không làm dropdown cố định). Bài cũ chưa có lớp
      // thì để trống, không tự điền mặc định.
      const studentClass = String(body.studentClass || '').trim().slice(0, 100);
      if (!studentClass) return json({ error: 'Vui lòng nhập tên lớp.' }, 400);
      // Mã đề mà bài này làm (vd "101") — chuỗi tự do, không cần khớp với
      // file đề thi hay đáp án. Thêm ảnh vào bài cũ thì chỉ cập nhật mã đề
      // khi có nhập mã mới; để trống thì giữ mã đề cũ.
      const examCodeProvided = body.examCode !== undefined && body.examCode !== null && String(body.examCode).trim() !== '';
      const examCode = examCodeProvided ? String(body.examCode).trim().slice(0, 20) : null;
      const students = await listStudents(store, classId);
      const existing = students.find((s) => s.displayName.toLowerCase() === displayName.toLowerCase());
      if (existing) {
        // Thêm ảnh vào bài cũ: giữ điểm + ghi chú, cập nhật mã đề nếu có nhập,
        // lớp luôn cập nhật theo ô nhập.
        const updated = { ...existing, studentClass, updated: Date.now() };
        if (examCodeProvided) updated.examCode = examCode;
        await store.put(`${STUDENT_PREFIX}${classId}:${existing.id}`, JSON.stringify(updated));
        return json({ student: publicStudent(classId, updated), existed: true }, 200);
      }
      const now = Date.now();
      const item = {
        id: crypto.randomUUID(), classId, displayName, kind: 'photos', photos: [],
        fileName: '', size: 0, score: '', note: '', examCode, studentClass, created: now, updated: now,
      };
      await store.put(`${STUDENT_PREFIX}${classId}:${item.id}`, JSON.stringify(item));
      return json({ student: publicStudent(classId, item), existed: false }, 201);
    }
    if (!request.body) return json({ error: 'Không nhận được file.' }, 400);
    const length = Number(request.headers.get('content-length') || 0);
    if (length > MAX_FILE_BYTES) return json({ error: 'File PDF tối đa 20 MB.' }, 413);
    let fileName = 'bai-kiem-tra.pdf';
    try { fileName = decodeURIComponent(request.headers.get('x-file-name') || 'bai-kiem-tra.pdf'); } catch {}
    fileName = safeFilename(fileName);
    if (!/\.pdf$/i.test(fileName)) return json({ error: 'Chỉ nhận file PDF.' }, 400);
    const type = (request.headers.get('content-type') || '').toLowerCase();
    if (type && type !== 'application/pdf' && type !== 'application/octet-stream') {
      return json({ error: 'Chỉ nhận file PDF.' }, 400);
    }
    const displayName = fileName.replace(/\.pdf$/i, '');
    if (!displayName) return json({ error: 'Tên file không hợp lệ.' }, 400);
    const students = await listStudents(store, classId);
    const existing = students.find((s) => s.displayName === displayName);
    const studentId = existing ? existing.id : crypto.randomUUID();
    const key = `${FILE_PREFIX}${classId}/${studentId}.pdf`;
    await env.FILE_SHARES.put(key, request.body, {
      httpMetadata: { contentType: 'application/pdf' },
      customMetadata: { originalName: fileName, displayName, classId },
    });
    const head = await env.FILE_SHARES.head(key);
    if (head && head.size > MAX_FILE_BYTES) {
      await env.FILE_SHARES.delete(key);
      return json({ error: 'File PDF tối đa 20 MB.' }, 413);
    }
    const now = Date.now();
    const item = {
      id: studentId,
      classId,
      displayName,
      fileName,
      size: head?.size ?? length,
      score: existing ? existing.score || '' : '',
      note: existing ? existing.note || '' : '',
      studentClass: existing ? existing.studentClass || null : null,
      created: existing ? existing.created || now : now,
      updated: now,
    };
    await store.put(`${STUDENT_PREFIX}${classId}:${studentId}`, JSON.stringify(item));
    return json({ student: publicStudent(classId, item), replaced: !!existing }, existing ? 200 : 201);
  }

  // Photo endpoints for one student's paper.
  //   POST .../students/:id/photos — add one photo (raw image body).
  //   GET  .../students/:id/photos/:photoId — view the photo inline.
  //   DELETE .../students/:id/photos/:photoId — remove one photo.
  // Uploads must be sequential per student: each POST reads the student
  // record, appends the photo and writes it back.
  const photoMatch = url.pathname.match(/^\/api\/examination\/classes\/([0-9a-f-]{36})\/students\/([0-9a-f-]{36})\/photos(?:\/([0-9a-f-]{36}))?$/i);
  if (photoMatch) {
    const classId = photoMatch[1];
    const studentId = photoMatch[2];
    const photoId = photoMatch[3];
    const cls = await getClass(store, classId);
    if (!cls) return json({ error: 'Không tìm thấy lớp.' }, 404);
    const student = await store.get(`${STUDENT_PREFIX}${classId}:${studentId}`, 'json');
    if (!student) return json({ error: 'Không tìm thấy bài kiểm tra.' }, 404);
    const photos = Array.isArray(student.photos) ? student.photos : [];

    if (request.method === 'POST' && !photoId) {
      if (photos.length >= MAX_PHOTOS) return json({ error: `Mỗi bài kiểm tra tối đa ${MAX_PHOTOS} ảnh.` }, 400);
      const type = (request.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
      if (!type.startsWith('image/')) return json({ error: 'Chỉ nhận file ảnh.' }, 400);
      if (!request.body) return json({ error: 'Không nhận được ảnh.' }, 400);
      const buf = await request.arrayBuffer();
      if (!buf.byteLength) return json({ error: 'Không nhận được ảnh.' }, 400);
      if (buf.byteLength > MAX_PHOTO_BYTES) return json({ error: 'Mỗi ảnh tối đa 10 MB.' }, 413);
      const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('gif') ? 'gif' : 'jpg';
      const id = crypto.randomUUID();
      const key = `${FILE_PREFIX}${classId}/${studentId}/${id}.${ext}`;
      await env.FILE_SHARES.put(key, buf, { httpMetadata: { contentType: type } });
      const now = Date.now();
      const item = {
        ...student,
        kind: 'photos',
        photos: [...photos, { id, key, size: buf.byteLength, created: now }],
        updated: now,
      };
      await store.put(`${STUDENT_PREFIX}${classId}:${studentId}`, JSON.stringify(item));
      return json({ student: publicStudent(classId, item) }, 201);
    }

    if (request.method === 'GET' && photoId) {
      const idx = photos.findIndex((p) => p.id === photoId);
      if (idx < 0) return new Response('Not found.', { status: 404 });
      const photo = photos[idx];
      const object = await env.FILE_SHARES.get(photo.key);
      if (!object) return new Response('Not found.', { status: 404 });
      const headers = new Headers();
      object.writeHttpMetadata(headers);
      const ext = photo.key.split('.').pop() || 'jpg';
      headers.set('content-disposition', contentDisposition(
        `${student.displayName}_anh${idx + 1}.${ext}`,
        url.searchParams.get('download') !== '1',
      ));
      headers.set('content-length', String(object.size));
      headers.set('cache-control', 'private, max-age=0, no-store');
      return new Response(object.body, { headers });
    }

    if (request.method === 'DELETE' && photoId) {
      const photo = photos.find((p) => p.id === photoId);
      if (!photo) return json({ error: 'Không tìm thấy ảnh.' }, 404);
      await env.FILE_SHARES.delete(photo.key);
      const item = {
        ...student,
        photos: photos.filter((p) => p.id !== photoId),
        updated: Date.now(),
      };
      await store.put(`${STUDENT_PREFIX}${classId}:${studentId}`, JSON.stringify(item));
      return json({ student: publicStudent(classId, item) });
    }

    return json({ error: 'Not found.' }, 404);
  }

  const studentMatch = url.pathname.match(/^\/api\/examination\/classes\/([0-9a-f-]{36})\/students\/([0-9a-f-]{36})(\/file)?$/i);
  if (studentMatch) {
    const classId = studentMatch[1];
    const studentId = studentMatch[2];
    const isFile = !!studentMatch[3];
    const student = await store.get(`${STUDENT_PREFIX}${classId}:${studentId}`, 'json');
    if (!student) return json({ error: 'Không tìm thấy bài kiểm tra.' }, 404);

    // GET .../students/:id/file — stream the PDF inline so the browser
    // viewer (and the Muse extension) can read it. ?download=1 downloads it.
    if (isFile && request.method === 'GET') {
      const object = await env.FILE_SHARES.get(`${FILE_PREFIX}${classId}/${studentId}.pdf`);
      if (!object) return new Response('File not found.', { status: 404 });
      const headers = new Headers();
      object.writeHttpMetadata(headers);
      headers.set('content-type', 'application/pdf');
      headers.set('content-disposition', contentDisposition(student.fileName || `${student.displayName}.pdf`, url.searchParams.get('download') !== '1'));
      headers.set('content-length', String(object.size));
      headers.set('cache-control', 'private, max-age=0, no-store');
      return new Response(object.body, { headers });
    }

    // PUT .../students/:id — save score + note, rename the student, change
    // the exam code (mã đề) or the student's class (lớp), or set the
    // approval flag (approved). Only fields present in the body are changed.
    if (!isFile && request.method === 'PUT') {
      const body = await request.json().catch(() => ({}));
      const item = { ...student };
      if ('score' in body) item.score = String(body.score ?? '').trim().slice(0, MAX_SCORE_LEN);
      if ('note' in body) item.note = String(body.note ?? '').trim().slice(0, MAX_NOTE_LEN);
      if ('approved' in body) item.approved = body.approved === true;
      if (body.displayName !== undefined) {
        const displayName = String(body.displayName || '').trim().slice(0, 200);
        if (!displayName) return json({ error: 'Vui lòng nhập tên sinh viên.' }, 400);
        const students = await listStudents(store, classId);
        const clash = students.find((s) => s.id !== studentId && s.displayName.toLowerCase() === displayName.toLowerCase());
        if (clash) return json({ error: 'Tên sinh viên đã tồn tại trong lớp.' }, 400);
        item.displayName = displayName;
      }
      if ('examCode' in body) {
        item.examCode = (body.examCode === null || body.examCode === '')
          ? null
          : String(body.examCode).trim().slice(0, 20) || null;
      }
      if ('studentClass' in body) {
        item.studentClass = (body.studentClass === null || body.studentClass === '')
          ? null
          : String(body.studentClass).trim().slice(0, 100) || null;
      }
      item.updated = Date.now();
      await store.put(`${STUDENT_PREFIX}${classId}:${studentId}`, JSON.stringify(item));
      return json({ student: publicStudent(classId, item) });
    }

    // DELETE .../students/:id — remove the paper: record + all R2 objects
    // (photos and legacy PDF). Scores and notes go with it.
    if (!isFile && request.method === 'DELETE') {
      await env.FILE_SHARES.delete(`${FILE_PREFIX}${classId}/${studentId}.pdf`);
      for (const p of (student.photos || [])) await env.FILE_SHARES.delete(p.key);
      await store.delete(`${STUDENT_PREFIX}${classId}:${studentId}`);
      return new Response(null, { status: 204 });
    }
  }

  return json({ error: 'Not found.' }, 404);
}
