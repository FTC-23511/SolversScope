-- Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
--
-- Use of this source code is governed by an AGPL-3.0-or-later
-- license that can be found in the LICENSE file
-- at the root directory of this project.
--
-- SolversScope user + download counter. Run this once in the Supabase dashboard of server 0
-- (project hottufjhotvydzzfhqdg): SQL Editor -> New query -> paste -> Run. Safe to run again.
--
-- Users (the main number): dl_installs, one row per computer that opened an installed SolversScope (see below).
--
-- Raw downloads (extra): GitHub keeps a download_count for every file attached to a release, but a file's count is lost when
-- that file is deleted or replaced. So once an hour the database itself (pg_cron + pg_net, nothing has to be left
-- running anywhere) asks GitHub for the releases of FTC-23511/SolversScope and saves each installer file's
-- count by its GitHub asset id. A replaced installer is a new asset id, so the old file's downloads stay in the
-- total. One row per day in dl_daily keeps the history.
--
-- The app's only call is dl_register_install() (once per computer). `npm run downloads` reads everything through
-- dl_totals() (read-only). Tables have row level security on and NO policies: the publishable key can only call
-- those two functions.
--
-- GitHub allows 60 unauthenticated requests per hour per IP, and Supabase's IP is shared, so a fetch can be refused
-- now and then (the next hour retries; dl_totals() shows the last error). To avoid that, optionally store a GitHub
-- token with no scopes (public repo) here, in the SQL editor only:
--   insert into public.dl_config (id, github_token) values (1, 'github_pat_...')
--     on conflict (id) do update set github_token = excluded.github_token;

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.dl_config (
  id integer primary key default 1 check (id = 1),
  repo text not null default 'FTC-23511/SolversScope',
  github_token text
);
insert into public.dl_config (id) values (1) on conflict (id) do nothing;

