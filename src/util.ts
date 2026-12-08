import type { Status } from './types';

const DONE_WORDS = ['done', 'منجز', 'منجزة', 'مكتمل', 'مكتملة', 'completed'];

export const isDone = (s: unknown): boolean =>
  DONE_WORDS.includes(String(s ?? '').trim().toLowerCase());

export const normStatus = (s: unknown): Status => (isDone(s) ? 'done' : 'pending');

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

export function fmtDate(value: string | Date | null | undefined): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('ar-JO', { year: 'numeric', month: 'short', day: 'numeric' }).format(d);
}

export function download(name: string, type: string, body: BlobPart): void {
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([body], { type }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T =>
  root.querySelector(sel) as T;
