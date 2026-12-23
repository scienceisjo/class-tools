-- 해누리중 디벗 공유보드 · 설치 SQL
-- 넣는 곳: 공유보드 전용 Supabase 프로젝트 (주소 hkivwnzccvgvrzfwsvlz) → SQL Editor
-- 순서: ① Authentication → Users 에서 선생님 계정을 하나 만들고 ② 이 SQL 을 실행한다. 두 번 실행해도 된다.
-- 선생님을 더 넣을 때: Users 에서 계정을 만든 뒤 select public.dbb_teacher_add('이메일');
-- 표는 모두 잠겨 있고, 학생은 입장 토큰으로, 선생님은 등록된 계정으로 함수만 부른다.

begin;

-- 다른 프로젝트에서 실행하면 아무것도 만들지 않고 여기서 멈춘다
do $$
begin
  if to_regclass('public.notice_admins') is not null or to_regclass('public.asi_rooms') is not null then
    raise exception '다른 앱이 쓰는 프로젝트입니다. 공유보드 전용 프로젝트(주소에 hkivwnzccvgvrzfwsvlz)에서 실행해 주세요.';
  end if;
end $$;

create table if not exists public.dbb_teachers (
  auth_id  uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);

create table if not exists public.dbb_rooms (
  id            uuid primary key default gen_random_uuid(),
  owner         uuid not null,
  code          text not null unique,
  title         text not null,
  class_label   text not null default '',
  link          text not null default '',
  status        text not null default 'open' check (status in ('open','locked','closed')),
  focus_student uuid,
  teacher_seen  timestamptz,
  created_at    timestamptz not null default now(),
  closed_at     timestamptz
);
create index if not exists dbb_rooms_owner on public.dbb_rooms (owner, created_at desc);

create table if not exists public.dbb_students (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references public.dbb_rooms(id) on delete cascade,
  no         text not null,
  name       text not null,
  token_hash text not null unique,
  share      text not null default 'none' check (share in ('none','on','off')),
  via        text not null default 'db' check (via in ('db','p2p')),
  ext        boolean not null default false,
  switches   integer not null default 0,
  last_seen  timestamptz not null default now(),
  joined_at  timestamptz not null default now(),
  unique (room_id, no)
);

-- 학생마다 「가장 최근 화면」 한 장만 둔다. 자주 덮어쓰는 표라 청소를 자주 돌린다.
create unlogged table if not exists public.dbb_frames (
  student_id uuid primary key references public.dbb_students(id) on delete cascade,
  seq        bigint not null default (extract(epoch from clock_timestamp()) * 1000)::bigint,
  at         timestamptz not null default now(),
  w          integer not null default 0,
  h          integer not null default 0,
  img        text not null
) with (
  autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 100,
  toast.autovacuum_vacuum_scale_factor = 0, toast.autovacuum_vacuum_threshold = 300
);
alter table public.dbb_frames alter column img set storage external;

create table if not exists public.dbb_signals (
  student_id uuid primary key references public.dbb_students(id) on delete cascade,
  sid        text not null,
  offer      text not null,
  answer     text,
  at         timestamptz not null default now()
);

create table if not exists public.dbb_events (
  id         bigint generated always as identity primary key,
  room_id    uuid not null references public.dbb_rooms(id) on delete cascade,
  student_id uuid not null references public.dbb_students(id) on delete cascade,
  kind       text not null,
  detail     text not null default '',
  at         timestamptz not null default now(),
  eid        text,
  unique (student_id, eid)
);
create index if not exists dbb_events_room on public.dbb_events (room_id, id);

create table if not exists public.dbb_shots (
  id         bigint generated always as identity primary key,
  room_id    uuid not null references public.dbb_rooms(id) on delete cascade,
  student_id uuid not null references public.dbb_students(id) on delete cascade,
  taken_at   timestamptz not null default now(),
  note       text not null default '',
  img        text not null
);
create index if not exists dbb_shots_room on public.dbb_shots (room_id, id);

