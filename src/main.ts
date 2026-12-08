import './styles.css';
import type { SupabaseClient, Session } from '@supabase/supabase-js';
import type { Repo, Status, Task } from './types';
import { $, esc, fmtDate } from './util';
import { getMode, getWorkspace, loadConfig, saveConfig, setMode, setWorkspace, validateConfig } from './config';
import { LocalRepo } from './local';
import {
  CloudRepo,
  addMember,
  createCloudClient,
  createWorkspace,
  getSession,
  listWorkspaces,
  type Workspace,
} from './cloud';
import { imagesReady, loadFormSettings, saveFormSettings, sheetFor, sheetHTML } from './forms';
import { exportBackup, exportCSV, parseBackup, reportHTML, type ReportMode } from './exporter';

type Filter = 'pending' | 'done' | 'all';

/* ───────────── الحالة ───────────── */
let repo: Repo | null = null;
let tasks: Task[] = [];
let filter: Filter = 'pending';
let query = '';
let sortBy: 'number' | 'updated' = 'number';
let openId: string | null = null;
let adding = false;
let unsubscribe: (() => void) | null = null;
let formSel = new Set<string>();
let formToday = false;
let promptAction: ((v: string) => void) | null = null;

const cloud: {
  sb: SupabaseClient | null;
  session: Session | null;
  workspaces: Workspace[];
  workspaceId: string | null;
  note: string;
  noteKind: '' | 'ok' | 'err';
} = { sb: null, session: null, workspaces: [], workspaceId: null, note: '', noteKind: '' };

/* ───────────── الهيكل الثابت ───────────── */
$('#app').innerHTML = `
<header class="top">
  <div class="brand"><span class="logo" aria-hidden="true"></span><h1>متابعة الأعمال</h1></div>
  <div class="top-end">
    <span class="sync" id="sync"></span>
    <button class="btn ghost" data-act="open-settings">الإعدادات</button>
  </div>
</header>
<main>
  <section class="summary" aria-label="ملخص الإنجاز">
    <p class="lede" id="lede"></p>
    <div class="strip" id="strip" role="list" aria-label="كل البنود: الأخضر منجز والبرتقالي مفتوح"></div>
    <div class="strip-key"><span><i class="k open"></i>مفتوح</span><span><i class="k done"></i>منجز</span></div>
  </section>

  <section class="controls">
    <div class="seg" id="tabs" role="group" aria-label="تصفية البنود"></div>
    <input class="search" id="q" type="search" placeholder="ابحث في الوصف أو الملاحظات أو الرقم" aria-label="بحث" />
    <select class="select" id="sortBy" aria-label="الترتيب">
      <option value="number">حسب الرقم</option>
      <option value="updated">الأحدث تحديثاً</option>
    </select>
    <button class="btn" data-act="open-forms">طلبات العمل</button>
    <details class="menu" id="exportMenu">
      <summary class="btn">تصدير ونسخ احتياطي</summary>
      <div class="menu-pop">
        <button data-act="report" data-mode="pending">تقرير PDF — غير المنجز</button>
        <button data-act="report" data-mode="done">تقرير PDF — المنجز</button>
        <button data-act="report" data-mode="all">تقرير PDF — السجل الكامل</button>
        <hr />
        <button data-act="csv">تصدير CSV (Excel)</button>
        <button data-act="backup">حفظ نسخة JSON</button>
        <button data-act="restore">استرجاع من نسخة JSON</button>
      </div>
    </details>
    <button class="btn primary" data-act="add">إضافة بند</button>
    <input type="file" id="restoreFile" accept="application/json" hidden />
  </section>

  <div class="ledger" id="list"></div>
</main>
<div class="toast" id="toast" role="status" aria-live="polite" hidden></div>

<dialog id="settingsDlg"><div class="dlg" id="settingsBody"></div></dialog>
<dialog id="formsDlg" class="wide"><div class="dlg">
  <div class="dlg-head"><h2>طلبات العمل</h2><button class="btn ghost" data-act="close" data-dlg="formsDlg">إغلاق</button></div>
  <p class="hint">يُكتب كل بند غير منجز على نموذج مستقل، بتاريخ كتابته. اختر البنود ثم اطبع.</p>
  <label class="check"><input type="checkbox" id="formToday" /> استخدم تاريخ اليوم بدل تاريخ كتابة البند</label>
  <div class="pick" id="formPick"></div>
  <div class="row-actions">
    <button class="btn primary" id="formPrint" data-act="print-forms">طباعة</button>
    <button class="btn" data-act="forms-all">تحديد الكل</button>
    <button class="btn" data-act="forms-none">إلغاء التحديد</button>
  </div>
  <div class="prevgrid" id="formPrev"></div>
</div></dialog>
<dialog id="promptDlg"><form method="dialog" class="dlg" id="promptForm">
  <h2 id="promptTitle"></h2><p class="hint" id="promptHelp"></p>
  <input class="field" id="promptValue" required />
  <div class="row-actions"><button class="btn primary" value="ok">تنفيذ</button><button class="btn" value="cancel" formnovalidate>إلغاء</button></div>
</form></dialog>`;

