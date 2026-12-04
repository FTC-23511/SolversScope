-- Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
--
-- Use of this source code is governed by a BSD
-- license that can be found in the LICENSE file
-- at the root directory of this project.
--
-- SolversScope leaderboard (Drive Sim matches). Run this once in the Supabase dashboard of server 0
-- (project hottufjhotvydzzfhqdg): SQL Editor -> New query -> paste -> Run. Safe to run again.
--
-- The app's publishable key is public, so the tables have row level security on and NO policies: nobody can read or
-- write them directly. Everything goes through the SECURITY DEFINER functions below, which check what they're sent.
-- A player is a random id + secret made by the app on that computer (only a hash of the secret is stored).

create table if not exists public.lb_players (
  id uuid primary key,
  secret_hash text not null,
  name text unique,                       -- null = "Unknown user"; unique = no two players with the exact same name
  created_at timestamptz not null default now(),
  last_match_at timestamptz,
  matches integer not null default 0,
  wins integer not null default 0,
  losses integer not null default 0,
  ties integer not null default 0,
  points integer not null default 0,      -- points contributed, all matches
  best_points integer not null default 0, -- most points contributed in one match
  alliance_points integer not null default 0,
  best_alliance integer not null default 0,
  hits integer not null default 0,
  shots integer not null default 0,
  tips integer not null default 0,        -- own alliance's HIVE TIPs
  parks integer not null default 0
);

create table if not exists public.lb_matches (
  player_id uuid not null references public.lb_players (id) on delete cascade,
  match_key text not null,
  at timestamptz not null default now(),
  primary key (player_id, match_key)
);
create index if not exists lb_matches_at on public.lb_matches (player_id, at);

alter table public.lb_players enable row level security;
alter table public.lb_matches enable row level security;
revoke all on public.lb_players from anon, authenticated;
revoke all on public.lb_matches from anon, authenticated;

-- The stats a leaderboard can be sorted by. Null = not on that board yet (rates need enough matches / shots).
create or replace function public.lb_stat_value(p public.lb_players, stat text)
returns numeric language sql immutable as $$
  select case stat
    when 'wins' then p.wins::numeric
    when 'matches' then p.matches::numeric
    when 'win_rate' then case when p.matches >= 5 then round(100.0 * p.wins / p.matches, 1) end
    when 'points' then p.points::numeric
    when 'avg_points' then case when p.matches >= 3 then round(p.points::numeric / p.matches, 1) end
    when 'best_points' then p.best_points::numeric
    when 'avg_alliance' then case when p.matches >= 3 then round(p.alliance_points::numeric / p.matches, 1) end
    when 'best_alliance' then p.best_alliance::numeric
    when 'hits' then p.hits::numeric
    when 'accuracy' then case when p.shots >= 20 then round(100.0 * p.hits / p.shots, 1) end
    when 'tips' then p.tips::numeric
    when 'parks' then p.parks::numeric
  end
$$;

-- The player for this id + secret (made on first use). Raises if the secret is wrong.
create or replace function public.lb_player(p_id uuid, p_secret text)
returns public.lb_players language plpgsql security definer set search_path = public as $$
declare
  h text := encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex');
  p public.lb_players;
begin
  if p_id is null or length(coalesce(p_secret, '')) < 16 or length(p_secret) > 128 then
    raise exception 'bad player';
  end if;
  insert into public.lb_players (id, secret_hash) values (p_id, h) on conflict (id) do nothing;
  select * into p from public.lb_players where id = p_id;
  if p.secret_hash <> h then raise exception 'bad player'; end if;
  return p;
end $$;

