create extension if not exists pgcrypto;

create table if not exists public.stranger_queue (
  token text primary key,
  status text not null default 'waiting' check (status in ('waiting', 'matched', 'left')),
  room_id text,
  peer_token text,
  updated_at timestamptz not null default now()
);

create index if not exists stranger_queue_waiting_idx
  on public.stranger_queue (status, updated_at);

alter table public.stranger_queue enable row level security;

create or replace function public.join_stranger_queue(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  waiting_row public.stranger_queue%rowtype;
  room text;
begin
  if p_token is null or length(p_token) < 16 then
    return jsonb_build_object('status', 'invalid');
  end if;

  perform pg_advisory_xact_lock(hashtext('sirajganj-stranger-match'));

  delete from public.stranger_queue
  where status = 'waiting' and updated_at < now() - interval '90 seconds';

  select * into waiting_row
  from public.stranger_queue
  where status = 'waiting'
    and token <> p_token
  order by updated_at
  limit 1
  for update skip locked;

  if waiting_row.token is not null then
    room := 'room-' || replace(gen_random_uuid()::text, '-', '');

    update public.stranger_queue
    set status = 'matched', room_id = room, peer_token = p_token, updated_at = now()
    where token = waiting_row.token;

    insert into public.stranger_queue (token, status, room_id, peer_token, updated_at)
    values (p_token, 'matched', room, waiting_row.token, now())
    on conflict (token) do update
    set status = 'matched', room_id = room, peer_token = waiting_row.token, updated_at = now();

    return jsonb_build_object(
      'status', 'matched',
      'room_id', room,
      'peer_token', waiting_row.token
    );
  end if;

  insert into public.stranger_queue (token, status, updated_at)
  values (p_token, 'waiting', now())
  on conflict (token) do update
  set status = 'waiting', room_id = null, peer_token = null, updated_at = now();

  return jsonb_build_object('status', 'waiting');
end;
$$;

create or replace function public.check_stranger_match(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  row public.stranger_queue%rowtype;
begin
  select * into row
  from public.stranger_queue
  where token = p_token;

  if row.status = 'matched' then
    return jsonb_build_object(
      'status', 'matched',
      'room_id', row.room_id,
      'peer_token', row.peer_token
    );
  end if;

  return jsonb_build_object('status', 'waiting');
end;
$$;

create or replace function public.leave_stranger_queue(p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  peer text;
begin
  select peer_token into peer
  from public.stranger_queue
  where token = p_token;

  delete from public.stranger_queue where token = p_token;
  delete from public.stranger_queue where token = peer;
end;
$$;

create or replace function public.heartbeat_stranger(p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.stranger_queue
  set updated_at = now()
  where token = p_token;
end;
$$;

revoke all on function public.join_stranger_queue(text) from public;
revoke all on function public.check_stranger_match(text) from public;
revoke all on function public.leave_stranger_queue(text) from public;
revoke all on function public.heartbeat_stranger(text) from public;

grant execute on function public.join_stranger_queue(text) to anon, authenticated;
grant execute on function public.check_stranger_match(text) to anon, authenticated;
grant execute on function public.leave_stranger_queue(text) to anon, authenticated;
grant execute on function public.heartbeat_stranger(text) to anon, authenticated;