/* ───────────── مساعدات الواجهة ───────────── */
let toastTimer: number | undefined;
function toast(msg: string): void {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), 3200);
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e));

const dlg = (id: string) => $<HTMLDialogElement>('#' + id);
const byNum = (a: Task, b: Task) => a.num - b.num;
const isPending = (t: Task) => t.status !== 'done';

function openPrompt(title: string, help: string, placeholder: string, action: (v: string) => void): void {
  $('#promptTitle').textContent = title;
  $('#promptHelp').textContent = help;
  const input = $<HTMLInputElement>('#promptValue');
  input.value = '';
  input.placeholder = placeholder;
  promptAction = action;
  dlg('promptDlg').showModal();
  input.focus();
}
$<HTMLFormElement>('#promptForm').addEventListener('submit', (e) => {
  const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null;
  const v = $<HTMLInputElement>('#promptValue').value.trim();
  if (submitter?.value === 'ok' && v && promptAction) promptAction(v);
});

/* ───────────── الرسم ───────────── */
function renderSummary(): void {
  const total = tasks.length;
  const open = tasks.filter(isPending).length;
  const pct = total ? Math.round(((total - open) / total) * 100) : 0;
  $('#lede').innerHTML = repo
    ? open === 0 && total > 0
      ? `كل البنود منجزة. <span>${total} بنداً</span>`
      : `<strong>${open}</strong> بنداً مفتوحاً من ${total} <span>أُنجز ${pct}%</span>`
    : 'لا يوجد سجل مفتوح';
  $('#strip').innerHTML = [...tasks]
    .sort(byNum)
    .map(
      (t) =>
        `<button class="tick ${t.status === 'done' ? 'done' : 'open'}" role="listitem" data-act="goto" data-id="${t.id}" ` +
        `title="بند ${t.num} — ${t.status === 'done' ? 'منجز' : 'مفتوح'}" aria-label="بند ${t.num}"></button>`,
    )
    .join('');
  const counts = { pending: open, done: total - open, all: total };
  $('#tabs').innerHTML = (
    [
      ['pending', 'غير منجز'],
      ['done', 'منجز'],
      ['all', 'الكل'],
    ] as Array<[Filter, string]>
  )
    .map(
      ([v, t]) =>
        `<button data-act="filter" data-v="${v}" aria-pressed="${filter === v}">${t} <b>${counts[v]}</b></button>`,
    )
    .join('');
}

function syncLabel(): string {
  if (!repo) return 'غير متصل';
  if (repo.kind === 'local') return 'محفوظ على هذا الجهاز';
  const ws = cloud.workspaces.find((w) => w.id === cloud.workspaceId);
  return 'متزامن' + (ws ? ' · ' + ws.name : '');
}

function renderSync(): void {
  const el = $('#sync');
  el.textContent = syncLabel();
  el.className = 'sync ' + (repo ? (repo.kind === 'cloud' ? 'cloud' : 'local') : 'off');
}