alter table public.dbb_teachers enable row level security;
alter table public.dbb_rooms    enable row level security;
alter table public.dbb_students enable row level security;
alter table public.dbb_frames   enable row level security;
alter table public.dbb_signals  enable row level security;
alter table public.dbb_events   enable row level security;
alter table public.dbb_shots    enable row level security;
revoke all on public.dbb_teachers, public.dbb_rooms, public.dbb_students, public.dbb_frames,
              public.dbb_signals, public.dbb_events, public.dbb_shots
  from public, anon, authenticated;

-- ───────── 안에서만 쓰는 함수 ─────────

create or replace function public.dbb_hash(p text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(p, ''), 'UTF8')), 'hex')
$$;

-- 등록된 선생님 계정인지. 가입만 한 계정은 선생님이 아니다
create or replace function public.dbb_is_teacher() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.dbb_teachers a where a.auth_id = auth.uid())
$$;

-- 선생님 등록. SQL Editor 에서만 부를 수 있다
create or replace function public.dbb_teacher_add(p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select u.id into v_id from auth.users u where lower(u.email) = lower(trim(p_email));
  if v_id is null then return '그 이메일로 만든 계정이 없습니다. Authentication → Users 에서 먼저 만들어 주세요.'; end if;
  insert into public.dbb_teachers (auth_id) values (v_id) on conflict do nothing;
  return '선생님으로 등록했습니다.';
end $$;

-- 내가 만든 방인지. 아니면 오류
create or replace function public.dbb_own(p_room uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.dbb_is_teacher() or not exists (
    select 1 from public.dbb_rooms r where r.id = p_room and r.owner = auth.uid()
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
end $$;

-- ───────── 학생 ─────────

create or replace function public.dbb_room_info(p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('ok', true, 'title', r.title, 'class_label', r.class_label, 'status', r.status)
       from public.dbb_rooms r where r.code = p_code),
    jsonb_build_object('ok', false, 'reason', 'code'))
$$;

create or replace function public.dbb_join(p_code text, p_no text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r public.dbb_rooms; s public.dbb_students;
  v_no text := trim(coalesce(p_no, ''));
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if v_no !~ '^[0-9]{1,5}$' or char_length(v_name) not between 1 and 20 then
    return jsonb_build_object('ok', false, 'reason', 'input');
  end if;
  select * into r from public.dbb_rooms where code = p_code for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'code'); end if;
  if r.status = 'closed' then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;

  select * into s from public.dbb_students where room_id = r.id and no = v_no;
  if found then
    if s.name <> v_name then return jsonb_build_object('ok', false, 'reason', 'name'); end if;
    -- 같은 학번이 지금 연결돼 있으면 다른 기기에서 가로챌 수 없다
    if s.last_seen > now() - interval '15 seconds' then
      return jsonb_build_object('ok', false, 'reason', 'busy');
    end if;
    update public.dbb_students
       set token_hash = public.dbb_hash(v_token), share = 'none', via = 'db', last_seen = now()
     where id = s.id;
    delete from public.dbb_signals where student_id = s.id;
    insert into public.dbb_events (room_id, student_id, kind) values (r.id, s.id, 'rejoin');
  else
    if r.status = 'locked' then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;
    if (select count(*) from public.dbb_students where room_id = r.id) >= 60 then
      return jsonb_build_object('ok', false, 'reason', 'full');
    end if;
    insert into public.dbb_students (room_id, no, name, token_hash)
    values (r.id, v_no, v_name, public.dbb_hash(v_token)) returning * into s;
    insert into public.dbb_events (room_id, student_id, kind) values (r.id, s.id, 'join');
  end if;
  return jsonb_build_object('ok', true, 'token', v_token, 'no', s.no, 'name', s.name,
    'title', r.title, 'class_label', r.class_label, 'link', r.link);
end $$;

-- 학생 기기가 몇 초마다 부른다. 화면·기록을 올리고, 선생님 쪽 상태를 받아 간다
create or replace function public.dbb_tick(
  p_token text, p_share text default 'none', p_via text default 'db', p_ext boolean default false,
  p_frame jsonb default null, p_events jsonb default null,
  p_sid text default null, p_answer text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.dbb_students; r public.dbb_rooms; g public.dbb_signals;
  e jsonb; v_img text; v_kind text; v_n integer; v_sw integer := 0; v_gap integer;
begin
  select * into s from public.dbb_students where token_hash = public.dbb_hash(p_token) for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'token'); end if;
  select * into r from public.dbb_rooms where id = s.room_id;
  if r.status = 'closed' then
    return jsonb_build_object('ok', true, 'status', 'closed');
  end if;

  -- 신호가 비었던 시간은 학생 기기가 아니라 서버가 잰다
  v_gap := extract(epoch from now() - s.last_seen)::integer;
  if v_gap >= 20 then
    insert into public.dbb_events (room_id, student_id, kind, detail)
    values (r.id, s.id, 'gap', v_gap::text);
  end if;

  if jsonb_typeof(p_events) = 'array' then
    for e in select x from jsonb_array_elements(p_events) with ordinality t(x, i) where i <= 50 loop
      v_kind := e->>'kind';
      if v_kind in ('share_on','share_off','wrong_surface','switch','leave','ext') then
        insert into public.dbb_events (room_id, student_id, kind, detail, at, eid)
        values (r.id, s.id, v_kind, left(coalesce(e->>'detail', ''), 60),
                now() - make_interval(secs => least(greatest(coalesce((e->>'ago')::numeric, 0), 0), 3600)::double precision),
                left(e->>'eid', 40))
        on conflict (student_id, eid) do nothing;
        get diagnostics v_n = row_count;
        if v_kind = 'switch' then v_sw := v_sw + v_n; end if;
      end if;
    end loop;
  end if;

  update public.dbb_students
     set last_seen = now(), switches = switches + v_sw, ext = coalesce(p_ext, false),
         share = case when p_share in ('none','on','off') then p_share else share end,
         via   = case when p_via in ('db','p2p') then p_via else via end
   where id = s.id;

  v_img := p_frame->>'img';
  if v_img is not null and length(v_img) between 100 and 400000 and v_img ~ '^[A-Za-z0-9+/]+=*$' then
    insert into public.dbb_frames as f (student_id, w, h, img)
    values (s.id, coalesce((p_frame->>'w')::integer, 0), coalesce((p_frame->>'h')::integer, 0), v_img)
    on conflict (student_id) do update
      set seq = greatest(f.seq + 1, (extract(epoch from clock_timestamp()) * 1000)::bigint), at = now(), w = excluded.w, h = excluded.h, img = excluded.img;
  end if;

  if p_answer is not null and length(p_answer) < 20000 then
    update public.dbb_signals set answer = p_answer where student_id = s.id and sid = p_sid;
  end if;
  select * into g from public.dbb_signals where student_id = s.id and at > now() - interval '60 seconds';

  return jsonb_build_object('ok', true, 'status', r.status, 'link', r.link,
    'watch', coalesce(r.teacher_seen > now() - interval '20 seconds', false),
    'focus', coalesce(r.focus_student = s.id and r.teacher_seen > now() - interval '20 seconds', false),
    'sid', g.sid,
    'offer', case when g.sid is distinct from p_sid and g.answer is null then g.offer end);
end $$;

-- ───────── 선생님 ─────────

create or replace function public.dbb_rooms_mine() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.dbb_is_teacher() then
    return jsonb_build_object('ok', false, 'reason', 'not_teacher');
  end if;
  -- 30일 지난 방은 기록·저장한 화면까지 같이 지운다
  delete from public.dbb_rooms where owner = auth.uid() and created_at < now() - interval '30 days';
  return jsonb_build_object('ok', true, 'rooms', coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select r.id, r.code, r.title, r.class_label, r.link, r.status, r.created_at, r.closed_at,
             (select count(*) from public.dbb_students s where s.room_id = r.id) as students,
             (select count(*) from public.dbb_shots h where h.room_id = r.id) as shots
        from public.dbb_rooms r where r.owner = auth.uid()
    ) x), '[]'::jsonb));