-- Register / change the username. 'ok', 'taken' (someone has exactly that name) or 'invalid'.
create or replace function public.lb_register(p_id uuid, p_secret text, p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare
  n text := btrim(coalesce(p_name, ''));
begin
  perform public.lb_player(p_id, p_secret);
  if n !~ '^[A-Za-z0-9 _.\-]{3,20}$' or lower(n) = 'unknown user' or n ~ '  ' then
    return 'invalid';
  end if;
  if exists (select 1 from public.lb_players where name = n and id <> p_id) then return 'taken'; end if;
  begin
    update public.lb_players set name = n where id = p_id;
  exception when unique_violation then
    return 'taken';
  end;
  return 'ok';
end $$;

-- Adds one finished match. 'ok', 'dup' (already counted), 'limit' (too many this hour) or 'invalid'.
create or replace function public.lb_submit(p_id uuid, p_secret text, p_key text, p_result jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  outcome text := p_result ->> 'outcome';
  pts integer;
  ally integer;
  h integer;
  s integer;
  t integer;
  pk integer;
begin
  perform public.lb_player(p_id, p_secret);
  if p_key is null or length(p_key) < 8 or length(p_key) > 80 or outcome not in ('W', 'L', 'T') then
    return 'invalid';
  end if;
  begin
    pts := (p_result ->> 'points')::integer;
    ally := (p_result ->> 'alliance')::integer;
    h := (p_result ->> 'hits')::integer;
    s := (p_result ->> 'shots')::integer;
    t := (p_result ->> 'tips')::integer;
    pk := (p_result ->> 'park')::integer;
  exception when others then
    return 'invalid';
  end;
  if pts is null or ally is null or h is null or s is null or t is null or pk is null
     or pts < 0 or ally < 0 or pts > ally or ally > 400 or h < 0 or s < h or s > 200 or t < 0 or t > 20
     or pk not in (0, 1) then
    return 'invalid';
  end if;
  if (select count(*) from public.lb_matches where player_id = p_id and at > now() - interval '1 hour') >= 45 then
    return 'limit';
  end if;
  begin
    insert into public.lb_matches (player_id, match_key) values (p_id, p_key);
  exception when unique_violation then
    return 'dup';
  end;
  update public.lb_players set
    matches = matches + 1,
    wins = wins + (outcome = 'W')::integer,
    losses = losses + (outcome = 'L')::integer,
    ties = ties + (outcome = 'T')::integer,
    points = points + pts,
    best_points = greatest(best_points, pts),
    alliance_points = alliance_points + ally,
    best_alliance = greatest(best_alliance, ally),
    hits = hits + h,
    shots = shots + s,
    tips = tips + t,
    parks = parks + pk,
    last_match_at = now()
  where id = p_id;
  return 'ok';
end $$;

-- One leaderboard: the top players for a stat (ties share a rank). `you` marks the asking player's row.
create or replace function public.lb_top(p_stat text, p_limit integer default 50, p_id uuid default null)
returns table (rank bigint, name text, value numeric, matches integer, you boolean)
language sql stable security definer set search_path = public as $$
  select rank() over (order by v.value desc), v.name, v.value, v.matches, v.id = p_id
  from (
    select p.id, p.name, public.lb_stat_value(p, p_stat) as value, p.matches
    from public.lb_players p where p.matches > 0
  ) v
  where v.value is not null
  order by v.value desc, v.matches desc, v.name nulls last
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- The asking player: name, totals, and for every stat its value, rank (1 = best) and how many players are ranked.
create or replace function public.lb_me(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.lb_players;
  stat text;
  mine numeric;
  ranks jsonb := '{}'::jsonb;
  better bigint;
  total bigint;
begin
  select * into me from public.lb_players where id = p_id;
  if me.id is null then return null; end if;
  foreach stat in array array['wins', 'matches', 'win_rate', 'points', 'avg_points', 'best_points', 'avg_alliance',
                              'best_alliance', 'hits', 'accuracy', 'tips', 'parks'] loop
    mine := public.lb_stat_value(me, stat);
    select count(*) filter (where public.lb_stat_value(p, stat) > mine),
           count(*) filter (where public.lb_stat_value(p, stat) is not null)
      into better, total
      from public.lb_players p where p.matches > 0;
    ranks := ranks || jsonb_build_object(stat, jsonb_build_object(
      'value', mine, 'rank', case when mine is null or me.matches = 0 then null else better + 1 end, 'of', total));
  end loop;
  return jsonb_build_object(
    'name', me.name, 'matches', me.matches, 'wins', me.wins, 'losses', me.losses, 'ties', me.ties,
    'points', me.points, 'best_points', me.best_points, 'alliance_points', me.alliance_points,
    'best_alliance', me.best_alliance, 'hits', me.hits, 'shots', me.shots, 'tips', me.tips, 'parks', me.parks,
    'players', (select count(*) from public.lb_players where matches > 0),
    'ranks', ranks);
end $$;

revoke all on function public.lb_player(uuid, text) from public, anon, authenticated;
grant execute on function public.lb_register(uuid, text, text) to anon, authenticated;
grant execute on function public.lb_submit(uuid, text, text, jsonb) to anon, authenticated;
grant execute on function public.lb_top(text, integer, uuid) to anon, authenticated;
grant execute on function public.lb_me(uuid) to anon, authenticated;