function editorHTML(t: Task | null): string {
  const id = t ? 'ed' : 'nw';
  return `
  <div class="editor" data-editor="${t ? t.id : 'new'}">
    <label>وصف العمل<textarea class="field" id="${id}Text" rows="3">${esc(t?.text ?? '')}</textarea></label>
    <label>ملاحظات<input class="field" id="${id}Note" value="${esc(t?.note ?? '')}" /></label>
    <label>الحالة<select class="field" id="${id}Status">
      <option value="pending" ${t?.status !== 'done' ? 'selected' : ''}>غير منجز</option>
      <option value="done" ${t?.status === 'done' ? 'selected' : ''}>منجز</option></select></label>
    <div class="row-actions">
      <button class="btn primary" data-act="${t ? 'save' : 'save-new'}" ${t ? `data-id="${t.id}"` : ''}>${t ? 'حفظ التعديل' : 'إضافة البند'}</button>
      <button class="btn" data-act="cancel-edit">إلغاء</button>
      ${t ? `<button class="btn danger spacer-start" data-act="delete" data-id="${t.id}">حذف البند</button>` : ''}
    </div>
    ${t ? '' : `<div class="live"><b>معاينة طلب العمل أثناء الكتابة</b><div id="livePrev"></div></div>`}
  </div>`;
}

function updateLive(): void {
  const box = document.getElementById('livePrev');
  if (!box) return;
  const text = $<HTMLTextAreaElement>('#nwText').value.trim();
  const pend = $<HTMLSelectElement>('#nwStatus').value !== 'done';
  box.innerHTML = pend ? sheetHTML(text, new Date()) : '<p class="hint">يُكتب النموذج للبنود غير المنجزة فقط.</p>';
}

function renderList(): void {
  const list = $('#list');
  if (!repo) {
    list.innerHTML = `<div class="empty"><h2>لا يوجد سجل مفتوح</h2><p>سجّل الدخول لمساحة العمل المشتركة، أو اعمل على نسخة محلية على هذا الجهاز.</p>
      <div class="row-actions"><button class="btn primary" data-act="open-settings">فتح الإعدادات</button><button class="btn" data-act="use-local">العمل محلياً</button></div></div>`;
    return;
  }
  let html = adding ? `<article class="entry adding">${editorHTML(null)}</article>` : '';
  const q = query.trim();
  const rows = tasks
    .filter((t) => filter === 'all' || (filter === 'done' ? t.status === 'done' : isPending(t)))
    .filter((t) => !q || t.text.includes(q) || t.note.includes(q) || String(t.num) === q)
    .sort((a, b) =>
      sortBy === 'updated'
        ? (new Date(b.updatedAt ?? 0).getTime() || 0) - (new Date(a.updatedAt ?? 0).getTime() || 0)
        : a.num - b.num,
    );
  if (!rows.length && !adding) {
    html += `<div class="empty"><h2>${q ? 'لا توجد بنود مطابقة' : filter === 'done' ? 'لا توجد أعمال منجزة بعد' : 'لا توجد بنود هنا'}</h2>
      <p>${q ? 'جرّب كلمة أخرى أو اختر «الكل».' : 'أضف بنداً جديداً ليظهر في السجل.'}</p></div>`;
  }
  for (const t of rows) {
    const done = t.status === 'done';
    const stamp = fmtDate(t.updatedAt);
    html += `
    <article class="entry ${done ? 'is-done' : 'is-open'}" data-id="${t.id}" id="e-${t.id}">
      <button class="entry-main" data-act="toggle-open" data-id="${t.id}" aria-expanded="${openId === t.id}">
        <span class="num">${t.num}</span>
        <span class="body">
          <span class="text">${esc(t.text)}</span>
          ${t.note ? `<span class="note">${esc(t.note)}</span>` : ''}
          ${stamp ? `<span class="stamp">آخر تحديث: ${esc(stamp)}</span>` : ''}
        </span>
      </button>
      <div class="entry-side">
        <span class="chip ${done ? 'done' : 'open'}">${done ? 'منجز' : 'غير منجز'}</span>
        <button class="btn small" data-act="toggle-status" data-id="${t.id}">${done ? 'إعادة للمتبقي' : 'تم الإنجاز'}</button>
        ${done ? '' : `<button class="btn small" data-act="form" data-id="${t.id}">طلب عمل</button>`}
      </div>
      ${openId === t.id ? editorHTML(t) : ''}
    </article>`;
  }
  list.innerHTML = html;
  if (adding) {
    for (const id of ['#nwText', '#nwStatus']) $(id).addEventListener('input', updateLive);
    updateLive();
    $<HTMLTextAreaElement>('#nwText').focus();
  }
}

function renderAll(): void {
  renderSync();
  renderSummary();
  renderList();
}