-- One row per installer file GitHub has ever shown us (kept after the file is deleted from the release)
create table if not exists public.dl_assets (
  asset_id bigint primary key,
  release_tag text not null,
  asset_name text not null,
  platform text not null,                 -- 'Mac' / 'Windows' / 'Linux'
  download_count integer not null default 0, -- highest count seen (GitHub's count never goes down for a live file)
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

-- All-time totals, one row per day (the last fetch of that day)
create table if not exists public.dl_daily (
  day date primary key,
  total integer not null,
  mac integer not null,
  windows integer not null,
  linux integer not null,
  updated_at timestamptz not null default now()
);

-- GitHub requests sent by pg_net whose answers haven't been read yet
create table if not exists public.dl_pending (
  request_id bigint primary key,
  sent_at timestamptz not null default now()
);

create table if not exists public.dl_status (
  id integer primary key default 1 check (id = 1),
  last_ok timestamptz,
  last_error text,
  last_error_at timestamptz
);
insert into public.dl_status (id) values (1) on conflict (id) do nothing;

alter table public.dl_config enable row level security;
alter table public.dl_assets enable row level security;
alter table public.dl_daily enable row level security;
alter table public.dl_pending enable row level security;
alter table public.dl_status enable row level security;

-- Reads GitHub's answers to earlier requests, saves the counts, then sends a new request (answered within seconds;
-- read on the next run). Runs from pg_cron; not callable with the publishable key.
create or replace function public.dl_tick() returns void
language plpgsql security definer set search_path = public, extensions
as $$
declare
  r record;
  rel jsonb;
  a jsonb;
  cfg public.dl_config;
  hdrs jsonb;
  t integer; m integer; w integer; l integer;
begin
  for r in
    select p.request_id, h.status_code, h.content, h.error_msg
    from public.dl_pending p join net._http_response h on h.id = p.request_id
  loop
    if r.status_code = 200 and r.content is not null then
      for rel in select value from jsonb_array_elements(r.content::jsonb) loop
        for a in select value from jsonb_array_elements(coalesce(rel -> 'assets', '[]'::jsonb)) loop
          if (a ->> 'name') ~* '\.(dmg|exe|appimage|deb|rpm|zip|msi)$' then
            insert into public.dl_assets (asset_id, release_tag, asset_name, platform, download_count)
            values (
              (a ->> 'id')::bigint,
              rel ->> 'tag_name',
              a ->> 'name',
              case when (a ->> 'name') ~* '(\.dmg$|mac)' then 'Mac'
                   when (a ->> 'name') ~* '(\.exe$|\.msi$|win)' then 'Windows'
                   else 'Linux' end,
              coalesce((a ->> 'download_count')::integer, 0)
            )
            on conflict (asset_id) do update set
              release_tag = excluded.release_tag,
              asset_name = excluded.asset_name,
              download_count = greatest(public.dl_assets.download_count, excluded.download_count),
              last_seen = now();
          end if;
        end loop;
      end loop;
      update public.dl_status set last_ok = now() where id = 1;
    else
      update public.dl_status
        set last_error = coalesce(r.status_code::text, 'no answer') || ' ' || left(coalesce(r.error_msg, r.content, ''), 300),
            last_error_at = now()
        where id = 1;
    end if;
    delete from public.dl_pending where request_id = r.request_id;
  end loop;
  -- pg_net drops answers after a few hours: forget requests that never got one
  delete from public.dl_pending where sent_at < now() - interval '1 day';

  select coalesce(sum(download_count), 0),
         coalesce(sum(download_count) filter (where platform = 'Mac'), 0),
         coalesce(sum(download_count) filter (where platform = 'Windows'), 0),
         coalesce(sum(download_count) filter (where platform = 'Linux'), 0)
    into t, m, w, l from public.dl_assets;
  if t > 0 then
    insert into public.dl_daily (day, total, mac, windows, linux) values (current_date, t, m, w, l)
    on conflict (day) do update set total = excluded.total, mac = excluded.mac, windows = excluded.windows,
                                    linux = excluded.linux, updated_at = now();
  end if;

  select * into cfg from public.dl_config where id = 1;
  hdrs := jsonb_build_object('Accept', 'application/vnd.github+json', 'User-Agent', 'solversscope-downloads');
  if cfg.github_token is not null and cfg.github_token <> '' then
    hdrs := hdrs || jsonb_build_object('Authorization', 'Bearer ' || cfg.github_token);
  end if;
  insert into public.dl_pending (request_id)
  values (net.http_get(
    url := 'https://api.github.com/repos/' || cfg.repo || '/releases?per_page=100',
    headers := hdrs,
    timeout_milliseconds := 10000
  ));
end;
$$;
revoke all on function public.dl_tick() from public, anon, authenticated;

-- Users: each computer that opens an installed SolversScope for the first time sends one random id
-- (src/main/electron/installCount.ts). One row per id, so a person who downloads again isn't counted again.
create table if not exists public.dl_installs (
  install_id uuid primary key,
  platform text not null check (platform in ('mac', 'windows', 'linux')),
  version text not null,
  first_seen timestamptz not null default now()
);
create index if not exists dl_installs_first_seen on public.dl_installs (first_seen);
alter table public.dl_installs enable row level security;

create or replace function public.dl_register_install(p_id uuid, p_platform text, p_version text) returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if p_id is null or p_platform not in ('mac', 'windows', 'linux') or p_version is null
     or length(p_version) > 32 or p_version !~ '^[0-9A-Za-z.+-]+$' then
    raise exception 'bad install';
  end if;
  -- The key is public: cap new users at 300 an hour so a script can't pile up fake ones
  if (select count(*) from public.dl_installs where first_seen > now() - interval '1 hour') >= 300 then
    raise exception 'too many new installs right now';
  end if;
  insert into public.dl_installs (install_id, platform, version) values (p_id, p_platform, p_version)
  on conflict (install_id) do nothing;
  return true;
end;
$$;
revoke all on function public.dl_register_install(uuid, text, text) from public;
grant execute on function public.dl_register_install(uuid, text, text) to anon, authenticated;

-- Saved totals for `npm run downloads` (read-only, safe with the publishable key)
create or replace function public.dl_totals() returns jsonb
language sql security definer set search_path = public
as $$
  select jsonb_build_object(
    'users', (select count(*) from public.dl_installs),
    'users_by_platform', (select coalesce(jsonb_object_agg(platform, n), '{}'::jsonb)
                          from (select platform, count(*) n from public.dl_installs group by platform) p),
    'users_daily', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'new', n) order by day), '[]'::jsonb)
                    from (select first_seen::date as day, count(*) n from public.dl_installs
                          group by 1 order by 1 desc limit 60) u),
    'total', (select coalesce(sum(download_count), 0) from public.dl_assets),
    'by_platform', (select coalesce(jsonb_object_agg(platform, n), '{}'::jsonb)
                    from (select platform, sum(download_count) n from public.dl_assets group by platform) p),
    'files', (select coalesce(jsonb_agg(jsonb_build_object('release', release_tag, 'name', asset_name,
                                                           'downloads', download_count, 'last_seen', last_seen)
                                        order by first_seen), '[]'::jsonb)
              from public.dl_assets),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'total', total, 'mac', mac,
                                                           'windows', windows, 'linux', linux) order by day), '[]'::jsonb)
              from (select * from public.dl_daily order by day desc limit 60) d),
    'last_ok', (select last_ok from public.dl_status where id = 1),
    'last_error', (select last_error from public.dl_status where id = 1),
    'last_error_at', (select last_error_at from public.dl_status where id = 1)
  );
$$;
revoke all on function public.dl_totals() from public;
grant execute on function public.dl_totals() to anon, authenticated;

-- Every hour (minute 7). cron.schedule with an existing name replaces that job, so running this file again is safe.
select cron.schedule('solversscope-downloads', '7 * * * *', 'select public.dl_tick()');
-- Send the first request now, and read it on the next run
select public.dl_tick();
