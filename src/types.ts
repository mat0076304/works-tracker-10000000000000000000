export type Status = 'pending' | 'done';

export interface Task {
  id: string;
  num: number;
  text: string;
  note: string;
  status: Status;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TaskInput {
  text: string;
  note: string;
  status: Status;
}

/** طبقة التخزين: نسخة محلية على الجهاز، أو نسخة سحابية عبر Supabase. */
export interface Repo {
  readonly kind: 'local' | 'cloud';
  list(): Promise<Task[]>;
  add(input: TaskInput): Promise<Task>;
  update(id: string, patch: Partial<TaskInput>): Promise<Task>;
  remove(id: string): Promise<void>;
  /** يستبدل كل البنود (للاسترجاع من نسخة احتياطية). */
  replaceAll(items: Array<Pick<Task, 'num' | 'text' | 'note' | 'status'>>): Promise<void>;
  /** إشعار عند تغيّر البيانات من جهاز آخر. */
  subscribe?(onChange: () => void): () => void;
}