/* ───────────── البيانات ───────────── */
async function reload(silent = false): Promise<void> {
  if (!repo) {
    tasks = [];
    renderAll();
    return;
  }
  try {
    tasks = await repo.list();
  } catch (e) {
    toast('تعذر تحميل البنود: ' + errMsg(e));
    return;
  }
  // لا نعيد رسم القائمة أثناء التحرير حتى لا يضيع ما يكتبه المستخدم.
  if (silent && (openId || adding)) {
    renderSync();
    renderSummary();
  } else renderAll();
}

function attach(r: Repo | null): void {
  unsubscribe?.();
  unsubscribe = null;
  repo = r;
  openId = null;
  adding = false;
  unsubscribe = r?.subscribe?.(() => void reload(true)) ?? null;
}

async function run<T>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> {
  try {
    const v = await fn();
    if (ok) toast(ok);
    return v;
  } catch (e) {
    toast('تعذر تنفيذ العملية: ' + errMsg(e));
    return undefined;
  }
}

const find = (id: string | undefined) => tasks.find((t) => t.id === id);

async function setStatus(t: Task, status: Status): Promise<void> {
  const u = await run(() => repo!.update(t.id, { status }));
  if (!u) return;
  tasks = tasks.map((x) => (x.id === u.id ? u : x));
  renderAll();
}

async function saveEdit(t: Task): Promise<void> {
  const text = $<HTMLTextAreaElement>('#edText').value.trim();
  if (!text) return toast('اكتب وصف العمل');
  const patch = {
    text,
    note: $<HTMLInputElement>('#edNote').value.trim(),
    status: $<HTMLSelectElement>('#edStatus').value as Status,
  };
  const u = await run(() => repo!.update(t.id, patch), 'تم حفظ التعديل');
  if (!u) return;
  tasks = tasks.map((x) => (x.id === u.id ? u : x));
  openId = null;
  renderAll();
}

async function saveNew(): Promise<void> {
  const text = $<HTMLTextAreaElement>('#nwText').value.trim();
  if (!text) return toast('اكتب وصف العمل');
  const status = $<HTMLSelectElement>('#nwStatus').value as Status;
  const t = await run(() => repo!.add({ text, note: $<HTMLInputElement>('#nwNote').value.trim(), status }), 'تمت إضافة البند');
  if (!t) return;
  tasks = [...tasks, t];
  adding = false;
  renderAll();
  if (status === 'pending') openForms([t.id]);
}

async function deleteTask(t: Task): Promise<void> {
  if (!confirm(`هل تريد حذف البند رقم ${t.num}؟ لا يمكن التراجع.`)) return;
  const ok = await run(() => repo!.remove(t.id).then(() => true), 'تم حذف البند');
  if (!ok) return;
  tasks = tasks.filter((x) => x.id !== t.id);
  openId = null;
  renderAll();
}

