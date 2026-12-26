-- Device push tokens so a backgrounded partner phone can wake and pull.
-- Run this whole file in Supabase → SQL Editor. No CLI needed.
-- Safe to re-run.

create table if not exists public.household_push_tokens (
  user_id uuid not null references auth.users (id) on delete cascade,
  token text not null,
  platform text,
  updated_at timestamptz not null default now(),
  primary key (user_id, token)
);

create index if not exists idx_household_push_tokens_user
  on public.household_push_tokens (user_id);

alter table public.household_push_tokens enable row level security;

drop policy if exists "household_push_tokens_own" on public.household_push_tokens;
create policy "household_push_tokens_own" on public.household_push_tokens
  for all using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.household_push_tokens to authenticated;

-- Partner phones need the other member's token to send a silent wake.
-- Table RLS stays own-only; this RPC returns tokens only to household members.
create or replace function public.household_partner_push_tokens(p_household_id uuid)
returns table (token text)
language sql
stable
security definer
set search_path = public
as $$
  select t.token
  from public.household_push_tokens t
  inner join public.household_members m
    on m.user_id = t.user_id
  where m.household_id = p_household_id
    and t.user_id <> auth.uid()
    and p_household_id in (select public.user_household_ids());
$$;

revoke all on function public.household_partner_push_tokens(uuid) from public;
grant execute on function public.household_partner_push_tokens(uuid) to authenticated;

notify pgrst, 'reload schema';
