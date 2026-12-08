import { createClient, type SupabaseClient, type Session } from '@supabase/supabase-js';
import type { Repo, Task, TaskInput } from './types';
import { isDone, normStatus } from './util';
import seed from './seed.json';

// قيم الحالة كما هي مخزنة في قاعدة البيانات الحالية (للتوافق مع البيانات القديمة).
const dbStatus = (s: 'pending' | 'done') => (s === 'done' ? 'منجزة' : 'غير مكتملة');

interface Row {
  id: string;
  item_number: number;
  description: string | null;
  note: string | null;
  status: string | null;
  created_at: string | null;
  updated_at: string | null;
}

const toTask = (r: Row): Task => ({
  id: r.id,
  num: r.item_number,
  text: r.description ?? '',
  note: r.note ?? '',
  status: isDone(r.status) ? 'done' : 'pending',
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface Workspace {
  id: string;
  name: string;
  role: string;
}

export function createCloudClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    realtime: { params: { eventsPerSecond: 10 } },
  });
}

export async function getSession(sb: SupabaseClient): Promise<Session | null> {
  const { data } = await sb.auth.getSession();
  return data.session;
}

export async function listWorkspaces(sb: SupabaseClient, userId: string): Promise<Workspace[]> {
  const { data, error } = await sb
    .from('workspace_members')
    .select('workspace_id, role, workspaces(id, name)')
    .eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map((x: any) => ({
    id: x.workspace_id as string,
    name: (x.workspaces?.name as string) || 'مساحة عمل',
    role: x.role as string,
  }));
}

export async function createWorkspace(sb: SupabaseClient, name: string): Promise<void> {
  const { error } = await sb.rpc('create_workspace', { p_name: name });
  if (error) throw error;
}

export async function addMember(sb: SupabaseClient, workspaceId: string, userId: string): Promise<void> {
  const { error } = await sb.rpc('add_workspace_member', { p_workspace_id: workspaceId, p_user_id: userId });
  if (error) throw error;
}

export class CloudRepo implements Repo {
  readonly kind = 'cloud' as const;

  constructor(
    private sb: SupabaseClient,
    private workspaceId: string,
    private userId: string,
  ) {}

  async list(): Promise<Task[]> {
    const { data, error } = await this.sb
      .from('tasks')
      .select('*')
      .eq('workspace_id', this.workspaceId)
      .order('sort_order', { ascending: true })
      .order('item_number', { ascending: true });
    if (error) throw error;
    if (!data || data.length === 0) {
      await this.importSeed();
      return this.list();
    }
    return (data as Row[]).map(toTask);
  }

  /** مساحة عمل جديدة فارغة تُملأ بالبنود الأصلية مرة واحدة. */
  private async importSeed(): Promise<void> {
    await this.insertRows(seed as Array<{ num: number; text: string; note: string; status: string }>);
  }

  private async insertRows(items: Array<{ num: number; text: string; note?: string; status: string }>): Promise<void> {
    const rows = items.map((x) => ({
      workspace_id: this.workspaceId,
      item_number: x.num,
      description: x.text,
      note: x.note || '',
      status: dbStatus(normStatus(x.status)),
      sort_order: x.num,
      created_by: this.userId,
      updated_by: this.userId,
    }));
    const { error } = await this.sb.from('tasks').insert(rows);
    if (error) throw error;
  }

  async add(input: TaskInput): Promise<Task> {
    const { data: last } = await this.sb
      .from('tasks')
      .select('item_number')
      .eq('workspace_id', this.workspaceId)
      .order('item_number', { ascending: false })
      .limit(1);
    const num = ((last?.[0] as { item_number: number } | undefined)?.item_number ?? 0) + 1;
    const { data, error } = await this.sb
      .from('tasks')
      .insert({
        workspace_id: this.workspaceId,
        item_number: num,
        description: input.text,
        note: input.note,
        status: dbStatus(input.status),
        sort_order: num,
        created_by: this.userId,
        updated_by: this.userId,
      })
      .select()
      .single();
    if (error) throw error;
    return toTask(data as Row);
  }

  async update(id: string, patch: Partial<TaskInput>): Promise<Task> {
    const upd: Record<string, unknown> = { updated_by: this.userId };
    if (patch.text !== undefined) upd.description = patch.text;
    if (patch.note !== undefined) upd.note = patch.note;
    if (patch.status !== undefined) upd.status = dbStatus(patch.status);
    const { data, error } = await this.sb
      .from('tasks')
      .update(upd)
      .eq('id', id)
      .eq('workspace_id', this.workspaceId)
      .select()
      .single();
    if (error) throw error;
    return toTask(data as Row);
  }

  async remove(id: string): Promise<void> {
    const { error } = await this.sb.from('tasks').delete().eq('id', id).eq('workspace_id', this.workspaceId);
    if (error) throw error;
  }

  async replaceAll(items: Array<Pick<Task, 'num' | 'text' | 'note' | 'status'>>): Promise<void> {
    const { error } = await this.sb.from('tasks').delete().eq('workspace_id', this.workspaceId);
    if (error) throw error;
    await this.insertRows(items);
  }

  subscribe(onChange: () => void): () => void {
    const channel = this.sb
      .channel('tasks-' + this.workspaceId)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', filter: 'workspace_id=eq.' + this.workspaceId },
        () => onChange(),
      )
      .subscribe();
    return () => {
      void this.sb.removeChannel(channel);
    };
  }
}