/* ───────────── الطباعة ───────────── */
async function printHTML(html: string, kind: 'forms' | 'report'): Promise<void> {
  const root = $('#print-root');
  root.innerHTML = html;
  root.className = kind;
  await imagesReady(root);
  document.body.dataset.print = kind;
  const done = () => {
    delete document.body.dataset.print;
    root.innerHTML = '';
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
}

/* ───────────── طلبات العمل ───────────── */
function formSheets(): string[] {
  return tasks.filter((t) => formSel.has(t.id) && isPending(t)).sort(byNum).map((t) => sheetFor(t, formToday));
}

function renderForms(): void {
  const pend = tasks.filter(isPending).sort(byNum);
  $('#formPick').innerHTML = pend.length
    ? pend
        .map(
          (t) =>
            `<label class="check"><input type="checkbox" data-pick="${t.id}" ${formSel.has(t.id) ? 'checked' : ''}/> <span><b>${t.num}</b> — ${esc(t.text)}</span></label>`,
        )
        .join('')
    : '<p class="hint">لا توجد بنود غير منجزة.</p>';
  const sheets = formSheets();
  $('#formPrev').innerHTML = sheets.join('');
  const btn = $<HTMLButtonElement>('#formPrint');
  btn.textContent = `طباعة (${sheets.length} نموذج)`;
  btn.disabled = !sheets.length;
}

function openForms(ids?: string[]): void {
  formSel = new Set(ids ?? tasks.filter(isPending).map((t) => t.id));
  formToday = $<HTMLInputElement>('#formToday').checked;
  renderForms();
  dlg('formsDlg').showModal();
}

/* ───────────── الإعدادات والاتصال ───────────── */
function renderSettings(): void {
  const cfg = loadConfig();
  const fs = loadFormSettings();
  const mode = getMode();
  const user = cloud.session?.user;
  let cloudHTML = '';
  if (mode === 'cloud') {
    cloudHTML += `
    <div class="group">
      <label>رابط المشروع (Project URL)<input class="field" id="cfgUrl" placeholder="https://xxxx.supabase.co" value="${esc(cfg?.url ?? '')}" dir="ltr" /></label>
      <label>المفتاح العام (Publishable key)<input class="field" id="cfgKey" placeholder="sb_publishable_…" value="${esc(cfg?.key ?? '')}" dir="ltr" /></label>
      <p class="hint">استخدم المفتاح العام فقط. لا تضع service_role أو sb_secret هنا أبداً.</p>
      <div class="row-actions"><button class="btn" type="button" data-act="save-cfg">حفظ الاتصال</button></div>
    </div>`;
    if (cfg && !user) {
      cloudHTML += `
      <div class="group">
        <label>البريد الإلكتروني<input class="field" id="authEmail" type="email" autocomplete="username" dir="ltr" /></label>
        <label>كلمة المرور<input class="field" id="authPass" type="password" autocomplete="current-password" dir="ltr" /></label>
        <div class="row-actions"><button class="btn primary" type="button" data-act="login">دخول</button><button class="btn" type="button" data-act="signup">إنشاء حساب</button></div>
      </div>`;
    }
    if (user) {
      cloudHTML += `
      <div class="group">
        <p><b>${esc(user.email ?? user.id)}</b></p>
        ${
          cloud.workspaces.length
            ? `<label>مساحة العمل<select class="field" id="wsSelect">${cloud.workspaces
                .map((w) => `<option value="${w.id}" ${w.id === cloud.workspaceId ? 'selected' : ''}>${esc(w.name)} (${esc(w.role)})</option>`)
                .join('')}</select></label>`
            : '<p class="hint">لا توجد مساحة عمل مرتبطة بحسابك. أنشئ واحدة لتبدأ.</p>'
        }
        <div class="row-actions">
          <button class="btn" type="button" data-act="new-ws">إنشاء مساحة عمل</button>
          ${cloud.workspaces.length ? '<button class="btn" type="button" data-act="add-member">إضافة مستخدم برقم UUID</button>' : ''}
          <button class="btn danger" type="button" data-act="logout">تسجيل الخروج</button>
        </div>
      </div>`;
    }
    if (cloud.note) cloudHTML += `<p class="status ${cloud.noteKind}">${esc(cloud.note)}</p>`;
  }
  $('#settingsBody').innerHTML = `
    <div class="dlg-head"><h2>الإعدادات</h2><button class="btn ghost" type="button" data-act="close" data-dlg="settingsDlg">إغلاق</button></div>
    <h3>مكان حفظ البنود</h3>
    <div class="seg wide-seg" role="group">
      <button type="button" data-act="mode" data-v="local" aria-pressed="${mode === 'local'}">على هذا الجهاز</button>
      <button type="button" data-act="mode" data-v="cloud" aria-pressed="${mode === 'cloud'}">مزامنة بين الأجهزة (Supabase)</button>
    </div>
    ${cloudHTML}
    <h3>بيانات نموذج طلب العمل</h3>
    <div class="group">
      <label>القسم<input class="field" id="fsDept" value="${esc(fs.department)}" /></label>
      <label>المهندس الأول<input class="field" id="fsA" value="${esc(fs.engineerA)}" /></label>
      <label>المهندس الثاني<input class="field" id="fsB" value="${esc(fs.engineerB)}" /></label>
      <div class="row-actions"><button class="btn" type="button" data-act="save-fs">حفظ بيانات النموذج</button></div>
    </div>`;
}

function setNote(msg: string, kind: '' | 'ok' | 'err' = ''): void {
  cloud.note = msg;
  cloud.noteKind = kind;
  if (dlg('settingsDlg').open) renderSettings();
}

async function enterWorkspace(): Promise<void> {
  const uid = cloud.session!.user.id;
  cloud.workspaces = await listWorkspaces(cloud.sb!, uid);
  if (!cloud.workspaces.length) {
    cloud.workspaceId = null;
    attach(null);
    setNote('لا توجد مساحة عمل مرتبطة بحسابك. أنشئ مساحة عمل لتبدأ.');
    await reload();
    return;
  }
  const saved = getWorkspace(uid);
  cloud.workspaceId = cloud.workspaces.some((w) => w.id === saved) ? saved : cloud.workspaces[0].id;
  setWorkspace(uid, cloud.workspaceId!);
  attach(new CloudRepo(cloud.sb!, cloud.workspaceId!, uid));
  setNote('متصل ومتزامن', 'ok');
  await reload();
}

/** يبدأ التطبيق حسب الوضع المحفوظ. */
async function boot(): Promise<void> {
  if (getMode() === 'local') {
    attach(new LocalRepo());
    return reload();
  }
  const cfg = loadConfig();
  if (!cfg) {
    attach(null);
    setNote('أدخل بيانات مشروع Supabase مرة واحدة.');
    return reload();
  }
  try {
    cloud.sb = createCloudClient(cfg.url, cfg.key);
    cloud.session = await getSession(cloud.sb);
    if (cloud.session) await enterWorkspace();
    else {
      attach(null);
      setNote('سجّل الدخول لمتابعة المزامنة.');
      await reload();
    }
  } catch (e) {
    attach(null);
    setNote('تعذر الاتصال: ' + errMsg(e), 'err');
    await reload();
  }
}

async function authFlow(kind: 'login' | 'signup'): Promise<void> {
  if (!cloud.sb) return;
  const email = $<HTMLInputElement>('#authEmail').value.trim();
  const password = $<HTMLInputElement>('#authPass').value;
  if (!email || !password) return setNote('أدخل البريد وكلمة المرور.', 'err');
  try {
    if (kind === 'login') {
      const { data, error } = await cloud.sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      cloud.session = data.session;
    } else {
      const { data, error } = await cloud.sb.auth.signUp({ email, password });
      if (error) throw error;
      cloud.session = data.session;
      if (!data.session) return setNote('تم إنشاء الحساب. افتح رسالة التأكيد في بريدك ثم سجّل الدخول.', 'ok');
    }
    await enterWorkspace();
    renderSettings();
  } catch (e) {
    setNote(errMsg(e), 'err');
  }
}

/* ───────────── الأحداث ───────────── */
document.addEventListener('click', (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!el) {
    const menu = $<HTMLDetailsElement>('#exportMenu');
    if (menu.open && !(ev.target as HTMLElement).closest('#exportMenu')) menu.open = false;
    return;
  }
  const act = el.dataset.act!;
  const t = find(el.dataset.id);
  if (el.closest('.menu-pop')) $<HTMLDetailsElement>('#exportMenu').open = false;

  switch (act) {
    case 'filter':
      filter = el.dataset.v as Filter;
      openId = null;
      adding = false;
      renderSummary();
      return renderList();
    case 'toggle-open':
      openId = openId === el.dataset.id ? null : el.dataset.id!;
      adding = false;
      return renderList();
    case 'goto': {
      filter = 'all';
      query = '';
      $<HTMLInputElement>('#q').value = '';
      openId = el.dataset.id!;
      renderAll();
      return document.getElementById('e-' + openId)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    case 'toggle-status':
      return void (t && setStatus(t, t.status === 'done' ? 'pending' : 'done'));
    case 'form':
      return void (t && openForms([t.id]));
    case 'save':
      return void (t && saveEdit(t));
    case 'save-new':
      return void saveNew();
    case 'cancel-edit':
      openId = null;
      adding = false;
      return renderList();
    case 'delete':
      return void (t && deleteTask(t));
    case 'add':
      if (!repo) return toast('افتح سجلاً أولاً من الإعدادات');
      openId = null;
      adding = true;
      if (filter === 'done') filter = 'pending';
      renderSummary();
      return renderList();
    case 'open-forms':
      return openForms();
    case 'forms-all':
      formSel = new Set(tasks.filter(isPending).map((x) => x.id));
      return renderForms();
    case 'forms-none':
      formSel = new Set();
      return renderForms();
    case 'print-forms': {
      const sheets = formSheets();
      return void (sheets.length ? printHTML(sheets.join(''), 'forms') : toast('اختر بنداً واحداً على الأقل'));
    }
    case 'report':
      return void printHTML(reportHTML(tasks, el.dataset.mode as ReportMode), 'report');
    case 'csv':
      return exportCSV(tasks);
    case 'backup':
      return exportBackup(tasks);
    case 'restore':
      return $<HTMLInputElement>('#restoreFile').click();
    case 'close':
      return dlg(el.dataset.dlg!).close();
    case 'open-settings':
      renderSettings();
      return dlg('settingsDlg').showModal();
    case 'use-local':
      setMode('local');
      void boot();
      return;
    case 'mode':
      setMode(el.dataset.v as 'local' | 'cloud');
      cloud.note = '';
      void boot().then(renderSettings);
      return renderSettings();
    case 'save-cfg': {
      const url = $<HTMLInputElement>('#cfgUrl').value.trim().replace(/\/$/, '');
      const key = $<HTMLInputElement>('#cfgKey').value.trim();
      const bad = validateConfig(url, key);
      if (bad) return setNote(bad, 'err');
      saveConfig({ url, key });
      return void boot().then(renderSettings);
    }
    case 'login':
    case 'signup':
      return void authFlow(act);
    case 'logout':
      return void (async () => {
        await cloud.sb?.auth.signOut();
        cloud.session = null;
        cloud.workspaces = [];
        attach(null);
        setNote('تم تسجيل الخروج.');
        await reload();
      })();
    case 'new-ws':
      return openPrompt('إنشاء مساحة عمل', 'اكتب اسماً للمساحة المشتركة.', 'مثلاً: أعمال الصيانة', (name) =>
        void run(async () => {
          await createWorkspace(cloud.sb!, name);
          await enterWorkspace();
          renderSettings();
        }, 'تم إنشاء مساحة العمل'),
      );
    case 'add-member':
      return openPrompt('إضافة مستخدم', 'أدخل UUID لحساب المستخدم. يجب أن يكون الحساب مُنشأً مسبقاً.', 'User UUID', (uid) =>
        void run(() => addMember(cloud.sb!, cloud.workspaceId!, uid), 'تمت إضافة المستخدم'),
      );
    case 'save-fs':
      saveFormSettings({
        department: $<HTMLInputElement>('#fsDept').value.trim(),
        engineerA: $<HTMLInputElement>('#fsA').value.trim(),
        engineerB: $<HTMLInputElement>('#fsB').value.trim(),
      });
      return toast('تم حفظ بيانات النموذج');
  }
});

document.addEventListener('change', (ev) => {
  const el = ev.target as HTMLInputElement;
  if (el.id === 'wsSelect' && cloud.session) {
    cloud.workspaceId = el.value;
    setWorkspace(cloud.session.user.id, el.value);
    attach(new CloudRepo(cloud.sb!, el.value, cloud.session.user.id));
    void reload();
  } else if (el.dataset.pick) {
    el.checked ? formSel.add(el.dataset.pick) : formSel.delete(el.dataset.pick);
    renderForms();
  } else if (el.id === 'formToday') {
    formToday = el.checked;
    renderForms();
  } else if (el.id === 'sortBy') {
    sortBy = el.value as typeof sortBy;
    renderList();
  } else if (el.id === 'restoreFile') {
    const f = el.files?.[0];
    el.value = '';
    if (f) void restore(f);
  }
});

$('#q').addEventListener('input', (e) => {
  query = (e.target as HTMLInputElement).value;
  renderList();
});

async function restore(file: File): Promise<void> {
  if (!repo) return toast('افتح سجلاً أولاً');
  try {
    const items = await parseBackup(file);
    if (!confirm(`سيُستبدل السجل الحالي بـ ${items.length} بنداً من الملف. هل أخذت نسخة احتياطية؟`)) return;
    await repo.replaceAll(items);
    await reload();
    toast('تم الاسترجاع');
  } catch (e) {
    toast('فشل الاسترجاع: ' + errMsg(e));
  }
}

void boot();

// تثبيت كتطبيق وفتحه دون إنترنت (يعمل على https أو localhost فقط)
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