end $$;

create or replace function public.dbb_room_create(p_title text, p_class text default '', p_link text default '')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_code text; v_id uuid; v_link text := trim(coalesce(p_link, ''));
begin
  if not public.dbb_is_teacher() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_title, ''))) not between 1 and 60 then
    return jsonb_build_object('ok', false, 'reason', 'title');
  end if;
  if v_link <> '' and (v_link !~* '^https?://' or length(v_link) > 1000) then
    return jsonb_build_object('ok', false, 'reason', 'link');
  end if;
  loop
    v_code := lpad((floor(random() * 900000) + 100000)::integer::text, 6, '0');
    exit when not exists (select 1 from public.dbb_rooms where code = v_code);
  end loop;
  insert into public.dbb_rooms (owner, code, title, class_label, link)
  values (auth.uid(), v_code, trim(p_title), left(trim(coalesce(p_class, '')), 20), v_link)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'code', v_code);
end $$;

create or replace function public.dbb_room_status(p_room uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.dbb_own(p_room);
  if p_status not in ('open','locked','closed') then return jsonb_build_object('ok', false); end if;
  update public.dbb_rooms
     set status = p_status, closed_at = case when p_status = 'closed' then now() end,
         focus_student = null
   where id = p_room;
  if p_status = 'closed' then
    delete from public.dbb_frames  where student_id in (select id from public.dbb_students where room_id = p_room);
    delete from public.dbb_signals where student_id in (select id from public.dbb_students where room_id = p_room);
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.dbb_room_delete(p_room uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.dbb_own(p_room);
  delete from public.dbb_rooms where id = p_room;
  return jsonb_build_object('ok', true);
end $$;

-- 대시보드가 몇 초마다 부른다. 이미 받은 화면은 다시 보내지 않는다
create or replace function public.dbb_poll(
  p_room uuid, p_known jsonb default '{}', p_focus uuid default null, p_after bigint default 0,
  p_offers jsonb default null, p_wait jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.dbb_rooms; o jsonb;
begin
  perform public.dbb_own(p_room);
  update public.dbb_rooms set teacher_seen = now(), focus_student = p_focus
   where id = p_room returning * into r;

  if jsonb_typeof(p_offers) = 'array' then
    for o in select x from jsonb_array_elements(p_offers) x loop
      insert into public.dbb_signals as g (student_id, sid, offer)
      select s.id, left(o->>'sid', 40), o->>'offer' from public.dbb_students s
       where s.id = (o->>'id')::uuid and s.room_id = p_room and length(o->>'offer') < 20000
      on conflict (student_id) do update
        set sid = excluded.sid, offer = excluded.offer, answer = null, at = now();
    end loop;
  end if;

  return jsonb_build_object('ok', true, 'status', r.status, 'now', now(),
    'students', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'no', s.no, 'name', s.name, 'share', s.share, 'via', s.via, 'ext', s.ext,
        'switches', s.switches, 'age', round(extract(epoch from now() - s.last_seen)::numeric, 1)))
      from public.dbb_students s where s.room_id = p_room), '[]'::jsonb),
    'frames', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.student_id, 'seq', f.seq, 'at', f.at, 'w', f.w, 'h', f.h, 'img', f.img))
      from public.dbb_frames f join public.dbb_students s on s.id = f.student_id
      where s.room_id = p_room
        and f.seq > coalesce((p_known->>(f.student_id::text))::bigint, 0)), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from (
        select e.id, e.student_id as sid, e.kind, e.detail, e.at
          from public.dbb_events e where e.room_id = p_room and e.id > coalesce(p_after, 0)
         order by e.id limit 1000) x), '[]'::jsonb),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('id', g.student_id, 'sid', g.sid, 'answer', g.answer))
      from public.dbb_signals g join public.dbb_students s on s.id = g.student_id
      where s.room_id = p_room and g.answer is not null
        and g.sid = p_wait->>(g.student_id::text)), '[]'::jsonb));
