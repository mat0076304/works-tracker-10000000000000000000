-- مخطط مرجعي لقاعدة بيانات Supabase التي يتوقعها البرنامج.
-- ⚠️ إن كان مشروعك الحالي يعمل مع النسخة القديمة فلديك هذه الجداول بالفعل: لا تنفّذ هذا الملف عليه.
-- استخدمه فقط لإنشاء مشروع Supabase جديد من الصفر (SQL Editor ← New query ← Run).

create extension if not exists "pgcrypto";

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member',
  primary key (workspace_id, user_id)
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  item_number integer not null,
  description text not null default '',
  note text not null default '',
  status text not null default 'غير مكتملة',   -- 'منجزة' أو 'غير مكتملة'
  sort_order integer,
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, item_number)
);

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;

drop trigger if exists tasks_touch on public.tasks;
create trigger tasks_touch before update on public.tasks
for each row execute function public.touch_updated_at();

create or replace function public.is_member(ws uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from workspace_members where workspace_id = ws and user_id = auth.uid())
$$;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.tasks enable row level security;

create policy "members read workspace" on public.workspaces for select using (public.is_member(id));
create policy "members read membership" on public.workspace_members for select using (user_id = auth.uid() or public.is_member(workspace_id));
create policy "members manage tasks" on public.tasks for all using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

create or replace function public.create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
  if auth.uid() is null then raise exception 'يلزم تسجيل الدخول'; end if;
  insert into workspaces(name) values (p_name) returning id into ws;
  insert into workspace_members(workspace_id, user_id, role) values (ws, auth.uid(), 'owner');
  return ws;
end $$;

create or replace function public.add_workspace_member(p_workspace_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from workspace_members where workspace_id = p_workspace_id and user_id = auth.uid() and role = 'owner') then
    raise exception 'فقط مالك المساحة يستطيع إضافة أعضاء';
  end if;
  insert into workspace_members(workspace_id, user_id, role) values (p_workspace_id, p_user_id, 'member')
  on conflict do nothing;
end $$;

-- المزامنة اللحظية بين الأجهزة
alter publication supabase_realtime add table public.tasks;
