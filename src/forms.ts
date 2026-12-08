import type { Task } from './types';
import { esc } from './util';

/** مقاسات صورة النموذج الأصلية التي بُنيت عليها الإحداثيات. */
const FW = 2410;
const FH = 3438;
const FORM_URL = import.meta.env.BASE_URL + 'assets/work-order-form.jpg';

export interface FormSettings {
  department: string;
  engineerA: string;
  engineerB: string;
}

const DEFAULTS: FormSettings = {
  department: 'قسم التأهيل النفسي/ الكرامة',
  engineerA: 'م. معتز النمورة',
  engineerB: 'م. احمد زيد',
};
const KEY = 'worksTracker.form.v1';

export function loadFormSettings(): FormSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveFormSettings(s: FormSettings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}

const arDigits = (n: number) => Number(n).toLocaleString('ar-EG', { useGrouping: false });

function field(xr: number, y: number, w: number, text: string, size: number, cls = ''): string {
  return (
    `<div class="ff ${cls}" style="right:${((FW - xr) / FW) * 100}%;bottom:${((FH - y) / FH) * 100}%;` +
    `width:${(w / FW) * 100}%;font-size:${(size / FW) * 100}cqw">${esc(text)}</div>`
  );
}

/** نموذج طلب عمل واحد: صورة النموذج الفارغ + الحقول مكتوبة فوقها. */
export function sheetHTML(text: string, date: Date, s: FormSettings = loadFormSettings()): string {
  let h = `<div class="sheet"><img class="bg" src="${FORM_URL}" alt="">`;
  h += field(2130, 718, 420, new Intl.DateTimeFormat('ar-JO', { weekday: 'long' }).format(date), 56);
  h += field(678, 718, 90, arDigits(date.getDate()), 46, 'c');
  h += field(598, 718, 72, arDigits(date.getMonth() + 1), 46, 'c');
  h += field(2110, 1014, 1300, s.department, 56);
  if (text) {
    const n = text.length;
    const size = n <= 120 ? 58 : n <= 170 ? 50 : n <= 230 ? 44 : 38;
    h +=
      `<div class="ff task" style="right:${((FW - 2170) / FW) * 100}%;top:${((1234 - 0.35 * size) / FH) * 100}%;` +
      `width:${(1830 / FW) * 100}%;font-size:${(size / FW) * 100}cqw;line-height:${92 / size}">${esc(text)}</div>`;
  }
  h += field(1810, 1568, 1000, s.engineerA, 56);
  h += field(1770, 1652, 1000, s.engineerB, 56);
  h += field(1510, 1746, 1000, s.engineerA, 56);
  h += field(2200, 3092, 420, s.engineerB, 56);
  h += field(1530, 3082, 470, s.engineerA, 56);
  return h + '</div>';
}

/** تاريخ النموذج: تاريخ كتابة المهمة، أو اليوم إن طُلب ذلك. */
export function sheetFor(task: Task, useToday: boolean): string {
  const d = useToday || !task.createdAt ? new Date() : new Date(task.createdAt);
  return sheetHTML(task.text, d);
}

/** ينتظر تحميل صور النماذج قبل الطباعة. */
export async function imagesReady(root: HTMLElement): Promise<void> {
  const imgs = Array.from(root.querySelectorAll('img'));
  await Promise.all(
    imgs.map((img) => (img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = () => r(null); }))),
  );
}