end $$;

-- 다른 기기로 다시 들어올 수 있게 지금 연결을 끊는다
create or replace function public.dbb_student_release(p_room uuid, p_student uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.dbb_own(p_room);
  update public.dbb_students
     set token_hash = public.dbb_hash(gen_random_uuid()::text), share = 'none', last_seen = now() - interval '1 minute'
   where id = p_student and room_id = p_room;
  return jsonb_build_object('ok', found);
end $$;

create or replace function public.dbb_student_remove(p_room uuid, p_student uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.dbb_own(p_room);
  delete from public.dbb_students where id = p_student and room_id = p_room;
  return jsonb_build_object('ok', found);
end $$;

create or replace function public.dbb_shot_save(
  p_room uuid, p_student uuid, p_img text, p_note text default '', p_at timestamptz default now()
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  perform public.dbb_own(p_room);
  if p_img is null or length(p_img) > 600000 or p_img !~ '^[A-Za-z0-9+/]+=*$' then
    return jsonb_build_object('ok', false, 'reason', 'img');
  end if;
  if (select count(*) from public.dbb_shots where room_id = p_room) >= 200 then
    return jsonb_build_object('ok', false, 'reason', 'full');
  end if;
  insert into public.dbb_shots (room_id, student_id, taken_at, note, img)
  select p_room, s.id, coalesce(p_at, now()), left(coalesce(p_note, ''), 200), p_img
    from public.dbb_students s where s.id = p_student and s.room_id = p_room
  returning id into v_id;
  return jsonb_build_object('ok', v_id is not null, 'id', v_id);
end $$;

create or replace function public.dbb_record(p_room uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.dbb_own(p_room);
  return jsonb_build_object('ok', true,
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'no', s.no, 'name', s.name,
        'switches', s.switches, 'joined_at', s.joined_at))
      from public.dbb_students s where s.room_id = p_room), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'sid', e.student_id,
        'kind', e.kind, 'detail', e.detail, 'at', e.at) order by e.at, e.id)
      from public.dbb_events e where e.room_id = p_room), '[]'::jsonb),
    'shots', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'sid', h.student_id,
        'at', h.taken_at, 'note', h.note, 'img', h.img) order by h.taken_at)
      from public.dbb_shots h where h.room_id = p_room), '[]'::jsonb));
