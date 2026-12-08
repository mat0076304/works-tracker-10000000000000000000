import seed from './seed.json';
import type { Repo, Task, TaskInput } from './types';
import { normStatus } from './util';

const STORE = 'worksTracker.local.v2';

function read(): Task[] {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) return JSON.parse(raw) as Task[];
  } catch { /* تجاهل */ }
  const now = new Date().toISOString();
  const tasks = (seed as Array<{ num: number; text: string; note: string; status: string }>).map((s) => ({
    id: crypto.randomUUID(),
    num: s.num,
    text: s.text,
    note: s.note || '',
    status: normStatus(s.status),
    createdAt: now,
    updatedAt: now,
  }));
  write(tasks);
  return tasks;
}

function write(tasks: Task[]): void {
  localStorage.setItem(STORE, JSON.stringify(tasks));
}

export class LocalRepo implements Repo {
  readonly kind = 'local' as const;

  async list(): Promise<Task[]> {
    return read();
  }

  async add(input: TaskInput): Promise<Task> {
    const tasks = read();
    const now = new Date().toISOString();
    const task: Task = {
      id: crypto.randomUUID(),
      num: tasks.reduce((m, t) => Math.max(m, t.num), 0) + 1,
      ...input,
      createdAt: now,
      updatedAt: now,
    };
    write([...tasks, task]);
    return task;
  }

  async update(id: string, patch: Partial<TaskInput>): Promise<Task> {
    const tasks = read();
    const i = tasks.findIndex((t) => t.id === id);
    if (i < 0) throw new Error('البند غير موجود');
    tasks[i] = { ...tasks[i], ...patch, updatedAt: new Date().toISOString() };
    write(tasks);
    return tasks[i];
  }

  async remove(id: string): Promise<void> {
    write(read().filter((t) => t.id !== id));
  }

  async replaceAll(items: Array<Pick<Task, 'num' | 'text' | 'note' | 'status'>>): Promise<void> {
    const now = new Date().toISOString();
    write(items.map((x) => ({ ...x, id: crypto.randomUUID(), createdAt: now, updatedAt: now })));
  }
}
