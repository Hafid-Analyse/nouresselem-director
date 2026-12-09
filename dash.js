/**
 * لوحة المدير — مدرسة نور السلام القرآنية
 * • البيانات تُنزَّل مضغوطة مرة واحدة من الخادم وتُحفظ في الجهاز (IndexedDB)
 * • عند الفتح: تظهر اللوحة فوراً من الجهاز، ثم يُسأل الخادم: هل تغيّر شيء؟
 * • كل الفلاتر والحسابات تجري في الجهاز (crossfilter) ← نتيجة لحظية
 */
(() => {
'use strict';

/* ───────── أدوات عامة ───────── */
const $ = id => document.getElementById(id);
const LS = {
  get(k) { try { return JSON.parse(localStorage.getItem('nsd.' + k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('nsd.' + k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem('nsd.' + k); } catch (e) {} }
};
const fmt = n => n.toLocaleString('en-US');
const pct = (v, dig = 1) => v == null ? '—' : (v * 100).toFixed(dig);
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const lvlOf = (r, good, mid) => r == null ? '' : r >= good ? 'ok' : r >= mid ? 'warn' : 'bad';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hhmm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

/* ───────── التخزين في الجهاز ───────── */
let dbP = null;
function db() {
  if (!dbP) dbP = new Promise(res => {
    try { const r = indexedDB.open('nsd', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }
    catch (e) { res(null); }
  });
  return dbP;
}
async function idbGet(k) {
  const d = await db(); if (!d) return null;
  return new Promise(res => { try { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); } });
}
async function idbSet(k, v) {
  const d = await db(); if (!d) return;
  return new Promise(res => { try { const t = d.transaction('kv', 'readwrite'); v == null ? t.objectStore('kv').delete(k) : t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; } catch (e) { res(); } });
}

/* ───────── الاتصال بالخادم ───────── */
const canGz = typeof DecompressionStream !== 'undefined';
async function call(body) {
  const ctrl = new AbortController(), tm = setTimeout(() => ctrl.abort(), 90000);
  try {
    const r = await fetch(window.APP_CONFIG.API_URL, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: ctrl.signal });
    const j = await r.json();
    if (!j.ok) { const e = new Error(j.message || 'حدث خطأ في الخادم'); e.code = j.error || 'ERROR'; throw e; }
    return j.data;
  } catch (e) {
    if (!e.code) { e.code = 'NET'; e.message = 'تعذّر الاتصال بالخادم، تحقق من الإنترنت'; }
    throw e;
  } finally { clearTimeout(tm); }
}
async function gunzip(b64) {
  const bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}
async function fetchData(code, ver) {
  const r = await call({ action: 'dash', code, ver: ver || '', raw: !canGz });
  // التبويبات المسموحة تأتي من جدول المستخدمين في صفحة الإعدادات (خادم قديم بلا رموز ← لا دخول)
  if (!Array.isArray(r.tabs)) { const e = new Error('الخادم لم يُحدَّث بعد: انشر نسخة Code.gs الجديدة'); e.code = 'OLD_SERVER'; throw e; }
  const who = { name: r.name || '', title: r.title || '', tabs: r.tabs };
  if (r.same) return { ver: r.ver, same: true, ...who };
  return { ver: r.ver, data: r.data || await gunzip(r.gz), ...who };
}

/* ───────── المستخدم الحالي (جدول المستخدمين في صفحة الإعدادات) ───────── */
let USER = { name: '', title: '', tabs: [] };
// «متابعة الغياب» تظهر ضمنياً لمن له تبويب الحضور
const canSee = t => (USER.tabs || []).indexOf(t === 'abs' ? 'att' : t) > -1;
function applyRole() {
  for (const box of ['tabs', 'dtabs']) for (const b of $(box).children) b.hidden = !canSee(b.dataset.t);
  $('who').textContent = [USER.name, USER.title].filter(Boolean).join(' · ');
  $('notabs').hidden = (USER.tabs || []).length > 0;
  const sb = $('sopen'); if (sb) sb.hidden = !canStu();
}

/* ───────── المعجم والثوابت ───────── */
const DAY = 864e5;
const MONTHS = ['جانفي', 'فيفري', 'مارس', 'أفريل', 'ماي', 'جوان', 'جويلية', 'أوت', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const wdOf = n => (n + 4) % 7;   // رقم اليوم منذ 1970 ← يوم الأسبوع (0 = الأحد)

/* ───────── البيانات بعد التحويل (تُعاد عند كل تحديث) ───────── */
let START, NDAYS, NW, TODAY, FIRST, weeks, HOLI, holWeeks, RAM, PERIODS, LV, CUR, ST, TRAD, TO, SJ, OFFR, QT, W, GR = [];
let classes, teachers, students, att, logs, lessons, quran, offs, notes = [], absList = [], RAW = null;
let cf, dDim, cDim, sDim, all, byWeek, byCls, byStu;
let cf2, dDim2, cDim2, tDim2, sjDim, stDim, all2, byT2, bySj, bySt;

const dLabel = d => { const x = new Date((START + d) * DAY); return x.getUTCDate() + ' ' + MONTHS[x.getUTCMonth()]; };
const wOf = d => Math.floor(d / 7);
const attR = p => p.n ? (p.n - p.ab) / p.n : null;
const recR = p => (p.n - p.ab) ? p.r / (p.n - p.ab) : null;
const add = (p, v) => { p.n++; if (v.a === 2) p.ab++; else if (v.a === 1) p.l++; p.r += v.r; return p; };
const rem = (p, v) => { p.n--; if (v.a === 2) p.ab--; else if (v.a === 1) p.l--; p.r -= v.r; return p; };
const ini = () => ({ n: 0, ab: 0, l: 0, r: 0 });
const isIA = l => l.st.some(x => !TRAD.has(x));
const add2 = (p, v) => { p.n++; p.st += v.st.length; p.to += v.to.length ? 1 : 0; p.ia += isIA(v) ? 1 : 0; return p; };
const rem2 = (p, v) => { p.n--; p.st -= v.st.length; p.to -= v.to.length ? 1 : 0; p.ia -= isIA(v) ? 1 : 0; return p; };
const ini2 = () => ({ n: 0, st: 0, to: 0, ia: 0 });
const score = p => p.n ? 100 * (W[0] * p.ia / p.n + W[1] * p.to / p.n + W[2] * Math.min(1, p.st / p.n / 2.5)) / (W[0] + W[1] + W[2] || 1) : null;

function load(raw) {
  RAW = raw; SIDX = null;
  TODAY = raw.today;
  const days = raw.att.d.concat(raw.logs.map(l => l[0]));
  const first = raw.season != null ? raw.season : (days.length ? Math.min(...days) : TODAY - 6);
  START = first - ((wdOf(first) - 6 + 7) % 7);               // الأسبوع يبدأ يوم السبت
  NDAYS = Math.max(1, TODAY - START + 1);
  NW = wOf(NDAYS - 1) + 1;
  const off0 = first - START;
  FIRST = off0;
  const inSeason = n => n >= first && n <= TODAY;
  weeks = Array.from({ length: NW }, (_, w) => dLabel(w * 7));

  HOLI = (raw.holidays || []).map(h => [h[0] - START, h[1] - START, h[2]]).filter(h => h[1] >= 0 && h[0] < NDAYS);
  const isHol = d => HOLI.some(h => d >= h[0] && d <= h[1]);
  holWeeks = HOLI.map(h => [Math.max(0, wOf(h[0]) + (h[0] % 7 > 3 ? 1 : 0)), Math.min(NW - 1, wOf(h[1]) - (h[1] % 7 < 3 ? 1 : 0)), h[2]]).filter(h => h[0] <= h[1]);
  RAM = raw.ramadan && raw.ramadan[1] - START >= 0 && raw.ramadan[0] - START < NDAYS ? [Math.max(0, raw.ramadan[0] - START), Math.min(NDAYS - 1, raw.ramadan[1] - START)] : null;

  // القوائم
  ST = raw.lists.st; TO = raw.lists.to; SJ = raw.lists.sj; OFFR = raw.lists.off; QT = raw.lists.qt; GR = raw.lists.gr || [];
  TRAD = new Set(ST.map((s, i) => (raw.trad || []).indexOf(s) > -1 ? i : -1).filter(i => i > -1));
  W = raw.weights || [40, 30, 30];
  LV = (raw.levels || []).slice();
  raw.classes.forEach(c => { const l = c.level || 'بدون مستوى'; if (LV.indexOf(l) < 0) LV.push(l); });
  CUR = lv => (raw.curriculum || {})[LV[lv]] || [];

  // القواميس
  classes = raw.classes.map((c, i) => ({ id: i, code: c.id, name: c.name, lv: LV.indexOf(c.level || 'بدون مستوى'), type: c.type, days: c.days || [], on: c.on, rows: 0 }));
  teachers = raw.teachers.map((t, i) => ({ id: i, code: t.id, name: t.name, on: t.on, cls: [], main: false, role: 'معلم مادة' }));
  students = raw.students.map((s, i) => ({ id: i, code: s.id, name: s.name, c: s.c }));
  raw.assign.forEach(a => { const t = teachers[a.t]; if (t.cls.indexOf(a.c) < 0) t.cls.push(a.c); if (a.main) { t.main = true; t.role = 'معلم قسم'; } });

  // الحضور والاستظهار
  att = [];
  const A = raw.att;
  for (let i = 0; i < A.d.length; i++) {
    if (!inSeason(A.d[i])) continue;
    const s = students[A.s[i]];
    if (s.c == null || s.c < 0) s.c = A.c[i];
    classes[A.c[i]].rows++;
    att.push({ d: A.d[i] - START, c: A.c[i], s: A.s[i], a: A.a[i], r: A.r[i] === 1 ? 1 : 0, g: A.r[i] === 1 && A.g ? A.g[i] : -1 });
  }
  // الغيابات + ما سُجّل لها من عذر (att.x: رقم السطر ← [السبب، أحضر عذراً، مقبول، كاتب العذر])
  absList = [];
  const X = A.x || {};
  for (let i = 0; i < A.d.length; i++) {
    if (A.a[i] !== 2 || !inSeason(A.d[i])) continue;
    const e = X[i] || ['', -1, -1, ''];
    absList.push(exSet({ i, d: A.d[i] - START, c: A.c[i], s: A.s[i] }, e));
  }

  // السجل اليومي ← دروس + حصص قرآن + أيام لم تُقدَّم + تقارير مُرسلة
  lessons = []; quran = []; offs = []; notes = [];
  const sent = new Set();
  for (const l of raw.logs) {
    if (!inSeason(l[0])) continue;
    const d = l[0] - START, c = l[1], t = l[2];
    sent.add(d + '|' + c + '|' + t);
    classes[c].rows++;
    if (teachers[t].cls.indexOf(c) < 0) teachers[t].cls.push(c);
    const nt = (k, x) => { x = String(x || '').trim(); if (x) notes.push({ d, c, t, k, x }); };
    if (l[4]) { nt('off', [OFFR[l[5]], l[11]].filter(Boolean).join(' · ')); offs.push({ d, c, t, r: l[5] }); continue; }
    nt('gen', l[9]); nt('qur', l[10]);
    if (l[3] && l[6] > -1) quran.push({ d, c, t, q: l[6] });
    for (const x of l[7]) lessons.push({ d, c, t, sj: x[0], st: x[1], to: x[2], tk: x[3], ti: x[4] || '' });
  }

  // التقارير المطلوبة: لكل معلم قسم، في كل يوم دراسة لقسمه (عدا العطل). اليوم الجاري لا يُعدّ ناقصاً بعد
  logs = [];
  for (const a of raw.assign) {
    if (!a.main) continue;
    const c = classes[a.c];
    if (!c.on) continue;
    for (let d = off0; d < NDAYS; d++) {
      const wd = wdOf(START + d);
      if (c.days.length ? c.days.indexOf(wd) < 0 : wd === 5) continue;
      if (isHol(d)) continue;
      const ok = sent.has(d + '|' + a.c + '|' + a.t) ? 1 : 0;
      if (d === NDAYS - 1 && !ok) continue;
      logs.push({ d, c: a.c, t: a.t, ok });
    }
  }

  // يوم الإرسال لكل تقرير (للتأخر) + تقارير معلمي المواد
  const delayOf = new Map();
  subLogs = [];
  for (const l of raw.logs) {
    if (!inSeason(l[0])) continue;
    const d = l[0] - START, dl = l[8] != null ? Math.max(0, l[8] - l[0]) : 0;
    delayOf.set(d + '|' + l[1] + '|' + l[2], dl);
    if (!l[3]) subLogs.push({ d, c: l[1], t: l[2], dl });
  }
  for (const x of logs) x.dl = x.ok ? (delayOf.get(x.d + '|' + x.c + '|' + x.t) || 0) : null;

  // التلاميذ المسجّلون في كل قسم
  classStu = new Map();
  raw.students.forEach((s, i) => { if (s.on === false || s.c == null || s.c < 0) return; (classStu.get(s.c) || classStu.set(s.c, []).get(s.c)).push(i); });

  // محرك الفلاتر
  cf = crossfilter(att);
  dDim = cf.dimension(r => r.d); cDim = cf.dimension(r => r.c); sDim = cf.dimension(r => r.s);
  all = cf.groupAll().reduce(add, rem, ini);
  byWeek = dDim.group(d => Math.floor(d / 7)).reduce(add, rem, ini);
  byCls = cDim.group().reduce(add, rem, ini);
  byStu = sDim.group().reduce(add, rem, ini);

  cf2 = crossfilter(lessons);
  dDim2 = cf2.dimension(r => r.d); cDim2 = cf2.dimension(r => r.c); tDim2 = cf2.dimension(r => r.t);
  sjDim = cf2.dimension(r => r.sj); stDim = cf2.dimension(r => r.st, true);
  all2 = cf2.groupAll().reduce(add2, rem2, ini2);
  byT2 = tDim2.group().reduce(add2, rem2, ini2); bySj = sjDim.group().reduceCount(); bySt = stDim.group().reduceCount();
}
let subLogs = [], classStu = new Map();
// حالة العذر: لم يُعالج / مقبول / مرفوض (لم يُحضر عذراً، أو أحضره ولم يُقبل)
function exSet(o, e) {
  o.why = e[0] || ''; o.br = e[1]; o.acc = e[2]; o.wr = e[3] || '';
  o.st = o.br === 0 ? 'rej' : o.br === 1 ? (o.acc === 1 ? 'ok' : o.acc === 0 ? 'rej' : 'todo') : 'todo';
  return o;
}

/* ───────── التواريخ والفترة ───────── */
const WD = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const iso = d => new Date((START + d) * DAY).toISOString().slice(0, 10);
const fromIso = s => /^\d{4}-\d{2}-\d{2}$/.test(s) ? Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY) - START : null;
const ymd = d => { const x = new Date((START + d) * DAY); return [x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()]; };
const dOf = (y, m, dd) => Math.round(Date.UTC(y, m, dd) / DAY) - START;
const dShort = d => { const x = new Date((START + d) * DAY); return WD[x.getUTCDay()] + ' ' + x.getUTCDate() + ' ' + MONTHS[x.getUTCMonth()]; };
const dTiny = d => { const [, m, dd] = ymd(d); return dd + ' ' + MONTHS[m]; };

// الأسبوع من السبت إلى الجمعة (ترتيب أيام صفحة البرنامج الأسبوعي)
function periodOf(unit, a) {
  if (unit === 'day') return [a, a];
  if (unit === 'week') { const s = a - ((wdOf(START + a) - 6 + 7) % 7); return [s, s + 6]; }
  const [y, m] = ymd(a); return [dOf(y, m, 1), dOf(y, m + 1, 1) - 1];
}
function periodLabel() {
  if (F.unit === 'day') return dShort(F.d0);
  if (F.unit === 'month') { const [y, m] = ymd(F.d0); return MONTHS[m] + ' ' + y; }
  return F.d0 === F.d1 ? dShort(F.d0) : dTiny(F.d0) + ' – ' + dTiny(F.d1);
}
function setPeriod(unit, anchor) { F.unit = unit; [F.d0, F.d1] = periodOf(unit, anchor); }
function shiftPeriod(dir) {
  if (F.unit === 'day') setPeriod('day', F.d0 + dir);
  else if (F.unit === 'week') setPeriod('week', F.d0 + 7 * dir);
  else if (F.unit === 'month') { const [y, m] = ymd(F.d0); setPeriod('month', dOf(y, m + dir, 1)); }
  else { const len = F.d1 - F.d0 + 1; F.d0 += dir * len; F.d1 += dir * len; }
}
const canShift = dir => dir > 0 ? F.d1 < NDAYS - 1 : F.d0 > FIRST;

/* ───────── الحالة ───────── */
const F = { unit: 'month', d0: 0, d1: 0, cls: null, tch: null, lvl: null, typ: null, stu: null, subj: null, strat: null };
let metric = 'att', tab = 'att', loaded = false, ver = '', syncedAt = 0;
const more = { 't-stu': false, 't-rstu': false, 't-abs': false };
const PAGE = 25;
const TABS = { att: 'الحضور', abs: 'متابعة الغياب', rec: 'الاستظهار', rep: 'جودة التقارير', q: 'جودة التدريس', notes: 'الملاحظات', les: 'أكثر عن الدروس' };

function allowedByOthers() {
  const s = new Set();
  for (const c of classes) {
    if (F.lvl != null && c.lv !== F.lvl) continue;
    if (F.typ != null && c.type !== F.typ) continue;
    if (F.tch != null && teachers[F.tch].cls.indexOf(c.id) < 0) continue;
    s.add(c.id);
  }
  return s;
}
function applyFilters() {
  const ok = allowedByOthers(), full = F.cls == null && ok.size === classes.length;
  const byC = c => ok.has(c) && (F.cls == null || c === F.cls);
  dDim.filterRange([F.d0, F.d1 + 1]);
  full ? cDim.filterAll() : cDim.filterFunction(byC);
  F.stu == null ? sDim.filterAll() : sDim.filterExact(F.stu);
  dDim2.filterRange([F.d0, F.d1 + 1]);
  full ? cDim2.filterAll() : cDim2.filterFunction(byC);
  F.tch == null ? tDim2.filterAll() : tDim2.filterExact(F.tch);
  F.subj == null ? sjDim.filterAll() : sjDim.filterExact(F.subj);
  F.strat == null ? stDim.filterAll() : stDim.filterExact(F.strat);
  return ok;
}
const selOf = (ok, withTeacher) => o => o.d >= F.d0 && o.d <= F.d1 && ok.has(o.c) && (F.cls == null || o.c === F.cls)
  && (!withTeacher || F.tch == null || o.t === F.tch) && (F.stu == null || o.c === students[F.stu].c);

/* ───────── الجداول: بناء + فرز بالضغط على رأس العمود ───────── */
// col: { h: العنوان, v: قيمة الفرز (null = غير قابل للفرز), c: محتوى الخلية, cls }
const SORT = {};
const cmp = (a, b) => {
  if (a == null && b == null) return 0; if (a == null) return 1; if (b == null) return -1;
  return typeof a === 'string' ? a.localeCompare(b, 'ar') : a - b;
};
function table(id, cols, data, o = {}) {
  const st = SORT[id];
  let rows = data;
  if (st && cols[st.i] && cols[st.i].v) { const f = cols[st.i].v; rows = data.slice().sort((a, b) => { const x = f(a), y = f(b); return (x == null) - (y == null) || cmp(x, y) * st.dir; }); }
  const lim = o.limit && !more[id] ? rows.slice(0, o.limit) : rows;
  $(id).innerHTML = `<thead><tr>${cols.map((c, i) => `<th${c.v ? ` class="sortable" data-sort="${i}" title="اضغط للترتيب"` : ''}>${c.h}${st && st.i === i ? `<span class="arr">${st.dir < 0 ? '▼' : '▲'}</span>` : ''}</th>`).join('')}</tr></thead><tbody>`
    + (lim.length ? lim.map((r, i) => `<tr ${o.attrs ? o.attrs(r) : ''}>${cols.map(c => `<td${c.cls ? ` class="${typeof c.cls === 'function' ? c.cls(r) : c.cls}"` : ''}>${c.c(r, i)}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${cols.length}" class="empty">${o.empty || 'لا توجد بيانات في هذا الاختيار.'}</td></tr>`) + '</tbody>'
    + (o.foot && rows.length > 1 ? `<tfoot><tr>${o.foot.map(f => `<td>${f}</td>`).join('')}</tr></tfoot>` : '');
  if (o.limit) { const b = $(o.more); b.hidden = rows.length <= o.limit; b.textContent = more[id] ? 'عرض أول ' + o.limit + ' فقط' : 'عرض الكل (' + fmt(rows.length) + ')'; }
}
const of = (a, b) => `${fmt(a)}<small> / ${fmt(b)}</small>`;
const rate = (a, b) => b ? a / b : null;
const pctTxt = v => v == null ? '—' : (v * 100).toFixed(1) + '%';
const sel = (k, v) => `data-k="${k}" data-v="${v}" aria-selected="${F[k] === v}" tabindex="0"`;
const rank = { h: '#', v: null, c: (r, i) => i + 1, cls: 'rk' };
const clsName = c => classes[c] ? esc(classes[c].name) : '';

function kpiHTML(kp) {
  return kp.map(k => `<article class="kpi"><div class="k-h"><span class="k-l">${k.l}</span></div>
      <div class="k-v">${k.v}${k.of != null ? `<small class="of"> من ${k.of}</small>` : ''}</div>
      <div class="k-s${k.bad ? ' bad' : ''}">${k.s}</div></article>`).join('');
}

/* ───────── تجميع الحضور والاستظهار (مرة واحدة على الأسطر المختارة) ───────── */
// نوعية الحفظ: gr[i] = عدد مرات كل تقدير · ng = استظهر بلا تقدير (بيانات قديمة)
const grAdd = (o, v) => { if (!v.r) return; if (v.g > -1 && v.g < GR.length) o.gr[v.g]++; else o.ng++; };
function aggAtt() {
  let n = 0, ab = 0, l = 0, r = 0;
  const C = new Map(), Sx = new Map(), TG = EMPTY_G();
  for (const v of cf.allFiltered()) {
    n++; if (v.a === 2) ab++; else if (v.a === 1) l++; r += v.r; grAdd(TG, v);
    let c = C.get(v.c); if (!c) C.set(v.c, c = EMPTY_C());
    c.n++; if (v.a === 2) c.ab++; else if (v.a === 1) c.l++; c.r += v.r; c.days.add(v.d); c.stu.add(v.s); grAdd(c, v);
    let s = Sx.get(v.s); if (!s) Sx.set(v.s, s = EMPTY_S());
    s.n++; grAdd(s, v);
    if (v.a === 2) { s.ab++; if (v.d > s.lastAb) s.lastAb = v.d; }
    else { if (v.a === 1) s.l++; if (v.r) s.r++; else if (v.d > s.lastNr) s.lastNr = v.d; }
  }
  return { n, ab, l, r, C, Sx, TG };
}
const EMPTY_G = () => ({ gr: GR.map(() => 0), ng: 0 });
const EMPTY_C = () => ({ n: 0, ab: 0, l: 0, r: 0, days: new Set(), stu: new Set(), ...EMPTY_G() });
const EMPTY_S = () => ({ n: 0, ab: 0, l: 0, r: 0, lastAb: -1, lastNr: -1, ...EMPTY_G() });
// أعمدة نوعية الحفظ (عمود "بدون تقدير" يظهر فقط إن وُجدت أسطر قديمة بلا تقدير)
const GR_TONE = ['ok-t', 'p-t', 'warn-t'];
function gradeCols(get, showNg) {
  return GR.map((nm, i) => ({ h: esc(nm), v: x => get(x).gr[i], c: x => fmt(get(x).gr[i]), cls: 'n ' + (GR_TONE[i] || '') }))
    .concat(showNg ? [{ h: 'بدون تقدير', v: x => get(x).ng, c: x => fmt(get(x).ng), cls: 'n muted-t' }] : []);
}
const gradeFoot = (G, showNg) => G.gr.map(fmt).concat(showNg ? [fmt(G.ng)] : []);
// تلاميذ القسم المختار: المسجّلون + من له أسطر فيه
function classStudents(c, Sx) {
  const ids = new Set(classStu.get(c) || []);
  for (const id of Sx.keys()) if (students[id].c === c) ids.add(id);
  if (F.stu != null) return ids.has(F.stu) ? [F.stu] : [];
  return [...ids].map(id => ({ st: students[id], ...(Sx.get(id) || EMPTY_S()) }));
}
const regCount = c => (classStu.get(c) || []).length;

/* ───────── الحصص المقررة: أيام الدراسة في الفترة (حسب البرنامج الأسبوعي، دون العطل، حتى اليوم) ───────── */
const isHolD = d => HOLI.some(h => d >= h[0] && d <= h[1]);
const studies = (c, wd) => c.days.length ? c.days.indexOf(wd) > -1 : wd !== 5;
function plannedDays(list) {
  let n = 0;
  for (let d = Math.max(F.d0, FIRST), end = Math.min(F.d1, NDAYS - 1); d <= end; d++) {
    if (isHolD(d)) continue;
    const wd = wdOf(START + d);
    if (list.some(c => studies(c, wd))) n++;
  }
  return n;
}
// الأقسام المختارة (للبطاقة) · وقسم واحد (لشرط المتابعة)
const selClasses = ok => classes.filter(c => c.on && ok.has(c.id) && (F.cls == null || c.id === F.cls));
function plannedCard(ok) {
  const n = plannedDays(selClasses(ok));
  return { l: 'الحصص المقررة', v: fmt(n), s: 'أيام دراسة حتى اليوم (دون العطل)' };
}
function plannedByClass() {
  const m = new Map();
  return c => { if (!m.has(c)) m.set(c, classes[c] ? plannedDays([classes[c]]) : 0); return m.get(c); };
}

/* ───────── ① الحضور ───────── */
function renderAtt(ok) {
  const { n, ab, l, r, C, Sx } = aggAtt();
  const rows = logs.filter(selOf(ok, true)), sent = rows.reduce((a, x) => a + x.ok, 0);
  const follow = [...Sx].filter(([, s]) => s.ab > 0).map(([id, s]) => ({ st: students[id], ...s }))
    .sort((a, z) => z.ab - a.ab || rate(a.r, a.n - a.ab) - rate(z.r, z.n - z.ab) || z.n - a.n);
  // البطاقة: من غاب أكثر من ثلث الحصص المقررة لقسمه (الجدول يبقى: كل من غاب يوماً أو أكثر)
  const pc = plannedByClass();
  const heavy = [...Sx].filter(([id, s]) => { const p = pc(students[id].c); return p > 0 && s.ab > p / 3; }).length;
  $('kpis').innerHTML = kpiHTML([
    plannedCard(ok),
    { l: 'نسبة الحضور', v: pctTxt(rate(n - ab, n)), s: `حاضر ${fmt(n - ab)} من ${fmt(n)} · غياب ${fmt(ab)} · تأخر ${fmt(l)}` },
    { l: 'التقارير المُرسلة', v: fmt(sent), of: fmt(rows.length), s: rows.length ? `لم تُرسل: ${fmt(rows.length - sent)}` : 'لا توجد أيام دراسة في الاختيار', bad: rows.length > sent },
    { l: 'تلاميذ للمتابعة', v: fmt(heavy), of: fmt(Sx.size) + ' تلميذ', s: 'غابوا أكثر من ثلث الحصص المقررة', bad: heavy > 0 }
  ]);

  const cls = classes.filter(c => ok.has(c.id) && (F.cls == null || c.id === F.cls) && (C.has(c.id) || regCount(c.id)))
    .map(c => ({ c, g: C.get(c.id) || EMPTY_C(), reg: regCount(c.id) }));
  const T = cls.reduce((a, x) => ({ reg: a.reg + x.reg, dy: a.dy + x.g.days.size, n: a.n + x.g.n, ab: a.ab + x.g.ab, l: a.l + x.g.l }), { reg: 0, dy: 0, n: 0, ab: 0, l: 0 });
  table('t-cls', [
    { h: 'القسم', v: x => x.c.name, c: x => `${esc(x.c.name)}<small>${esc(LV[x.c.lv])} · ${x.c.type}</small>`, cls: 'nm' },
    { h: 'عدد التلاميذ', v: x => x.reg, c: x => fmt(x.reg), cls: 'n' },
    { h: 'أيام مسجّلة', v: x => x.g.days.size, c: x => fmt(x.g.days.size), cls: 'n' },
    { h: 'حاضر', v: x => x.g.n - x.g.ab, c: x => fmt(x.g.n - x.g.ab), cls: 'n' },
    { h: 'غائب', v: x => x.g.ab, c: x => fmt(x.g.ab), cls: x => 'n' + (x.g.ab ? ' bad' : '') },
    { h: 'متأخر', v: x => x.g.l, c: x => fmt(x.g.l), cls: 'n' },
    { h: 'نسبة الغياب', v: x => rate(x.g.ab, x.g.n), c: x => pctTxt(rate(x.g.ab, x.g.n)), cls: 'n' }
  ], cls, { attrs: x => sel('cls', x.c.id), foot: ['المجموع', fmt(T.reg), fmt(T.dy), fmt(T.n - T.ab), fmt(T.ab), fmt(T.l), pctTxt(rate(T.ab, T.n))] });

  // عند اختيار قسم: كل تلاميذه
  $('c-att-stu').hidden = F.cls == null;
  if (F.cls != null) {
    $('h-att-stu').textContent = 'تلاميذ ' + classes[F.cls].name;
    const list = classStudents(F.cls, Sx).map(x => typeof x === 'number' ? { st: students[x], ...(Sx.get(x) || EMPTY_S()) } : x)
      .sort((a, z) => z.ab - a.ab || a.st.name.localeCompare(z.st.name, 'ar'));
    table('t-att-stu', [rank,
      { h: 'التلميذ', v: x => x.st.name, c: x => esc(x.st.name), cls: 'nm' },
      { h: 'أيام مسجّلة', v: x => x.n, c: x => fmt(x.n), cls: 'n' },
      { h: 'حاضر', v: x => x.n - x.ab, c: x => fmt(x.n - x.ab), cls: 'n' },
      { h: 'غائب', v: x => x.ab, c: x => fmt(x.ab), cls: x => 'n' + (x.ab ? ' bad' : '') },
      { h: 'متأخر', v: x => x.l, c: x => fmt(x.l), cls: 'n' },
      { h: 'نسبة الغياب', v: x => rate(x.ab, x.n), c: x => pctTxt(rate(x.ab, x.n)), cls: 'n' },
      { h: 'آخر غياب', v: x => x.lastAb > -1 ? x.lastAb : null, c: x => x.lastAb > -1 ? dShort(x.lastAb) : '—', cls: 'n' }
    ], list, { attrs: x => sel('stu', x.st.id), empty: 'لا يوجد تلاميذ مسجّلون في هذا القسم.' });
  }

  table('t-stu', [rank,
    { h: 'التلميذ', v: x => x.st.name, c: x => esc(x.st.name), cls: 'nm' },
    { h: 'القسم', v: x => classes[x.st.c] ? classes[x.st.c].name : '', c: x => clsName(x.st.c), cls: 'nm' },
    { h: 'غاب', v: x => x.ab, c: x => `${fmt(x.ab)}<small> من ${fmt(x.n)} يوماً</small>`, cls: x => 'n ' + (x.ab / x.n >= .2 ? 'bad' : x.ab / x.n >= .1 ? 'warn' : '') },
    { h: 'تأخر', v: x => x.l, c: x => fmt(x.l), cls: 'n' },
    { h: 'استظهر', v: x => x.r, c: x => of(x.r, x.n - x.ab), cls: 'n' },
    { h: 'آخر غياب', v: x => x.lastAb, c: x => dShort(x.lastAb), cls: 'n' }
  ], follow, { attrs: x => sel('stu', x.st.id), limit: PAGE, more: 'stu-more', empty: Sx.size ? 'لا يوجد تلميذ غائب في هذا الاختيار ✓' : 'لا توجد أسطر حضور في هذا الاختيار.' });
  return [n, att.length, 'سطر'];
}

/* ───────── ② الاستظهار ───────── */
function renderRec(ok) {
  const { n, ab, r, C, Sx, TG } = aggAtt(), pr = n - ab, showNg = TG.ng > 0;
  const follow = [...Sx].map(([id, s]) => ({ st: students[id], ...s, nr: s.n - s.ab - s.r })).filter(x => x.nr > 0)
    .sort((a, z) => z.nr - a.nr || rate(a.r, a.n - a.ab) - rate(z.r, z.n - z.ab));
  // البطاقة: من لم يستظهر نصف ما حضره أو أكثر (الجدول يبقى: كل من لم يستظهر مرة أو أكثر)
  const half = follow.filter(x => x.n - x.ab > 0 && x.nr >= (x.n - x.ab) / 2).length;
  $('kpis-rec').innerHTML = kpiHTML([
    plannedCard(ok),
    { l: 'نسبة الاستظهار', v: pctTxt(rate(r, pr)), s: `${fmt(r)} من ${fmt(pr)} حاضر · ` + (GR.map((g, i) => `${esc(g)} ${fmt(TG.gr[i])}`).concat(showNg ? [`بدون تقدير ${fmt(TG.ng)}`] : []).join(' · ')) },
    { l: 'نسبة عدم الاستظهار', v: pctTxt(rate(pr - r, pr)), s: `${fmt(pr - r)} من ${fmt(pr)} حاضر لم يستظهروا`, bad: pr > r },
    { l: 'تلاميذ للمتابعة', v: fmt(half), of: fmt(Sx.size) + ' تلميذ', s: 'لم يستظهروا نصف ما حضروه أو أكثر', bad: half > 0 }
  ]);
  const cls = classes.filter(c => ok.has(c.id) && (F.cls == null || c.id === F.cls) && (C.has(c.id) || regCount(c.id)))
    .map(c => { const g = C.get(c.id) || EMPTY_C(); return { c, g, reg: regCount(c.id), pr: g.n - g.ab }; });
  const T = cls.reduce((a, x) => ({ reg: a.reg + x.reg, pr: a.pr + x.pr, r: a.r + x.g.r }), { reg: 0, pr: 0, r: 0 });
  table('t-rcls', [
    { h: 'القسم', v: x => x.c.name, c: x => `${esc(x.c.name)}<small>${esc(LV[x.c.lv])} · ${x.c.type}</small>`, cls: 'nm' },
    { h: 'عدد التلاميذ', v: x => x.reg, c: x => fmt(x.reg), cls: 'n' },
    { h: 'حاضر', v: x => x.pr, c: x => fmt(x.pr), cls: 'n' },
    { h: 'استظهر', v: x => x.g.r, c: x => fmt(x.g.r), cls: 'n' },
    ...gradeCols(x => x.g, showNg),
    { h: 'لم يستظهر', v: x => x.pr - x.g.r, c: x => fmt(x.pr - x.g.r), cls: x => 'n' + (x.pr > x.g.r ? ' bad' : '') },
    { h: 'نسبة الاستظهار', v: x => rate(x.g.r, x.pr), c: x => pctTxt(rate(x.g.r, x.pr)), cls: 'n' }
  ], cls, { attrs: x => sel('cls', x.c.id), foot: ['المجموع', fmt(T.reg), fmt(T.pr), fmt(T.r), ...gradeFoot(TG, showNg), fmt(T.pr - T.r), pctTxt(rate(T.r, T.pr))] });

  $('c-rec-stu').hidden = F.cls == null;
  if (F.cls != null) {
    $('h-rec-stu').textContent = 'تلاميذ ' + classes[F.cls].name;
    const list = classStudents(F.cls, Sx).map(x => typeof x === 'number' ? { st: students[x], ...(Sx.get(x) || EMPTY_S()) } : x)
      .map(x => ({ ...x, pr: x.n - x.ab, nr: x.n - x.ab - x.r })).sort((a, z) => z.nr - a.nr || a.st.name.localeCompare(z.st.name, 'ar'));
    table('t-rec-stu', [rank,
      { h: 'التلميذ', v: x => x.st.name, c: x => esc(x.st.name), cls: 'nm' },
      { h: 'حاضر', v: x => x.pr, c: x => fmt(x.pr), cls: 'n' },
      { h: 'استظهر', v: x => x.r, c: x => fmt(x.r), cls: 'n' },
      ...gradeCols(x => x, showNg),
      { h: 'لم يستظهر', v: x => x.nr, c: x => fmt(x.nr), cls: x => 'n' + (x.nr ? ' bad' : '') },
      { h: 'نسبة الاستظهار', v: x => rate(x.r, x.pr), c: x => pctTxt(rate(x.r, x.pr)), cls: 'n' }
    ], list, { attrs: x => sel('stu', x.st.id), empty: 'لا يوجد تلاميذ مسجّلون في هذا القسم.' });
  }

  table('t-rstu', [rank,
    { h: 'التلميذ', v: x => x.st.name, c: x => esc(x.st.name), cls: 'nm' },
    { h: 'القسم', v: x => classes[x.st.c] ? classes[x.st.c].name : '', c: x => clsName(x.st.c), cls: 'nm' },
    { h: 'لم يستظهر', v: x => x.nr, c: x => `${fmt(x.nr)}<small> من ${fmt(x.n - x.ab)} حضوراً</small>`, cls: x => 'n ' + (x.nr / Math.max(1, x.n - x.ab) >= .5 ? 'bad' : 'warn') },
    { h: 'استظهر', v: x => x.r, c: x => fmt(x.r), cls: 'n' },
    { h: 'آخر مرة لم يستظهر', v: x => x.lastNr, c: x => x.lastNr > -1 ? dShort(x.lastNr) : '—', cls: 'n' }
  ], follow, { attrs: x => sel('stu', x.st.id), limit: PAGE, more: 'rstu-more', empty: Sx.size ? 'كل الحاضرين استظهروا في هذا الاختيار ✓' : 'لا توجد أسطر حضور في هذا الاختيار.' });
  return [n, att.length, 'سطر'];
}

/* ───────── ③ جودة التقارير ───────── */
// في وقته: يوم الحصة أو الموالي ← 100 · بعد يومين ← 70 · ثلاثة فأكثر ← 40 · لم يُرسل ← 0
const kindOf = dl => dl == null ? 'miss' : dl <= 1 ? 'ok' : 'late';
const pts = dl => dl == null ? 0 : dl <= 1 ? 100 : dl === 2 ? 70 : 40;
function renderRep(ok) {
  const main = logs.filter(selOf(ok, true)), sub = subLogs.filter(selOf(ok, true));
  const per = new Map();
  const get = (t, c) => { const k = t + '|' + c; let q = per.get(k); if (!q) per.set(k, q = { t: teachers[t], c, e: 0, s: 0, ok: 0, late: 0, dsum: 0, psum: 0, pn: 0, items: [], main: false }); return q; };
  for (const x of main) {
    const q = get(x.t, x.c); q.main = true; q.e++; const k = kindOf(x.dl);
    if (x.ok) { q.s++; q.dsum += x.dl; } if (k === 'ok') q.ok++; if (k === 'late') q.late++;
    q.psum += pts(x.dl); q.pn++; q.items.push({ d: x.d, k, dl: x.dl });
  }
  for (const x of sub) {
    const q = get(x.t, x.c), k = kindOf(x.dl);
    q.s++; q.dsum += x.dl; if (k === 'ok') q.ok++; else q.late++; q.psum += pts(x.dl); q.pn++; q.items.push({ d: x.d, k, dl: x.dl });
  }
  // جدول المعلمين: تجميع كل أقسام المعلم
  const byT = new Map();
  for (const q of per.values()) {
    let a = byT.get(q.t.id); if (!a) byT.set(q.t.id, a = { t: q.t, e: 0, s: 0, miss: 0, ok: 0, late: 0, dsum: 0, psum: 0, pn: 0, main: false, cls: new Set() });
    a.miss += q.items.filter(i => i.k === 'miss').length; a.e += q.e; a.s += q.s; a.ok += q.ok; a.late += q.late; a.dsum += q.dsum; a.psum += q.psum; a.pn += q.pn; a.main = a.main || q.main; a.cls.add(q.c);
  }
  const T = [...byT.values()].map(a => ({ ...a, miss: a.main ? a.miss : null, score: a.pn ? a.psum / a.pn : null, avg: a.s ? a.dsum / a.s : null }));
  T.sort((a, z) => (a.score ?? 101) - (z.score ?? 101));
  const missAll = main.filter(x => !x.ok).length, okAll = [...per.values()].reduce((s, q) => s + q.ok, 0), lateAll = [...per.values()].reduce((s, q) => s + q.late, 0);
  const sentMain = main.length - missAll;
  $('kpis-rep').innerHTML = kpiHTML([
    plannedCard(ok),
    { l: 'التقارير المُرسلة', v: fmt(sentMain), of: fmt(main.length) + ' مطلوب', s: sub.length ? `+ ${fmt(sub.length)} من معلمي المواد` : 'من معلمي الأقسام' },
    { l: 'في وقتها', v: fmt(okAll), s: 'في يوم الحصة أو اليوم الموالي' },
    { l: 'متأخرة', v: fmt(lateAll), s: 'بعد يومين فأكثر', bad: lateAll > 0 },
    { l: 'لم تُرسل', v: fmt(missAll), s: 'أيام دراسة بلا تقرير', bad: missAll > 0 }
  ]);
  const tt = T.reduce((a, x) => ({ e: a.e + x.e, s: a.s + x.s, miss: a.miss + (x.miss || 0), ok: a.ok + x.ok, late: a.late + x.late, dsum: a.dsum + x.dsum, psum: a.psum + x.psum, pn: a.pn + x.pn }), { e: 0, s: 0, miss: 0, ok: 0, late: 0, dsum: 0, psum: 0, pn: 0 });
  const tone = v => v == null ? '' : v >= 90 ? '' : v >= 70 ? ' warn' : ' bad';
  table('t-rep', [
    { h: 'المعلم', v: x => x.t.name, c: x => `${esc(x.t.name)}<small>${x.t.role} · ${[...x.cls].map(clsName).join('، ')}</small>`, cls: 'nm' },
    { h: 'المطلوبة', v: x => x.main ? x.e : null, c: x => x.main ? fmt(x.e) : '—', cls: 'n' },
    { h: 'مُرسلة', v: x => x.s, c: x => fmt(x.s), cls: 'n' },
    { h: 'غير مُرسلة', v: x => x.miss, c: x => x.miss == null ? '—' : fmt(x.miss), cls: x => 'n' + (x.miss ? ' bad' : '') },
    { h: 'في وقتها', v: x => x.ok, c: x => fmt(x.ok), cls: 'n' },
    { h: 'متأخرة', v: x => x.late, c: x => fmt(x.late), cls: x => 'n' + (x.late ? ' warn' : '') },
    { h: 'متوسط التأخر', v: x => x.avg, c: x => x.avg == null ? '—' : x.avg.toFixed(1) + '<small> يوم</small>', cls: 'n' },
    { h: 'درجة الجودة', v: x => x.score, c: x => x.score == null ? '—' : `<b>${x.score.toFixed(0)}</b><small> / 100</small>`, cls: x => 'n' + tone(x.score) }
  ], T, { attrs: x => sel('tch', x.t.id), empty: 'لا توجد تقارير مطلوبة أو مُرسلة في هذا الاختيار.',
    foot: ['المجموع', fmt(tt.e), fmt(tt.s), fmt(tt.miss), fmt(tt.ok), fmt(tt.late), tt.s ? (tt.dsum / tt.s).toFixed(1) + ' يوم' : '—', tt.pn ? (tt.psum / tt.pn).toFixed(0) + ' / 100' : '—'] });

  // جدول التواريخ الملونة لكل (معلم، قسم)
  const D = [...per.values()].map(q => ({ ...q, miss: q.items.filter(i => i.k === 'miss').length }));
  const chip = i => `<span class="dchip ${i.k === 'ok' ? 'ok' : i.k === 'late' ? 'late' : ''}" title="${i.k === 'miss' ? 'لم يُرسل' : i.dl === 0 ? 'أُرسل في يومه' : 'أُرسل بعد ' + i.dl + ' يوم'}">${dShort(i.d)}${i.k === 'late' ? ' · +' + i.dl : ''}</span>`;
  table('t-repd', [
    { h: 'المعلم', v: x => x.t.name, c: x => `${esc(x.t.name)}<small>${x.t.role}</small>`, cls: 'nm' },
    { h: 'القسم', v: x => classes[x.c] ? classes[x.c].name : '', c: x => clsName(x.c), cls: 'nm' },
    { h: 'لم يُرسل', v: x => x.miss, c: x => fmt(x.miss), cls: x => 'n' + (x.miss ? ' bad' : '') },
    { h: 'متأخر', v: x => x.late, c: x => fmt(x.late), cls: x => 'n' + (x.late ? ' warn' : '') },
    { h: 'التواريخ', v: null, c: x => `<div class="chips2">${x.items.sort((a, b) => a.d - b.d).map(chip).join('')}</div>` }
  ], D.sort((a, z) => z.miss - a.miss || z.late - a.late), { attrs: x => sel('tch', x.t.id), empty: 'لا توجد تقارير في هذا الاختيار.' });
  return [main.length + sub.length, logs.length + subLogs.length, 'تقرير'];
}

/* ───────── ④ جودة التدريس ───────── */
function renderQual(ok) {
  let n = 0, to = 0, ia = 0;
  const TOc = new Map(), TKc = new Map();
  for (const v of cf2.allFiltered()) {
    n++; if (v.to.length) to++; if (isIA(v)) ia++;
    for (const x of v.to) TOc.set(x, (TOc.get(x) || 0) + 1);
    for (const x of v.tk) TKc.set(x, (TKc.get(x) || 0) + 1);
  }
  const offRows = offs.filter(selOf(ok, true)), qRows = quran.filter(selOf(ok, true));
  const tradNames = [...TRAD].map(i => ST[i]).join('، ');
  $('kpis2').innerHTML = kpiHTML([
    plannedCard(ok),
    { l: 'الدروس المسجلة', v: fmt(n), s: 'في الفترة والاختيار الحاليين' },
    { l: 'دروس بوسيلة تعليمية', v: fmt(to), of: fmt(n), s: `بلا وسيلة: ${fmt(n - to)}` },
    { l: 'دروس تفاعلية', v: fmt(ia), of: fmt(n), s: tradNames ? 'فيها استراتيجية غير ' + esc(tradNames) : 'فيها استراتيجية واحدة على الأقل' },
    { l: 'أيام لم تُقدَّم فيها حصة', v: fmt(offRows.length), s: offRows.length ? 'التفاصيل في الجدول أسفله' : 'لا يوجد في هذا الاختيار', bad: offRows.length > 0 }
  ]);
  const offT = new Map();
  for (const o of offs.filter(selOf(ok, false))) offT.set(o.t, (offT.get(o.t) || 0) + 1);
  const T2 = new Map(byT2.all().filter(g => g.value.n > 0).map(g => [g.key, g.value]));
  const tr = [...new Set([...T2.keys(), ...offT.keys()])].map(id => ({ t: teachers[id], p: Object.assign({ n: 0, st: 0, to: 0, ia: 0 }, T2.get(id)), off: offT.get(id) || 0 })).sort((a, z) => z.p.n - a.p.n);
  const tt = tr.reduce((a, x) => ({ n: a.n + x.p.n, to: a.to + x.p.to, ia: a.ia + x.p.ia, st: a.st + x.p.st, off: a.off + x.off }), { n: 0, to: 0, ia: 0, st: 0, off: 0 });
  table('t-tch', [
    { h: 'المعلم', v: x => x.t.name, c: x => `${esc(x.t.name)}<small>${x.t.role}</small>`, cls: 'nm' },
    { h: 'الدروس', v: x => x.p.n, c: x => fmt(x.p.n), cls: 'n' },
    { h: 'بوسيلة', v: x => x.p.to, c: x => of(x.p.to, x.p.n), cls: 'n' },
    { h: 'تفاعلية', v: x => x.p.ia, c: x => of(x.p.ia, x.p.n), cls: 'n' },
    { h: 'استراتيجيات مستعملة', v: x => x.p.st, c: x => fmt(x.p.st), cls: 'n' },
    { h: 'أيام لم تُقدَّم', v: x => x.off, c: x => fmt(x.off), cls: x => 'n' + (x.off ? ' warn' : '') }
  ], tr, { attrs: x => sel('tch', x.t.id), empty: 'لا توجد دروس في هذا الاختيار.', foot: ['المجموع', fmt(tt.n), of(tt.to, tt.n), of(tt.ia, tt.n), fmt(tt.st), fmt(tt.off)] });

  const stc = new Map(bySt.all().map(g => [g.key, g.value]));
  table('t-st', [
    { h: 'الاستراتيجية', v: x => x.nm, c: x => esc(x.nm) + (TRAD.has(x.i) ? '<small>تقليدية</small>' : ''), cls: 'nm' },
    { h: 'الدروس', v: x => x.c, c: x => fmt(x.c), cls: x => 'n' + (x.c ? '' : ' zero') }
  ], ST.map((nm, i) => ({ i, nm, c: stc.get(i) || 0 })).sort((a, z) => z.c - a.c), { attrs: x => sel('strat', x.i), empty: 'لا توجد استراتيجيات في القوائم.' });

  const lvs = new Set([...ok].filter(c => F.cls == null || c === F.cls).map(c => classes[c].lv));
  const cnt = new Map(bySj.all().filter(g => g.value > 0).map(g => [g.key, g.value]));
  table('t-sj', [
    { h: 'المادة', v: x => SJ[x.k], c: x => esc(SJ[x.k]), cls: 'nm' },
    { h: 'الدروس', v: x => x.c, c: x => x.c ? fmt(x.c) : '0 · لم تُدرَّس', cls: x => 'n' + (x.c ? '' : ' zero') }
  ], [...new Set([...lvs].flatMap(CUR).concat([...cnt.keys()]))].map(k => ({ k, c: cnt.get(k) || 0 })).sort((a, z) => z.c - a.c),
  { attrs: x => sel('subj', x.k), empty: 'لا توجد مواد في هذا الاختيار.' });

  const cntTable = (id, names, map, head) => table(id, [
    { h: head, v: x => x.nm, c: x => esc(x.nm), cls: 'nm' },
    { h: 'الدروس', v: x => x.c, c: x => fmt(x.c), cls: x => 'n' + (x.c ? '' : ' zero') }
  ], names.map((nm, i) => ({ nm, c: map.get(i) || 0 })).sort((a, z) => z.c - a.c), { empty: 'القائمة فارغة في الشيت.' });
  cntTable('t-to', TO, TOc, 'الوسيلة');
  cntTable('t-tk', TKN, TKc, 'المهمة');

  table('t-qr', [
    { h: 'نوع الحصة', v: x => x.nm, c: x => esc(x.nm), cls: 'nm' },
    { h: 'الحصص', v: x => x.c, c: x => fmt(x.c), cls: x => 'n' + (x.c ? '' : ' zero') }
  ], QT.map((nm, i) => ({ nm, c: qRows.filter(q => q.q === i).length })), { empty: 'لا توجد أنواع حصص في القوائم.', foot: ['المجموع', fmt(qRows.length)] });

  table('t-off', [
    { h: 'السبب', v: x => x.nm, c: x => esc(x.nm), cls: 'nm' },
    { h: 'الأيام', v: x => x.list.length, c: x => fmt(x.list.length), cls: 'n warn' },
    { h: 'التواريخ', v: null, c: x => `<div class="chips2">${x.list.map(o => `<span class="dchip soft">${dTiny(o.d)} · ${clsName(o.c)}</span>`).join('')}</div>` }
  ], OFFR.map((nm, i) => ({ nm, list: offRows.filter(o => o.r === i).sort((a, b) => a.d - b.d) })).filter(x => x.list.length).sort((a, z) => z.list.length - a.list.length),
  { empty: 'لم يُسجَّل أي يوم بلا حصة في هذا الاختيار ✓' });
  return [n, lessons.length, 'درس'];
}
let TKN = [];

/* ───────── ⑤ الملاحظات ───────── */
const NK = { gen: { t: 'عامة', c: 'k-gen' }, qur: { t: 'قرآن', c: 'k-qur' }, off: { t: 'لم تُقدَّم', c: 'k-off' } };
let ntype = 'all', notesShown = 50;
function renderNotes(ok) {
  const inSel = notes.filter(selOf(ok, true));
  const cnt = { all: inSel.length, gen: 0, qur: 0, off: 0 };
  inSel.forEach(x => cnt[x.k]++);
  $('ntypes').innerHTML = [['all', 'الكل']].concat(Object.keys(NK).map(k => [k, NK[k].t]))
    .map(([k, t]) => `<button type="button" data-n="${k}" aria-pressed="${ntype === k}">${t} (${fmt(cnt[k])})</button>`).join('');
  const list = inSel.filter(x => ntype === 'all' || x.k === ntype).sort((a, z) => z.d - a.d || a.c - z.c);
  const shown = list.slice(0, notesShown);
  $('notes-list').innerHTML = shown.length ? shown.map(x => `<article class="note">
      <div class="note-h"><b>${dShort(x.d)}</b><span>${clsName(x.c)}</span><span>${esc(teachers[x.t] ? teachers[x.t].name : '')}</span><span class="ntag ${NK[x.k].c}">${NK[x.k].t}</span></div>
      <p>${esc(x.x)}</p></article>`).join('')
    : '<div class="empty">لا توجد ملاحظات في هذا الاختيار.</div>';
  const b = $('notes-more'); b.hidden = list.length <= notesShown; b.textContent = 'عرض المزيد (' + fmt(list.length - shown.length) + ')';
  return [list.length, notes.length, 'ملاحظة'];
}

/* ───────── ①ب متابعة الغياب ───────── */
const AST = { todo: { t: 'لم يُعالج', c: 'todo' }, ok: { t: 'مقبول', c: 'ok' }, rej: { t: 'مرفوض', c: 'rej' } };
let astat = 'all';
const absSel = ok => x => x.d >= F.d0 && x.d <= F.d1 && ok.has(x.c) && (F.cls == null || x.c === F.cls) && (F.stu == null || x.s === F.stu);
function absBadge(ok) {
  const n = canSee('abs') ? absList.filter(x => x.st === 'todo' && absSel(ok)(x)).length : 0;
  for (const box of ['tabs', 'dtabs']) { const i = $(box).querySelector('[data-t="abs"] .tbadge'); if (i) { i.textContent = fmt(n); i.hidden = !n; } }
}
function renderAbs(ok) {
  const inSel = absList.filter(absSel(ok));
  const cnt = { all: inSel.length, todo: 0, ok: 0, rej: 0 };
  inSel.forEach(x => cnt[x.st]++);
  $('astat').innerHTML = [['all', 'الكل']].concat(Object.keys(AST).map(k => [k, AST[k].t]))
    .map(([k, t]) => `<button type="button" data-a="${k}" aria-pressed="${astat === k}">${t} (${fmt(cnt[k])})</button>`).join('');
  // الترتيب الافتراضي: لم يُعالج أولاً ثم الأحدث
  const list = inSel.filter(x => astat === 'all' || x.st === astat)
    .sort((a, z) => (a.st !== 'todo') - (z.st !== 'todo') || z.d - a.d || a.c - z.c || students[a.s].name.localeCompare(students[z.s].name, 'ar'));
  const yn = v => v === 1 ? 'نعم' : v === 0 ? 'لا' : '—';
  table('t-abs', [
    { h: 'التاريخ', v: x => x.d, c: x => dShort(x.d), cls: 'n' },
    { h: 'التلميذ', v: x => students[x.s].name, c: x => esc(students[x.s].name), cls: 'nm' },
    { h: 'القسم', v: x => classes[x.c] ? classes[x.c].name : '', c: x => clsName(x.c), cls: 'nm' },
    { h: 'سبب الغياب', v: x => x.why || null, c: x => x.why ? esc(x.why) : '<span class="muted-t">—</span>', cls: 'reason' },
    { h: 'أحضر عذراً', v: x => x.br < 0 ? null : x.br, c: x => yn(x.br), cls: 'n' },
    { h: 'الحالة', v: x => ({ todo: 0, rej: 1, ok: 2 })[x.st], c: x => `<span class="st ${AST[x.st].c}">${AST[x.st].t}</span>${x.pend ? '<span class="pend" title="لم يصل إلى الشيت بعد">⏳</span>' : ''}`, cls: 'n' }
  ], list, { attrs: x => `data-abs="${x.i}" tabindex="0" title="اضغط لتسجيل العذر"`, limit: PAGE * 2, more: 'abs-more',
    empty: inSel.length ? 'لا توجد غيابات بهذه الحالة.' : 'لا يوجد غياب في هذا الاختيار ✓' });
  return [list.length, absList.length, 'غياب'];
}

// نافذة العذر
let exCur = null, exBr = -1, exAcc = -1;
function exPaint() {
  for (const b of $('ex-brought').children) b.setAttribute('aria-pressed', +b.dataset.v === exBr);
  for (const b of $('ex-accepted').children) b.setAttribute('aria-pressed', +b.dataset.v === exAcc);
  $('ex-acc-row').hidden = exBr !== 1;
}
function exOpen(i) {
  const x = absList.find(a => a.i === i); if (!x) return;
  exCur = x; exBr = x.br; exAcc = x.acc;
  $('ex-title').textContent = students[x.s].name;
  $('ex-sub').textContent = 'غائب يوم ' + dShort(x.d) + ' · ' + (classes[x.c] ? classes[x.c].name : '');
  $('ex-reason').value = x.why; $('ex-writer').value = x.wr; $('ex-msg').textContent = '';
  exPaint();
  $('exm').hidden = false;
  setTimeout(() => $('ex-reason').focus(), 30);
}
function exClose() { $('exm').hidden = true; exCur = null; }
// الحفظ في الخلفية: يتغير السطر فوراً، ويُحفظ الطلب في طابور داخل الجهاز (لا يضيع بإغلاق التطبيق أو انقطاع الإنترنت)
// ثم يُرسل للخادم واحداً بعد الآخر. نجاح ← تختفي ⏳ · انقطاع ← إعادة المحاولة · رفض الخادم ← يرجع السطر كما كان + رسالة
const absKey = x => iso(x.d) + '|' + classes[x.c].code + '|' + students[x.s].code;
const exArr = x => [x.why, x.br, x.br === 1 ? x.acc : -1, x.wr];
// أخطاء نهائية (لا فائدة من إعادة المحاولة) · كل ما عداها مؤقت: انقطاع، انشغال الشيت…
const FINAL = ['BAD_KEY', 'NOT_FOUND', 'NOT_ABSENT', 'FORBIDDEN', 'BAD_ACTION'];
let Q = LS.get('exq') || [], qBusy = false, qTimer = 0, qWait = 0, qSeq = Date.now();
const qSave = () => LS.set('exq', Q);
function exApply(x, e, pend) {
  exSet(x, e); x.pend = pend;
  RAW.att.x = RAW.att.x || {};
  if (e[0] || e[1] > -1 || e[2] > -1 || e[3]) RAW.att.x[x.i] = e; else delete RAW.att.x[x.i];
}
const persistRaw = () => idbGet('data').then(c => c && c.data && idbSet('data', Object.assign(c, { data: RAW })));
// بعد كل تنزيل للبيانات: ما زال في الطابور يُعاد تطبيقه فوق بيانات الخادم
function qReapply() {
  if (!Q.length || !absList.length) return;
  const byKey = new Map(absList.map(x => [absKey(x), x]));
  for (const q of Q) { const x = byKey.get(q.key); if (x) exApply(x, q.next, true); }
}
function qPaint() {
  const n = Q.length, el = $('qinfo');
  if (!el) return;
  el.hidden = !n;
  el.textContent = n ? (qWait ? `⏳ ${fmt(n)} عذر ينتظر الاتصال` : `⏳ جارٍ حفظ ${fmt(n)}…`) : '';
}
function toast(t, bad) {
  const el = $('toast'); el.textContent = t; el.classList.toggle('bad', !!bad); el.hidden = false;
  clearTimeout(toast.tm); toast.tm = setTimeout(() => { el.hidden = true; }, bad ? 7000 : 2500);
}
function exSave(e) {
  e.preventDefault();
  if (!exCur) return;
  const x = exCur, key = absKey(x);
  const next = [$('ex-reason').value.trim(), exBr, exBr === 1 ? exAcc : -1, $('ex-writer').value.trim()];
  const old = Q.findIndex(q => q.key === key);
  const item = { id: ++qSeq, key, code: LS.get('code'), name: students[x.s].name, day: dShort(x.d),
    prev: old > -1 ? Q[old].prev : exArr(x), next };
  if (old > -1) Q[old] = item; else Q.push(item);
  qSave();
  exApply(x, next, true); persistRaw();
  exClose(); render(); qPaint();
  qPump();
}
async function qPump() {
  if (qBusy || !Q.length) { qPaint(); return; }
  qBusy = true; clearTimeout(qTimer);
  try {
    while (Q.length) {
      const q = Q[0], n = q.next;
      qWait = 0; qPaint();
      let fail = null;
      try {
        await call({ action: 'excuse', code: q.code || LS.get('code'), key: q.key, reason: n[0],
          brought: n[1] === 1 ? true : n[1] === 0 ? false : null,
          accepted: n[1] === 1 ? (n[2] === 1 ? true : n[2] === 0 ? false : null) : null, writer: n[3] });
      } catch (er) { fail = er; }
      if (fail && FINAL.indexOf(fail.code) < 0 && fail.code !== 'BAD_CODE') {
        // لا اتصال أو خطأ مؤقت ← يبقى في الطابور ونعيد المحاولة لاحقاً (10ث ← 20ث … حتى دقيقتين)
        qWait = Math.min(120000, (qWait || 5000) * 2); qPaint();
        qTimer = setTimeout(qPump, qWait); return;
      }
      const k = Q.findIndex(z => z.key === q.key), cur = Q[k];
      if (!cur) continue;   // أُفرغ الطابور (خروج) أثناء الإرسال
      const x = absList.find(a => absKey(a) === q.key);
      if (fail && fail.code === 'BAD_CODE') { qWait = 1; qPaint(); toast('لم تُحفظ الأعذار: رمز الدخول لم يعد صالحاً', true); return; }
      if (fail) {
        // رفض نهائي من الخادم ← يرجع السطر كما كان قبل التعديل
        Q.splice(k, 1); qSave();
        if (x) { exApply(x, cur.prev, false); persistRaw(); }
        toast(`لم يُحفظ عذر ${q.name} (${q.day}): ${fail.message}`, true);
      } else if (cur.id === q.id) {
        Q.splice(k, 1); qSave();
        if (x) x.pend = false;
      } // وإلا: عُدّل مرة أخرى أثناء الإرسال ← يبقى ويُرسل بالقيم الجديدة
      if (loaded && tab === 'abs') render();
    }
  } finally { qBusy = false; qPaint(); }
  if (!Q.length && loaded && tab === 'abs') render();
}

/* ───────── ⑦ أكثر عن الدروس (المواد المتابَعة فقط) ───────── */
const LTGT = [['الفقه', '#1769CF'], ['العربية', '#E0791A'], ['الإيمانية', '#1E8E5E'], ['التاريخ', '#8E44AD']];
const LES = { cell: null, q: '', shown: 60, log: false, al: null, unit: LS.get('lesUnit') === 'month' ? 'month' : 'week', on: (() => { const v = LS.get('lesSubj'); return Array.isArray(v) && v.length ? v : [0, 1, 2, 3]; })() };
const VAGUE = new Set(['درس', 'دروس', 'مراجعه', 'مراجعات', 'تمارين', 'تمرين', 'تطبيقات', 'تطبيق', 'واجبات', 'واجب', 'تقويم', 'اختبار', 'حفظ', 'نشاط', 'انشطه', 'متابعه', 'لا يوجد', 'لا شيء', 'عام']);
const isVague = t => { const n = norm(t).replace(/[^؀-ۿa-z0-9 ]/g, '').trim(); return !n || n.length < 4 || VAGUE.has(n); };
const sjName = i => SJ[i] || 'غير محددة';
const bare = s => norm(s).split(' ').map(w => w.replace(/^ال/, '')).join(' ');
let TGTB = null;
const tgtOf = name => { if (!TGTB) TGTB = LTGT.map(t => bare(t[0])); const b = bare(name); return TGTB.findIndex(t => b.indexOf(t) > -1); };   // -1 = مادة غير متابَعة
const CURN = lv => CUR(lv).map(x => typeof x === 'number' ? sjName(x) : String(x));
const curHas = (c, ti) => CURN(c.lv).some(s => tgtOf(s) === ti);
function studyWeekList(list, d0, d1) {
  const w = [];
  for (let d = Math.max(d0, FIRST), e = Math.min(d1, NDAYS - 1); d <= e; d++) {
    if (isHolD(d)) continue;
    const wd = wdOf(START + d), w0 = periodOf('week', d)[0];
    if (list.some(c => studies(c, wd)) && w.indexOf(w0) < 0) w.push(w0);
  }
  return w;
}
// خانات الزمن للرسوم: أسابيع الدراسة أو الأشهر داخل الفترة
function lesBuckets(cl, d0, e) {
  if (LES.unit === 'week') return studyWeekList(cl, d0, e).map(w => ({ a: w, b: w + 6, lab: dTiny(w), tag: '' }));
  const out = [];
  for (let k = mKey(Math.max(d0, FIRST)), k1 = mKey(e); k <= k1; k++) {
    const a = Math.max(mStart(k), d0, FIRST), b = Math.min(mEnd(k), e);
    if (!studyWeekList(cl, a, b).length) continue;
    const tag = mEnd(k) > NDAYS - 1 ? 'جارٍ' : HOLI.some(h => h[0] <= mEnd(k) && h[1] >= mStart(k)) ? 'عطلة' : '';
    out.push({ a, b, lab: MONTHS[k % 12], tag });
  }
  return out;
}
function ring(p, col) { const a = Math.round(p * 360); return `<span class="lring" style="background:conic-gradient(${col} ${a}deg, var(--surface-2) 0)"><i></i></span>`; }
function renderLes(ok) {
  const on = LES.on.filter(i => i >= 0 && i < LTGT.length);
  const cl = selClasses(ok), e = Math.min(F.d1, NDAYS - 1);
  const L = cf2.allFiltered().map(x => Object.assign({ ti_: tgtOf(sjName(x.sj)) }, x)).filter(x => x.ti_ > -1 && on.indexOf(x.ti_) > -1);
  const weeks = lesBuckets(cl, F.d0, e);
  // ── الأزرار
  $('lsubj').innerHTML = LTGT.map(([n, col], i) => `<button type="button" data-ls="${i}" aria-pressed="${on.indexOf(i) > -1}" style="--c:${col}"><i></i>${n}</button>`).join('');
  // ── بطاقات المواد
  $('lcards').innerHTML = on.map(ti => {
    const [n, col] = LTGT[ti], X = L.filter(x => x.ti_ === ti);
    const need = cl.filter(c => curHas(c, ti)), done = need.filter(c => X.some(x => x.c === c.id));
    const per = weeks.map(w => X.filter(x => x.d >= w.a && x.d <= w.b).length), mx = Math.max(1, ...per);
    const bars = per.map((v, i) => `<button type="button" data-lb="${ti}|${weeks[i].a}|${weeks[i].b}" style="height:${Math.max(8, v / mx * 100)}%;${v ? '' : 'opacity:.25'}" title="${weeks[i].lab}: ${v} درس" aria-label="${n} · ${weeks[i].lab}: ${v} درس"${v ? '' : ' disabled'}></button>`).join('');
    return `<div class="lcard" style="--c:${col}">
      <div class="lc-top"><b>${n}</b>${need.length ? ring(done.length / need.length, col) : ''}</div>
      <div class="lc-num"><b>${fmt(X.length)}</b><span>درساً</span></div>
      <div class="lc-sub">${need.length ? `درسها <b>${done.length}</b> من ${need.length} قسماً` : 'ليست في منهاج الأقسام المختارة'}</div>
      <div class="lspark">${bars || '<small>—</small>'}</div>
    </div>`;
  }).join('') || '<p class="snote">اختر مادة واحدة على الأقل</p>';
  // ── الأقسام × المواد (دوائر)
  const cnt = new Map(); L.forEach(x => { const k = x.c + '|' + x.ti_; cnt.set(k, (cnt.get(k) || 0) + 1); });
  const mx = Math.max(1, ...cnt.values());
  $('t-lmx').innerHTML = `<thead><tr><th></th>${on.map(ti => `<th style="color:${LTGT[ti][1]}">${LTGT[ti][0]}</th>`).join('')}</tr></thead><tbody>` + (cl.map(c => `<tr><th>${esc(c.name)}</th>${on.map(ti => {
    const n = cnt.get(c.id + '|' + ti) || 0, k = c.id + '|' + ti;
    if (!n) return curHas(c, ti) ? `<td><button type="button" class="ldot zero" data-lc="${k}" aria-label="${esc(c.name)} · ${LTGT[ti][0]}: لم تُدرَّس"></button></td>` : '<td><span class="lna">—</span></td>';
    const sz = Math.round(30 + 22 * n / mx);
    return `<td><button type="button" class="ldot" data-lc="${k}" style="--c:${LTGT[ti][1]};width:${sz}px;height:${sz}px">${n}</button></td>`;
  }).join('')}</tr>`).join('') || `<tr><td class="snote">لا توجد أقسام</td></tr>`) + '</tbody>';
  // ── الأعمدة الأسبوعية
  const wk = weeks.map(w => on.map(ti => L.filter(x => x.ti_ === ti && x.d >= w.a && x.d <= w.b).length));
  $('lunit').innerHTML = `<button type="button" data-lu="week" aria-pressed="${LES.unit === 'week'}">أسبوع</button><button type="button" data-lu="month" aria-pressed="${LES.unit === 'month'}">شهر</button>`;
  $('lweeks-t').textContent = LES.unit === 'week' ? 'الدروس كل أسبوع' : 'الدروس كل شهر';
  const wmax = Math.max(1, ...wk.map(a => a.reduce((s, v) => s + v, 0)));
  $('lweeks').innerHTML = weeks.length ? `<div class="lwbars">${weeks.map((w, i) => { const tot = wk[i].reduce((s, v) => s + v, 0); return `<button type="button" class="lwb" data-lb="-1|${w.a}|${w.b}"${tot ? '' : ' disabled'} aria-label="${w.lab}: ${tot} درس"><b>${tot || ''}</b><div class="lwstack" style="height:${tot / wmax * 100}%">${wk[i].map((v, j) => v ? `<i style="flex:${v};background:${LTGT[on[j]][1]}"></i>` : '').join('')}</div><span>${w.lab}${w.tag ? `<em>${w.tag}</em>` : ''}</span></button>`; }).join('')}</div>
    <div class="lleg">${on.map(ti => `<span><i style="background:${LTGT[ti][1]}"></i>${LTGT[ti][0]}</span>`).join('')}</div>` : '<p class="snote">لا أسابيع دراسة في الفترة</p>';
  // ── التنبيهات
  const titled = L.filter(x => x.ti && !isVague(x.ti));
  const dup = new Map(); titled.forEach(x => { const k = x.c + '|' + x.ti_ + '|' + norm(x.ti); const o = dup.get(k) || { x, ds: [] }; o.ds.push(x.d); dup.set(k, o); });
  const dups = [...dup.values()].filter(o => o.ds.length > 1).sort((a, b) => b.ds.length - a.ds.length);
  const lastAll = new Map(); lessons.forEach(x => { if (x.d > e) return; const ti = tgtOf(sjName(x.sj)); if (ti < 0) return; const k = x.c + '|' + ti; if (!lastAll.has(k) || x.d > lastAll.get(k)) lastAll.set(k, x.d); });
  const stale = []; cl.forEach(c => on.forEach(ti => { if (!curHas(c, ti)) return; const l = lastAll.get(c.id + '|' + ti); if (l == null || e - l > 14) stale.push({ c, ti, n: l == null ? null : e - l }); }));
  stale.sort((a, b) => (b.n == null ? 1e9 : b.n) - (a.n == null ? 1e9 : a.n));
  const vag = L.filter(x => !x.ti || isVague(x.ti));
  const AL = [['dup', 'مكرر', dups.length, 'var(--warn)'], ['stale', 'متوقفة', stale.length, 'var(--bad)'], ['vag', 'بلا عنوان', vag.length, 'var(--muted)']];
  $('lbadges').innerHTML = AL.map(([k, t, n, col]) => `<button type="button" data-la="${k}" aria-pressed="${LES.al === k}" style="--c:${col}"${n ? '' : ' disabled'}><b>${fmt(n)}</b>${t}</button>`).join('');
  const item = (b, s, col) => `<div class="lai" style="--c:${col}"><b>${b}</b><span>${s}</span></div>`;
  let al = '';
  if (LES.al === 'dup') al = dups.map(o => item(`«${esc(o.x.ti)}» ×${o.ds.length}`, `${esc(classes[o.x.c].name)} · ${LTGT[o.x.ti_][0]} · ${o.ds.sort((a, b) => a - b).map(dTiny).join('، ')}`, LTGT[o.x.ti_][1])).join('');
  if (LES.al === 'stale') al = stale.map(o => item(`${LTGT[o.ti][0]} · ${esc(o.c.name)}`, o.n == null ? 'لم تُدرَّس منذ بداية الموسم' : `آخر درس قبل ${fmt(o.n)} يوماً`, LTGT[o.ti][1])).join('');
  if (LES.al === 'vag') { const m = new Map(); vag.forEach(x => m.set(x.t, (m.get(x.t) || 0) + 1)); al = [...m.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => item(esc(teachers[t].name), `${fmt(n)} درس بلا عنوان واضح`, 'var(--muted)')).join(''); }
  $('lalist').innerHTML = al; $('lalist').hidden = !al;
  // ── السجل (مطوي)
  const q = norm(LES.q), rows = L.filter(x => !q || norm(x.ti).indexOf(q) > -1).sort((a, b) => b.d - a.d || a.c - b.c);
  $('llog-tg').innerHTML = `<span>سجل الدروس بالعناوين</span><b>${fmt(L.length)}</b><i>${LES.log ? '▴' : '▾'}</i>`;
  $('llog-tg').setAttribute('aria-expanded', LES.log); $('llog-box').hidden = !LES.log;
  if (LES.log) {
    let html = '', wkey = null;
    rows.slice(0, LES.shown).forEach(x => {
      const w0 = periodOf('week', x.d)[0];
      if (w0 !== wkey) { wkey = w0; html += `<div class="lwk">أسبوع ${dTiny(w0)} – ${dTiny(w0 + 6)}</div>`; }
      html += `<div class="llr" style="--c:${LTGT[x.ti_][1]}"><span class="ld">${dShort(x.d)}</span><span class="lsj">${LTGT[x.ti_][0]}</span><span class="lt">${x.ti ? esc(x.ti) : '<span class="muted-t">بلا عنوان</span>'}</span><span class="lcl">${esc(classes[x.c].name)} · ${esc(teachers[x.t].name)}</span></div>`;
    });
    $('llog').innerHTML = html || `<p class="snote">${q ? 'لا يوجد درس بهذا العنوان' : 'لا توجد دروس'}</p>`;
    const mb = $('llog-more'); mb.hidden = rows.length <= LES.shown; mb.textContent = `عرض المزيد (${fmt(rows.length - LES.shown)})`;
  }
  LES.L = L;
  return [L.length, lessons.length, 'درس'];
}
// دروس خانة زمنية (عمود في بطاقة مادة، أو عمود مكدّس لكل المواد)
function lesBucket(ti, a, b) {
  const X = (LES.L || []).filter(x => x.d >= a && x.d <= b && (ti < 0 || x.ti_ === ti)).sort((p, q) => p.d - q.d || p.c - q.c);
  const col = ti < 0 ? 'var(--p)' : LTGT[ti][1], ttl = ti < 0 ? 'كل المواد' : LTGT[ti][0];
  const per = a === b ? dShort(a) : `${dTiny(a)} – ${dTiny(b)}`;
  let html = '', day = null;
  X.forEach(x => {
    if (x.d !== day) { day = x.d; html += `<div class="lwk">${dShort(x.d)}</div>`; }
    html += `<div class="llr${ti < 0 ? '' : ' one'}" style="--c:${LTGT[x.ti_][1]}">${ti < 0 ? `<span class="lsj">${LTGT[x.ti_][0]}</span>` : ''}<span class="lt">${x.ti ? esc(x.ti) : '<span class="muted-t">بلا عنوان</span>'}</span><span class="lcl">${esc(classes[x.c].name)} · ${esc(teachers[x.t].name)}</span></div>`;
  });
  $('lsm-card').innerHTML = `<div class="st-h"><div><b style="color:${col}">${ttl}</b><small>${per} · ${fmt(X.length)} درس</small></div><button class="xbtn" type="button" data-lx aria-label="إغلاق">×</button></div><div class="lbk">${html || '<p class="sr-hint">لا دروس</p>'}</div>`;
  $('lsm').hidden = false;
}
function lesSeq(k) {
  const [ci, ti] = k.split('|').map(Number), c = classes[ci], [n, col] = LTGT[ti];
  const seq = (LES.L || []).filter(x => x.c === ci && x.ti_ === ti).sort((a, b) => a.d - b.d);
  const cnt = new Map(); seq.forEach(x => { if (x.ti && !isVague(x.ti)) { const q = norm(x.ti); cnt.set(q, (cnt.get(q) || 0) + 1); } });
  let prev = null, html = '';
  seq.forEach((x, i) => {
    if (prev != null && x.d - prev > 14) html += `<div class="lgap">انقطاع ${fmt(x.d - prev)} يوماً</div>`;
    prev = x.d; const q = x.ti && !isVague(x.ti) ? norm(x.ti) : '';
    html += `<div class="lrow" style="--c:${col}"><span class="ln">${i + 1}</span><div class="lt">${x.ti ? esc(x.ti) : '<span class="muted-t">بلا عنوان</span>'}${q && cnt.get(q) > 1 ? ` <em class="lrep">مكرر</em>` : ''}<small>${dShort(x.d)} · ${x.st.map(s => esc(ST[s] || '')).filter(Boolean).join(' · ') || '—'}${x.to.length ? ' · ' + x.to.map(s => esc(TO[s] || '')).join('، ') : ''}</small></div></div>`;
  });
  $('lsm-card').innerHTML = `<div class="st-h" style="border-color:${col}"><div><b style="color:${col}">${n}</b><small>${esc(c.name)} · ${fmt(seq.length)} درس</small></div><button class="xbtn" type="button" data-lx aria-label="إغلاق">×</button></div>${html || '<p class="sr-hint">لم تُدرَّس هذه المادة في الفترة المختارة</p>'}`;
  $('lsm').hidden = false;
}

/* ───────── الرسم العام ───────── */
const RENDER = { att: renderAtt, abs: renderAbs, rec: renderRec, rep: renderRep, q: renderQual, notes: renderNotes, les: renderLes };
function render() {
  if (!loaded) return;
  const t0 = performance.now();
  const ok = applyFilters();
  absBadge(ok);
  if (!RENDER[tab]) { renderActive(); return; }
  const [a, z, u] = RENDER[tab](ok);
  renderActive();
  const ms = performance.now() - t0, sp = $('speed');
  sp.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>أُعيد الحساب في <b>${ms.toFixed(1)} مللي ثانية</b> على ${fmt(a)} من ${fmt(z)} ${u}`;
  sp.classList.remove('flash'); void sp.offsetWidth; sp.classList.add('flash');
}

/* ───────── الفلاتر ───────── */
const opt = (v, t) => `<option value="${v}">${esc(t)}</option>`;
function fillSelects() {
  const vis = classes.filter(c => c.on || c.rows);
  const tv = teachers.filter(t => t.on || t.cls.length);
  $('f-cls').innerHTML = opt('', 'كل الأقسام') + vis.map(c => opt(c.id, c.name)).join('');
  $('f-tch').innerHTML = opt('', 'كل المعلمين') + tv.map(t => opt(t.id, t.name)).join('');
  $('f-lvl').innerHTML = opt('', 'كل المستويات') + LV.map((l, i) => classes.some(c => c.lv === i) ? opt(i, l) : '').join('');
  $('f-typ').innerHTML = opt('', 'تلقين ومنافسة') + opt('تلقين', 'تلقين') + opt('منافسة', 'منافسة');
  for (const id of ['f-d0', 'f-d1']) { $(id).min = iso(FIRST); $(id).max = iso(NDAYS - 1); }
}
function syncSelects() {
  $('f-cls').value = F.cls ?? ''; $('f-tch').value = F.tch ?? ''; $('f-lvl').value = F.lvl ?? ''; $('f-typ').value = F.typ ?? '';
  $('f-d0').value = iso(Math.max(FIRST, F.d0)); $('f-d1').value = iso(Math.min(NDAYS - 1, F.d1));
  for (const b of $('units').children) b.setAttribute('aria-pressed', b.dataset.u === F.unit);
  $('p-label').textContent = $('m-label').textContent = periodLabel();
  $('p-prev').disabled = $('m-prev').disabled = !canShift(-1);
  $('p-next').disabled = $('m-next').disabled = !canShift(1);
}
function renderActive() {
  const ch = [];
  if (F.cls != null) ch.push(['cls', 'القسم', classes[F.cls].name]);
  if (F.tch != null) ch.push(['tch', 'المعلم', teachers[F.tch].name]);
  if (F.lvl != null) ch.push(['lvl', 'المستوى', LV[F.lvl]]);
  if (F.typ != null) ch.push(['typ', 'النوع', F.typ]);
  if (F.stu != null) ch.push(['stu', 'التلميذ', students[F.stu].name]);
  if (F.subj != null) ch.push(['subj', 'المادة', SJ[F.subj]]);
  if (F.strat != null) ch.push(['strat', 'الاستراتيجية', ST[F.strat]]);
  const chips = ch.map(c => `<button type="button" class="fchip" data-x="${c[0]}" aria-label="إزالة ${c[1]}"><i>×</i>${c[1]}: <b>${esc(c[2])}</b></button>`).join('')
    + (ch.length > 1 ? '<button type="button" class="clear" data-x="all">مسح الكل</button>' : '');
  $('active').innerHTML = chips + '<span class="speed" id="speed"></span>';
  // الهاتف: الفلاتر المفعّلة تظهر تحت الشريط المختصر + عددها على زر الفلاتر
  $('m-active').innerHTML = chips; $('m-active').hidden = !ch.length;
  $('m-badge').textContent = ch.length; $('m-badge').hidden = !ch.length;
  syncSelects();
}
const TAB_IC = {};
function showTab(t) {
  if (!TABS[t] || !canSee(t)) t = Object.keys(TABS).find(canSee);
  if (!t) { for (const k of Object.keys(TABS)) $('v-' + k).hidden = true; tab = 'none'; return; }
  tab = t; LS.set('tab', t);
  for (const box of ['tabs', 'dtabs']) for (const x of $(box).children) x.setAttribute('aria-pressed', x.dataset.t === t);
  for (const k of Object.keys(TABS)) $('v-' + k).hidden = k !== t;
  const b = $('tabs').querySelector(`[data-t="${t}"]`);
  $('tab-title').innerHTML = $('m-tab').innerHTML = b ? b.innerHTML.replace(/<i class="tbadge"[^>]*>[^<]*<\/i>/, '') : TABS[t];
}
function sheet(open) {
  const f = $('filters');
  f.classList.toggle('open', open);
  $('backdrop').hidden = !open && !$('drawer').classList.contains('open');
  $('m-filter').setAttribute('aria-expanded', open);
}
function drawer(open) {
  const d = $('drawer'), bd = $('backdrop');
  if (open) { d.hidden = false; bd.hidden = false; requestAnimationFrame(() => d.classList.add('open')); }
  else { d.classList.remove('open'); bd.hidden = true; setTimeout(() => { if (!d.classList.contains('open')) d.hidden = true; }, 260); }
  $('menu').setAttribute('aria-expanded', open);
}

let bound = false;
function bind() {
  if (bound) return; bound = true;
  const onSel = (k, conv) => e => { const v = e.target.value; F[k] = v === '' ? null : conv(v); F.stu = null; render(); };
  $('f-cls').addEventListener('change', onSel('cls', Number));
  $('f-tch').addEventListener('change', onSel('tch', Number));
  $('f-lvl').addEventListener('change', onSel('lvl', Number));
  $('f-typ').addEventListener('change', onSel('typ', String));
  // الفترة: يوم / أسبوع / شهر + الأسهم + من/إلى
  $('units').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return;
    const anchor = Math.min(NDAYS - 1, Math.max(FIRST, F.unit === 'custom' ? F.d1 : Math.min(F.d1, NDAYS - 1)));
    setPeriod(b.dataset.u, anchor); render(); });
  $('p-prev').addEventListener('click', () => { if (canShift(-1)) { shiftPeriod(-1); render(); } });
  $('p-next').addEventListener('click', () => { if (canShift(1)) { shiftPeriod(1); render(); } });
  const onDate = which => e => { const d = fromIso(e.target.value); if (d == null) { syncSelects(); return; }
    let a = which ? Math.min(F.d0, d) : d, z = which ? d : Math.max(F.d1, d);
    F.unit = 'custom'; F.d0 = a; F.d1 = z; render(); };
  $('f-d0').addEventListener('change', onDate(0));
  $('f-d1').addEventListener('change', onDate(1));
  // التبويبات (الحاسوب + القائمة الجانبية في الهاتف)
  const onTab = e => { const b = e.target.closest('button[data-t]'); if (!b) return; drawer(false); if (b.dataset.t === tab) return; showTab(b.dataset.t); render(); };
  $('tabs').addEventListener('click', onTab);
  $('dtabs').addEventListener('click', onTab);
  $('menu').addEventListener('click', () => drawer($('drawer').hidden));
  $('backdrop').addEventListener('click', () => { drawer(false); sheet(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('exm').hidden) { exClose(); return; } drawer(false); sheet(false); } });
  // الهاتف: الشريط المختصر + لوحة الفلاتر
  $('m-tab').addEventListener('click', () => drawer(true));
  $('m-prev').addEventListener('click', () => { if (canShift(-1)) { shiftPeriod(-1); render(); } });
  $('m-next').addEventListener('click', () => { if (canShift(1)) { shiftPeriod(1); render(); } });
  $('m-filter').addEventListener('click', () => sheet(true));
  $('s-close').addEventListener('click', () => sheet(false));
  $('s-done').addEventListener('click', () => sheet(false));
  $('s-clear').addEventListener('click', () => { Object.assign(F, { cls: null, tch: null, lvl: null, typ: null, stu: null, subj: null, strat: null }); setPeriod('month', NDAYS - 1); render(); });
  $('ntypes').addEventListener('click', e => { const b = e.target.closest('button[data-n]'); if (!b) return; ntype = b.dataset.n; notesShown = 50; render(); });
  $('notes-more').addEventListener('click', () => { notesShown += 50; render(); });
  // أكثر عن الدروس
  $('t-lmx').addEventListener('click', e => { const b = e.target.closest('[data-lc]'); if (b) lesSeq(b.dataset.lc); });
  for (const id of ['lcards', 'lweeks']) $(id).addEventListener('click', e => { const b = e.target.closest('[data-lb]'); if (!b || b.disabled) return; const [ti, a, z] = b.dataset.lb.split('|').map(Number); lesBucket(ti, a, z); });
  $('lunit').addEventListener('click', e => { const b = e.target.closest('[data-lu]'); if (!b) return; LES.unit = b.dataset.lu; LS.set('lesUnit', LES.unit); render(); });
  $('lsubj').addEventListener('click', e => { const b = e.target.closest('[data-ls]'); if (!b) return; const i = +b.dataset.ls, k = LES.on.indexOf(i); if (k > -1) { if (LES.on.length > 1) LES.on.splice(k, 1); } else LES.on.push(i); LES.on.sort(); LS.set('lesSubj', LES.on); render(); });
  $('lbadges').addEventListener('click', e => { const b = e.target.closest('[data-la]'); if (!b) return; LES.al = LES.al === b.dataset.la ? null : b.dataset.la; render(); });
  $('llog-tg').addEventListener('click', () => { LES.log = !LES.log; render(); });
  $('lsm').addEventListener('click', e => { if (e.target === $('lsm') || e.target.closest('[data-lx]')) $('lsm').hidden = true; });
  $('lq').addEventListener('input', () => { LES.q = $('lq').value; LES.shown = 60; render(); });
  $('llog-more').addEventListener('click', () => { LES.shown += 60; render(); });
  // متابعة الغياب: الحالة + فتح نافذة العذر
  $('astat').addEventListener('click', e => { const b = e.target.closest('button[data-a]'); if (!b) return; astat = b.dataset.a; more['t-abs'] = false; render(); });
  $('abs-more').addEventListener('click', () => { more['t-abs'] = !more['t-abs']; render(); });
  $('t-abs').addEventListener('click', e => { if (e.target.closest('th')) return; const r = e.target.closest('tr[data-abs]'); if (r) exOpen(+r.dataset.abs); });
  $('t-abs').addEventListener('keydown', e => { const r = e.key === 'Enter' && e.target.closest('tr[data-abs]'); if (r) exOpen(+r.dataset.abs); });
  for (const id of ['ex-brought', 'ex-accepted']) $(id).addEventListener('click', e => {
    const b = e.target.closest('button[data-v]'); if (!b) return; const v = +b.dataset.v;
    if (id === 'ex-brought') { exBr = exBr === v ? -1 : v; if (exBr !== 1) exAcc = -1; } else exAcc = exAcc === v ? -1 : v;
    exPaint();
  });
  $('ex-form').addEventListener('submit', exSave);
  $('ex-close').addEventListener('click', exClose);
  $('ex-cancel').addEventListener('click', exClose);
  $('exm').addEventListener('click', e => { if (e.target === $('exm')) exClose(); });
  const onChip = e => {
    const b = e.target.closest('[data-x]'); if (!b) return; const x = b.dataset.x;
    if (x === 'all') Object.assign(F, { cls: null, tch: null, lvl: null, typ: null, stu: null, subj: null, strat: null }); else F[x] = null;
    render();
  };
  $('active').addEventListener('click', onChip);
  $('m-active').addEventListener('click', onChip);
  // الجداول: الضغط على الرأس ← ترتيب (من الأعلى إلى الأدنى ثم العكس) · الضغط على سطر ← تصفية
  document.addEventListener('click', e => {
    const th = e.target.closest('th[data-sort]');
    if (th) {
      const id = th.closest('table').id, i = +th.dataset.sort, s = SORT[id];
      SORT[id] = s && s.i === i ? { i, dir: -s.dir } : { i, dir: -1 };
      render(); return;
    }
    const r = e.target.closest('table.tbl tbody tr[data-k]');
    if (r) { const k = r.dataset.k, v = +r.dataset.v; F[k] = F[k] === v ? null : v; if (k !== 'stu') F.stu = null; render(); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches && e.target.matches('tr[data-k]')) e.target.click(); });
  $('stu-more').addEventListener('click', () => { more['t-stu'] = !more['t-stu']; render(); });
  $('rstu-more').addEventListener('click', () => { more['t-rstu'] = !more['t-rstu']; render(); });
  const rebuild = () => { if (loaded) render(); };
  new MutationObserver(rebuild).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', rebuild); } catch (e) {}
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(rebuild);
}

/* ───────── التشغيل ───────── */
function start(raw) {
  const prevUnit = loaded ? F.unit : null;
  load(raw);
  qReapply();
  if (STP.id != null && !$('stm').hidden) setTimeout(() => (students[STP.id] ? stuPaint() : stuClose()), 0);
  TKN = raw.lists.tk || [];
  // عند الفتح: الشهر الجاري. بعد التحديث: نفس الفترة
  if (!prevUnit) setPeriod('month', NDAYS - 1);
  if (F.cls != null && !classes[F.cls]) F.cls = null;
  if (F.tch != null && !teachers[F.tch]) F.tch = null;
  if (F.stu != null && !students[F.stu]) F.stu = null;
  if (F.lvl != null && !LV[F.lvl]) F.lvl = null;
  if (F.subj != null && !SJ[F.subj]) F.subj = null;
  if (F.strat != null && !ST[F.strat]) F.strat = null;

  show('app');
  $('school').textContent = raw.school || 'مدرسة نور السلام القرآنية';
  $('year').textContent = (raw.year ? raw.year + ' · ' : '') + 'اليوم ' + dLabel(NDAYS - 1);
  applyRole();
  if (!loaded || !canSee(tab)) showTab(LS.get('tab') || 'att');
  fillSelects();
  loaded = true;
  bind();
  render();
  $('foot').textContent = `${fmt(classes.filter(c => c.on).length)} قسماً · ${fmt(students.length)} تلميذاً · ${fmt(teachers.filter(t => t.on).length)} معلماً · ${fmt(att.length)} سطر حضور واستظهار · ${fmt(lessons.length)} درس مسجّل. كل الحسابات تجري على جهازك.`;
}

function show(which) {
  $('gate').hidden = which !== 'gate';
  $('boot').hidden = which !== 'boot';
  $('app').hidden = which !== 'app';
}
function setSync(state, msg) {
  const b = $('refresh'), s = $('sync');
  b.classList.toggle('spin', state === 'loading');
  b.disabled = state === 'loading';
  s.classList.toggle('err', state === 'err');
  s.textContent = state === 'loading' ? 'جارٍ التحقق من الجديد…'
    : state === 'err' ? (msg || 'تعذّر التحديث') + (syncedAt ? ' · بيانات ' + hhmm(syncedAt) : '')
    : 'محدّثة ' + hhmm(syncedAt);
}

async function refresh() {
  const code = LS.get('code');
  if (!code) return;
  setSync('loading');
  try {
    const r = await fetchData(code, ver);
    syncedAt = Date.now();
    const roleChanged = JSON.stringify([r.tabs, r.name, r.title]) !== JSON.stringify([USER.tabs, USER.name, USER.title]);
    USER = { name: r.name, title: r.title, tabs: r.tabs }; LS.set('user', USER);
    if (!r.same) { ver = r.ver; start(r.data); idbSet('data', { ver, code, user: USER, data: r.data, at: syncedAt }); }
    else { if (roleChanged && loaded) { applyRole(); showTab(tab); render(); } idbGet('data').then(c => c && idbSet('data', Object.assign(c, { at: syncedAt, user: USER }))); }
    setSync('ok');
  } catch (e) {
    if (e.code === 'BAD_CODE') { await logout(); $('gate-msg').textContent = 'رمز الدخول غير صالح أو أُوقف، أدخل رمزاً صحيحاً'; return; }
    setSync('err', e.message);
    if (!loaded) { show('boot'); $('boot-msg').textContent = e.message; $('boot-retry').hidden = false; }
  }
}

async function logout() {
  LS.del('code'); LS.del('user'); LS.del('exq'); Q = []; clearTimeout(qTimer); await idbSet('data', null);
  ver = ''; loaded = false; syncedAt = 0; USER = { name: '', title: '', tabs: [] };
  show('gate'); $('code').value = ''; $('gate-msg').textContent = '';
}

function applyTheme(t) {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
}

/* ───────── البحث عن تلميذ + بطاقته ───────── */
// تطبيع عربي: الحركات والتطويل تُهمل · أ إ آ ٱ = ا · ة = ه · ى ئ = ي · ؤ = و
const NMAP = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ة': 'ه', 'ى': 'ي', 'ئ': 'ي', 'ؤ': 'و' };
function normMap(s) {
  let n = ''; const map = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (/[ً-ٰٟـ]/.test(ch)) continue;
    const c = (NMAP[ch] || ch).toLowerCase();
    if (/\s/.test(c)) { if (n && n[n.length - 1] !== ' ') { n += ' '; map.push(i); } continue; }
    n += c; map.push(i);
  }
  return { n, map };
}
const norm = s => normMap(String(s || '')).n.trim();
let SIDX = null;
function searchIdx() {
  if (!SIDX) SIDX = students.map(s => Object.assign({ id: s.id }, normMap(s.name)));
  return SIDX;
}
function searchStu(q) {
  const toks = norm(q).split(' ').filter(Boolean);
  if (!toks.length) return [];
  const out = [];
  for (const x of searchIdx()) {
    let ok = true, score = 0; const hits = [];
    for (const t of toks) {
      const i = x.n.indexOf(t); if (i < 0) { ok = false; break; }
      hits.push([i, i + t.length]);
      score += i === 0 ? 0 : x.n[i - 1] === ' ' ? 1 : 3;
    }
    if (ok) out.push({ id: x.id, score, hits, x });
  }
  return out.sort((a, b) => a.score - b.score || students[a.id].name.localeCompare(students[b.id].name, 'ar')).slice(0, 40);
}
function hiName(r) {
  const s = students[r.id].name, mark = new Array(s.length).fill(false);
  r.hits.forEach(([a, b]) => { const o0 = r.x.map[a], o1 = r.x.map[b - 1]; for (let k = o0; k <= o1; k++) mark[k] = true; });
  let html = '', open = false;
  for (let k = 0; k < s.length; k++) { if (mark[k] && !open) { html += '<mark>'; open = true; } if (!mark[k] && open) { html += '</mark>'; open = false; } html += esc(s[k]); }
  return html + (open ? '</mark>' : '');
}
const canStu = () => canSee('att') || canSee('rec');
let srSel = 0, srRes = [];
function srOpen() {
  if (!loaded || !canStu()) return;
  $('srm').hidden = false; $('sq').value = ''; srPaint(); setTimeout(() => $('sq').focus(), 30);
}
function srClose() { $('srm').hidden = true; }
function srPaint() {
  const q = $('sq').value;
  srRes = searchStu(q); srSel = 0;
  const box = $('sr-list');
  if (!norm(q)) { box.innerHTML = `<p class="sr-hint">اكتب أي حروف من الاسم أو اللقب، بأي ترتيب.<br><small>${fmt(students.length)} تلميذ</small></p>`; return; }
  if (!srRes.length) { box.innerHTML = '<p class="sr-hint">لا يوجد تلميذ بهذه الحروف</p>'; return; }
  box.innerHTML = srRes.map((r, i) => { const s = students[r.id], c = classes[s.c]; return `<button type="button" class="sr-item" data-sid="${r.id}" aria-selected="${i === 0}"><b>${hiName(r)}</b><span>${c ? esc(c.name) : '—'}</span></button>`; }).join('');
}
function srMove(d) {
  const it = [...$('sr-list').querySelectorAll('.sr-item')]; if (!it.length) return;
  srSel = (srSel + d + it.length) % it.length;
  it.forEach((b, i) => b.setAttribute('aria-selected', i === srSel)); it[srSel].scrollIntoView({ block: 'nearest' });
}

// بطاقة التلميذ
const STP = { id: null, months: null, pick: null };   // months: الأشهر المختارة (مفتاح = سنة×12+شهر)
const mKey = d => { const [y, m] = ymd(d); return y * 12 + m; };
const mStart = k => dOf(Math.floor(k / 12), k % 12, 1), mEnd = k => dOf(Math.floor(k / 12), k % 12 + 1, 1) - 1;
function seasonMonths() { const out = []; for (let k = mKey(FIRST), e = mKey(NDAYS - 1); k <= e; k++) out.push(k); return out; }
const GTONE = ['var(--ok)', 'var(--p)', 'var(--warn)', 'var(--p-3)', 'var(--muted)'];
function stuStats(rows) {
  let n = 0, ab = 0, l = 0, r = 0; const g = GR.map(() => 0);
  rows.forEach(o => { n++; if (o.a === 2) ab++; else { if (o.a === 1) l++; if (o.r) { r++; if (o.g > -1 && o.g < g.length) g[o.g]++; } } });
  return { n, ab, l, r, pr: n - ab, nr: n - ab - r, g };
}
function cmpLine(label, me, cl) {
  if (me == null || cl == null) return '';
  const d = Math.round((me - cl) * 100), w = Math.round(me * 100), wc = Math.round(cl * 100);
  const tag = d >= 5 ? `<em class="up">▲ أعلى بـ ${d}</em>` : d <= -10 ? `<em class="dn">▼ أقل بـ ${-d}</em>` : d < 0 ? `<em class="dn soft">أقل بـ ${-d}</em>` : '<em>مثل قسمه</em>';
  return `<div class="cmp"><span class="cmp-l">${label}</span><div class="cmp-bars"><div><i style="width:${w}%"></i><b>${w}%</b><small>هو</small></div><div class="cl"><i style="width:${wc}%"></i><b>${wc}%</b><small>القسم</small></div></div>${tag}</div>`;
}
function stuCal(sid, byD, cls) {
  const exOf = new Map(absList.filter(x => x.s === sid).map(x => [x.d, x]));
  const missD = new Set(logs.filter(x => cls && x.c === cls.id && !x.ok).map(x => x.d));
  let html = '';
  [...STP.months].sort((a, b) => a - b).forEach(k => {
    const a = mStart(k), b = mEnd(k), off = (wdOf(START + a) - 6 + 7) % 7;
    let cells = ['سبت', 'أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'].map(w => `<span class="wd">${w}</span>`).join('') + '<span></span>'.repeat(off);
    for (let d = a; d <= b; d++) {
      const o = byD.get(d), inR = d >= FIRST && d <= NDAYS - 1, hol = isHolD(d), st = cls && studies(cls, wdOf(START + d));
      let k2 = '';
      if (o) k2 = !canSee('att') ? (o.a === 2 ? 'c-none' : 'c-pres') : o.a === 2 ? (exOf.get(d) && exOf.get(d).st === 'ok' ? 'c-exc' : 'c-abs') : o.a === 1 ? 'c-late' : 'c-pres';
      else if (hol && st) k2 = 'c-hol';
      else if (missD.has(d)) k2 = 'c-miss';
      else if (st && inR) k2 = 'c-none';
      const dot = o && o.a !== 2 && canSee('rec') ? (o.r ? '<i class="dot"></i>' : '<i class="dot no"></i>') : '';
      const day = ymd(d)[2], click = o || (hol && st) || k2 === 'c-miss';
      cells += click ? `<button type="button" class="sc ${k2}${inR ? '' : ' out'}${STP.pick === d ? ' sel' : ''}" data-sd="${d}">${day}${dot}</button>` : `<span class="sc ${k2}${inR ? '' : ' out'}">${day}</span>`;
    }
    html += `<div class="smonth"><b>${MONTHS[k % 12]} ${Math.floor(k / 12)}</b><div class="sgrid">${cells}</div></div>`;
  });
  return html;
}
function stuDay(sid, d, o) {
  const ex = absList.find(x => x.s === sid && x.d === d), h = HOLI.find(x => d >= x[0] && d <= x[1]);
  if (!o) {
    if (h) return `<b>${dShort(d)}</b> · عطلة: ${esc(h[2] || '')}`;
    const s = students[sid], miss = logs.some(x => s && x.c === s.c && x.d === d && !x.ok);
    return `<b>${dShort(d)}</b>${miss ? ' · <span class="st rej">لم يُرسل المعلم تقرير هذه الحصة</span>' : ''}`;
  }
  let t = `<b>${dShort(d)}</b> · ${!canSee('att') ? (o.a === 2 ? 'لم يحضر' : 'حضر') : o.a === 2 ? 'غائب' : o.a === 1 ? 'متأخر' : 'حاضر'}`;
  if (o.a !== 2 && canSee('rec')) t += ' · ' + (o.r ? 'استظهر' + (o.g > -1 && GR[o.g] ? ` (${esc(GR[o.g])})` : '') : 'لم يستظهر');
  if (ex && canSee('att')) t += ` · ${ex.why ? esc(ex.why) + ' · ' : ''}<span class="st ${AST[ex.st].c}">${AST[ex.st].t}</span>`;
  return t;
}
function stuOpen(sid, keepPeriod) {
  STP.id = sid; if (!keepPeriod || !STP.months) { STP.months = new Set([mKey(Math.min(F.d1, NDAYS - 1))]); STP.pick = null; }
  srClose(); stuPaint(); $('stm').hidden = false; $('stm').scrollTop = 0;
}
function stuClose() { $('stm').hidden = true; STP.id = null; }
function stuPaint() {
  const sid = STP.id, s = students[sid]; if (!s) return;
  const cls = classes[s.c], allM = seasonMonths(), MS = STP.months;
  const mk = new Map(); const inSel = d => { let k = mk.get(d); if (k == null) { k = mKey(d); mk.set(d, k); } return MS.has(k); };
  const mine = att.filter(o => o.s === sid && inSel(o.d)).sort((a, b) => a.d - b.d);
  const clsRows = att.filter(o => o.c === s.c && inSel(o.d));
  const me = stuStats(mine), cl = stuStats(clsRows);
  const main = teachers.filter(t => t.main && cls && t.cls.indexOf(cls.id) > -1 && t.role === 'معلم قسم').map(t => t.name);
  const isAll = allM.every(k => MS.has(k));
  const perLabel = isAll ? 'كل الأشهر' : [...MS].sort((a, b) => a - b).map(k => MONTHS[k % 12]).join(' و');
  // التنبيهات
  const planned = cls ? (() => { const sv = [F.d0, F.d1]; let n = 0; MS.forEach(k => { F.d0 = mStart(k); F.d1 = mEnd(k); n += plannedDays([cls]); }); [F.d0, F.d1] = sv; return n; })() : 0;
  const flags = [];
  if (canSee('att') && planned > 0 && me.ab > planned / 3) flags.push('غاب أكثر من ثلث الحصص المقررة');
  if (canSee('rec') && me.pr > 0 && me.nr >= me.pr / 2) flags.push('لم يستظهر في نصف حصص حضوره أو أكثر');
  const kp = [];
  if (canSee('att')) kp.push(`<div class="skpi"><span>نسبة الحضور</span><b>${pctTxt(rate(me.pr, me.n))}</b><small>حضر ${fmt(me.pr)} من ${fmt(me.n)} حصة · تأخر ${fmt(me.l)}</small></div>`,
    `<div class="skpi bad"><span>نسبة الغياب</span><b>${pctTxt(rate(me.ab, me.n))}</b><small>غاب ${fmt(me.ab)} من ${fmt(me.n)} حصة${planned ? ` · المقررة ${fmt(planned)}` : ''}</small></div>`);
  if (canSee('rec')) kp.push(`<div class="skpi"><span>نسبة الاستظهار</span><b>${pctTxt(rate(me.r, me.pr))}</b><small>استظهر ${fmt(me.r)} من ${fmt(me.pr)} حضوراً · لم يستظهر ${fmt(me.nr)}</small></div>`);
  const grades = canSee('rec') && GR.length ? `<div class="sgr">${GR.map((g, i) => `<div style="--tone:${GTONE[i] || 'var(--p)'}"><b>${fmt(me.g[i])}</b><span>${esc(g)}</span></div>`).join('')}</div>` : '';
  const cmp = (canSee('att') ? cmpLine('الحضور', rate(me.pr, me.n), rate(cl.pr, cl.n)) : '') + (canSee('rec') ? cmpLine('الاستظهار', rate(me.r, me.pr), rate(cl.r, cl.pr)) : '');
  const byD = new Map(mine.map(o => [o.d, o]));
  const absRows = canSee('att') ? absList.filter(x => x.s === sid && inSel(x.d)).sort((a, b) => b.d - a.d) : [];
  const recRows = canSee('rec') ? mine.filter(o => o.a !== 2).sort((a, b) => b.d - a.d) : [];
  $('st-card').innerHTML = `
    <div class="st-h">
      <div><b>${esc(s.name)}</b><small>${cls ? esc(cls.name) + (LV[cls.lv] ? ' · ' + esc(LV[cls.lv]) : '') : ''}${main.length ? ' · المعلم: ' + esc(main.join('، ')) : ''}</small></div>
      <button class="xbtn" type="button" data-st="close" aria-label="إغلاق">×</button>
    </div>
    <div class="st-months"><button type="button" data-st="allm" aria-pressed="${isAll}">كل الأشهر</button>${allM.map(k => `<button type="button" data-mk="${k}" aria-pressed="${MS.has(k) && !isAll}">${MONTHS[k % 12]}</button>`).join('')}</div>
    <p class="snote">اضغط على شهر لاختياره، واضغط على أشهر أخرى لجمعها معه</p>
    ${!mine.length ? `<p class="sr-hint">لا توجد تسجيلات لهذا التلميذ في ${esc(perLabel)}</p>` : `
    <div class="skpis">${kp.join('')}</div>
    ${flags.length ? `<div class="sflag">⚠ يحتاج متابعة: ${flags.join(' · ')}</div>` : ''}
    ${grades}
    ${cmp ? `<section class="ssec"><h4>مقارنة بقسمه</h4>${cmp}<p class="snote">نسبته مقابل متوسط تلاميذ قسمه في نفس الفترة</p></section>` : ''}
    <section class="ssec"><h4>رزنامة الحصص</h4>
      <div class="slegend">${canSee('att') ? '<span><i class="c-pres"></i>حاضر</span><span><i class="c-late"></i>متأخر</span><span><i class="c-abs"></i>غائب</span><span><i class="c-exc"></i>غياب بعذر مقبول</span>' : '<span><i class="c-pres"></i>حضر</span>'}<span><i class="c-hol"></i>عطلة</span><span><i class="c-miss"></i>لم يُرسل التقرير</span>${canSee('rec') ? '<span><i class="dot"></i>استظهر</span><span><i class="dot no"></i>لم يستظهر</span>' : ''}</div>
      ${stuCal(sid, byD, cls)}
      <p class="sday" id="sday">${STP.pick != null ? stuDay(sid, STP.pick, byD.get(STP.pick)) : 'اضغط على يوم لرؤية تفاصيله'}</p>
    </section>
    ${canSee('att') ? `<section class="ssec"><h4>الغيابات <small>${fmt(absRows.length)}</small></h4>${absRows.length ? `<div class="slist">${absRows.map(x => `<div><b>${dShort(x.d)}</b><span>${x.why ? esc(x.why) : '<span class="muted-t">بلا سبب مسجّل</span>'}</span><span class="st ${AST[x.st].c}">${AST[x.st].t}</span></div>`).join('')}</div>` : '<p class="snote">لا غياب في هذه الفترة ✓</p>'}</section>` : ''}
    ${canSee('rec') ? `<section class="ssec"><h4>سجل الاستظهار <small>${fmt(recRows.length)} حصة</small></h4>${recRows.length ? `<div class="slist">${recRows.map(o => `<div><b>${dShort(o.d)}</b><span></span>${o.r ? `<span class="st ok">${o.g > -1 && GR[o.g] ? esc(GR[o.g]) : 'استظهر'}</span>` : '<span class="st rej">لم يستظهر</span>'}</div>`).join('')}</div>` : '<p class="snote">لا حصص حضور في هذه الفترة</p>'}</section>` : ''}`}`;
}
function initStu() {
  $('sopen').addEventListener('click', srOpen);
  $('sq').addEventListener('input', srPaint);
  $('sq').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); srMove(1); } else if (e.key === 'ArrowUp') { e.preventDefault(); srMove(-1); }
    else if (e.key === 'Enter') { const r = srRes[srSel]; if (r) stuOpen(r.id); }
  });
  $('sr-list').addEventListener('click', e => { const b = e.target.closest('[data-sid]'); if (b) stuOpen(+b.dataset.sid); });
  $('sr-close').addEventListener('click', srClose);
  $('srm').addEventListener('click', e => { if (e.target === $('srm')) srClose(); });
  $('stm').addEventListener('click', e => {
    if (e.target === $('stm')) return stuClose();
    const b = e.target.closest('[data-st],[data-sd],[data-mk]'); if (!b) return;
    if (b.dataset.mk != null) {
      const k = +b.dataset.mk, all = seasonMonths(), isAll = all.every(x => STP.months.has(x));
      if (isAll) STP.months = new Set([k]);
      else if (STP.months.has(k)) { if (STP.months.size > 1) STP.months.delete(k); }
      else STP.months.add(k);
      STP.pick = null; return stuPaint();
    }
    if (b.dataset.sd != null) { STP.pick = +b.dataset.sd; const o = att.find(x => x.s === STP.id && x.d === STP.pick); $('sday').innerHTML = stuDay(STP.id, STP.pick, o); $('stm').querySelectorAll('.sc.sel').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); return; }
    const a = b.dataset.st;
    if (a === 'close') stuClose(); else if (a === 'allm') { STP.months = new Set(seasonMonths()); STP.pick = null; stuPaint(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { if (!$('lsm').hidden) { e.stopImmediatePropagation(); $('lsm').hidden = true; return; } if (!$('stm').hidden) { e.stopImmediatePropagation(); stuClose(); } else if (!$('srm').hidden) { e.stopImmediatePropagation(); srClose(); } }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && loaded) { e.preventDefault(); srOpen(); }
  }, true);
}

async function boot() {
  applyTheme(LS.get('theme'));
  $('refresh').addEventListener('click', refresh);
  $('boot-retry').addEventListener('click', () => { $('boot-retry').hidden = true; $('boot-msg').textContent = 'جارٍ تنزيل بيانات الموسم…'; refresh(); });
  $('theme').addEventListener('click', () => {
    const dark = getComputedStyle(document.documentElement).colorScheme.indexOf('dark') > -1;
    const t = dark ? 'light' : 'dark'; LS.set('theme', t); applyTheme(t);
  });
  window.addEventListener('online', () => { qWait = 0; qPump(); if (loaded) refresh(); });
  // تنبيه عند الإغلاق إن بقي عذر لم يصل للشيت
  window.addEventListener('beforeunload', e => { if (Q.length) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Q.length && !qBusy) qPump(); if (!document.hidden && loaded && Date.now() - syncedAt > 120000) refresh(); });

  // الدخول برمز المستخدم (يُحفظ في الجهاز)
  $('gate-form').addEventListener('submit', async e => {
    e.preventDefault();
    const code = $('code').value.trim(), btn = $('go');
    if (!code) { $('gate-msg').textContent = 'أدخل رمز الدخول'; return; }
    btn.disabled = true; btn.textContent = 'جارٍ تنزيل البيانات…'; $('gate-msg').textContent = '';
    try {
      const r = await fetchData(code, '');
      LS.set('code', code); USER = { name: r.name, title: r.title, tabs: r.tabs }; LS.set('user', USER);
      ver = r.ver; syncedAt = Date.now();
      start(r.data); setSync('ok');
      idbSet('data', { ver, code, user: USER, data: r.data, at: syncedAt });
    } catch (x) { $('gate-msg').textContent = x.code === 'BAD_CODE' ? 'رمز الدخول غير صحيح' : x.message; }
    finally { btn.disabled = false; btn.textContent = 'دخول'; }
  });
  $('logout').addEventListener('click', () => { if (confirm((Q.length ? `تنبيه: يوجد ${fmt(Q.length)} عذر لم يصل إلى الشيت بعد وسيضيع.\n` : '') + 'الخروج من اللوحة؟ ستُحذف البيانات المحفوظة في هذا الجهاز.')) logout(); });

  initStu();
  const code = LS.get('code');
  if (!code) { show('gate'); return; }
  USER = LS.get('user') || USER;
  const cached = await idbGet('data');
  if (cached && cached.data && cached.code === code) {
    ver = cached.ver; syncedAt = cached.at || 0; if (cached.user) USER = cached.user;
    try { start(cached.data); setSync('ok'); } catch (e) { ver = ''; console.error(e); }
  } else show('boot');
  refresh();
  qPump();
}

if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
boot();
})();