end $$;

create or replace function public.dbb_shot_delete(p_room uuid, p_shot bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.dbb_own(p_room);
  delete from public.dbb_shots where id = p_shot and room_id = p_room;
  return jsonb_build_object('ok', found);
end $$;

-- ───────── 권한 ─────────
grant usage on schema public to anon, authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p
            join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'dbb\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('dbb_room_info', 'dbb_join', 'dbb_tick') then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    elsif f.proname not in ('dbb_hash', 'dbb_own', 'dbb_is_teacher', 'dbb_teacher_add') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- 처음 설치할 때 계정이 딱 하나면 그 계정을 선생님으로 등록한다
insert into public.dbb_teachers (auth_id)
select u.id from auth.users u
 where u.email_confirmed_at is not null
   and not exists (select 1 from public.dbb_teachers)
   and (select count(*) from auth.users) = 1;

commit;

notify pgrst, 'reload schema';

-- 설치 결과. 「선생님」이 1명 이상이면 바로 로그인할 수 있다
select
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname like 'dbb\_%' and c.relkind = 'r' and c.relrowsecurity) as "잠긴 표",
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'dbb\_%') as "함수",
  (select count(*) from public.dbb_teachers) as "선생님",
  case when exists (select 1 from public.dbb_teachers) then '설치 끝'
       when not exists (select 1 from auth.users) then 'Authentication → Users 에서 선생님 계정을 만든 뒤 이 SQL 을 한 번 더 실행'
       else '계정이 여러 개이거나 확인 전입니다. select public.dbb_teacher_add(''이메일''); 로 등록' end as "다음 할 일";
