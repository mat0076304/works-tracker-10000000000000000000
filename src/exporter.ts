import type { Task } from './types';
import { download, esc, fmtDate, normStatus } from './util';

const label = (t: Task) => (t.status === 'done' ? 'منجز' : 'غير منجز');
const byNum = (a: Task, b: Task) => a.num - b.num;

export function exportCSV(tasks: Task[]): void {
  const rows = [
    ['رقم البند', 'وصف العمل', 'الحالة', 'ملاحظات', 'آخر تحديث'],
    ...[...tasks].sort(byNum).map((t) => [t.num, t.text, label(t), t.note, fmtDate(t.updatedAt)]),
  ];
  const body = rows.map((r) => r.map((v) => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
  download('سجل الأعمال.csv', 'text/csv;charset=utf-8', '﻿' + body);
}

export function exportBackup(tasks: Task[]): void {
  const data = [...tasks].sort(byNum).map(({ num, text, note, status }) => ({ num, text, note, status }));
  download('نسخة احتياطية للأعمال.json', 'application/json', JSON.stringify(data, null, 2));
}

/** يقرأ ملف النسخة الاحتياطية ويتحقق منه. */
export async function parseBackup(file: File): Promise<Array<Pick<Task, 'num' | 'text' | 'note' | 'status'>>> {
  const arr = JSON.parse(await file.text());
  if (!Array.isArray(arr) || !arr.every((x) => typeof x?.num === 'number' && typeof x?.text === 'string')) {
    throw new Error('الملف ليس نسخة احتياطية صالحة');
  }
  return arr.map((x) => ({ num: x.num, text: x.text, note: x.note ?? '', status: normStatus(x.status) }));
}

export type ReportMode = 'pending' | 'done' | 'all';
const TITLES: Record<ReportMode, string> = {
  pending: 'الأعمال غير المنجزة',
  done: 'الأعمال المنجزة',
  all: 'السجل الكامل',
};

/** تقرير جدولي للطباعة أو الحفظ كـ PDF. */
export function reportHTML(tasks: Task[], mode: ReportMode): string {
  const rows = tasks
    .filter((t) => mode === 'all' || (mode === 'done' ? t.status === 'done' : t.status !== 'done'))
    .sort(byNum);
  const body = rows
    .map(
      (t) =>
        `<tr><td>${t.num}</td><td>${esc(t.text)}</td><td>${label(t)}</td><td>${esc(t.note)}</td><td>${esc(fmtDate(t.updatedAt))}</td></tr>`,
    )
    .join('');
  return (
    `<div class="rp"><h1>متابعة الأعمال — ${TITLES[mode]}</h1>` +
    `<p>تاريخ التقرير: ${new Date().toLocaleDateString('ar-JO')} · عدد البنود: ${rows.length}</p>` +
    `<table><thead><tr><th>الرقم</th><th>وصف العمل</th><th>الحالة</th><th>الملاحظات</th><th>آخر تحديث</th></tr></thead>` +
    `<tbody>${body}</tbody></table></div>`
  );
}
