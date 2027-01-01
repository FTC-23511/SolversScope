-- Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
--
-- Use of this source code is governed by an AGPL-3.0-or-later
-- license that can be found in the LICENSE file
-- at the root directory of this project.
--
-- SolversScope leaderboard (Drive Sim matches). Run this once in the Supabase dashboard of server 0
-- (project hottufjhotvydzzfhqdg): SQL Editor -> New query -> paste -> Run. Safe to run again.
--
-- The app's publishable key is public, so the tables have row level security on and NO policies: nobody can read or
-- write them directly. Everything goes through the SECURITY DEFINER functions below, which check what they're sent.
-- A player is a random id + secret made by the app on that computer (only a hash of the secret is stored).
-- Solo matches (only you and bots) and multiplayer matches (another person played) have separate stats and boards:
-- one lb_stats row per player per mode ('solo' / 'multi'). The totals still in lb_players are from before the split.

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

create index if not exists lb_players_created on public.lb_players (created_at);

create table if not exists public.lb_stats (
  player_id uuid not null references public.lb_players (id) on delete cascade,
  mode text not null check (mode in ('solo', 'multi')),
  last_match_at timestamptz,
  matches integer not null default 0,
  wins integer not null default 0,
  losses integer not null default 0,
  ties integer not null default 0,
  points integer not null default 0,
  best_points integer not null default 0,
  alliance_points integer not null default 0,
  best_alliance integer not null default 0,
  hits integer not null default 0,
  shots integer not null default 0,
  tips integer not null default 0,
  parks integer not null default 0,
  primary key (player_id, mode)
);
create index if not exists lb_stats_mode on public.lb_stats (mode);

-- Matches counted before the split carry over to the multiplayer board (once: a player who already has a row keeps it)
insert into public.lb_stats (player_id, mode, last_match_at, matches, wins, losses, ties, points, best_points,
                             alliance_points, best_alliance, hits, shots, tips, parks)
select id, 'multi', last_match_at, matches, wins, losses, ties, points, best_points, alliance_points, best_alliance,
       hits, shots, tips, parks
from public.lb_players where matches > 0
on conflict (player_id, mode) do nothing;

create table if not exists public.lb_matches (
  player_id uuid not null references public.lb_players (id) on delete cascade,
  match_key text not null,
  at timestamptz not null default now(),
  primary key (player_id, match_key)
);
create index if not exists lb_matches_at on public.lb_matches (player_id, at);

alter table public.lb_players enable row level security;
alter table public.lb_matches enable row level security;
alter table public.lb_stats enable row level security;
revoke all on public.lb_players from anon, authenticated;
revoke all on public.lb_matches from anon, authenticated;
revoke all on public.lb_stats from anon, authenticated;

-- The old one-board functions (their signatures changed: drop them so the new ones aren't ambiguous overloads)
drop function if exists public.lb_top(text, integer, uuid);
drop function if exists public.lb_me(uuid);
drop function if exists public.lb_stat_value(public.lb_players, text);

-- The stats a leaderboard can be sorted by. Null = not on that board yet (rates need enough matches / shots).
create or replace function public.lb_stat_value(p public.lb_stats, stat text)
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
  if not exists (select 1 from public.lb_players where id = p_id) then
    -- The key is public: cap new players at 300 an hour so a script can't fill the database with fake ones
    if (select count(*) from public.lb_players where created_at > now() - interval '1 hour') >= 300 then
      raise exception 'too many new players right now';
    end if;
    insert into public.lb_players (id, secret_hash) values (p_id, h) on conflict (id) do nothing;
  end if;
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
  m text := coalesce(p_result ->> 'mode', 'multi'); -- older apps don't send it
begin
  perform public.lb_player(p_id, p_secret);
  if p_key is null or length(p_key) < 8 or length(p_key) > 80 or outcome not in ('W', 'L', 'T')
     or m not in ('solo', 'multi') then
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
  insert into public.lb_stats as st (player_id, mode, last_match_at, matches, wins, losses, ties, points, best_points,
                                     alliance_points, best_alliance, hits, shots, tips, parks)
  values (p_id, m, now(), 1, (outcome = 'W')::integer, (outcome = 'L')::integer, (outcome = 'T')::integer, pts, pts,
          ally, ally, h, s, t, pk)
  on conflict (player_id, mode) do update set
    matches = st.matches + 1,
    wins = st.wins + excluded.wins,
    losses = st.losses + excluded.losses,
    ties = st.ties + excluded.ties,
    points = st.points + excluded.points,
    best_points = greatest(st.best_points, excluded.points),
    alliance_points = st.alliance_points + excluded.alliance_points,
    best_alliance = greatest(st.best_alliance, excluded.alliance_points),
    hits = st.hits + excluded.hits,
    shots = st.shots + excluded.shots,
    tips = st.tips + excluded.tips,
    parks = st.parks + excluded.parks,
    last_match_at = now();
  update public.lb_players set last_match_at = now() where id = p_id;
  return 'ok';
end $$;

-- One leaderboard (solo or multiplayer): the top players for a stat (ties share a rank). `you` marks the asking player.
create or replace function public.lb_top(p_stat text, p_limit integer default 50, p_id uuid default null,
                                         p_mode text default 'multi')
returns table (rank bigint, name text, value numeric, matches integer, you boolean)
language sql stable security definer set search_path = public as $$
  select rank() over (order by v.value desc), v.name, v.value, v.matches, v.id = p_id
  from (
    select p.id, p.name, public.lb_stat_value(st, p_stat) as value, st.matches
    from public.lb_stats st join public.lb_players p on p.id = st.player_id
    where st.mode = p_mode and st.matches > 0
  ) v
  where v.value is not null
  order by v.value desc, v.matches desc, v.name nulls last
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- The asking player on one board (solo or multiplayer): name, totals, and for every stat its value, rank (1 = best)
-- and how many players are ranked. Null for an unknown player; matches 0 before their first match on that board.
create or replace function public.lb_me(p_id uuid, p_mode text default 'multi')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  pl public.lb_players;
  me public.lb_stats;
  stat text;
  mine numeric;
  ranks jsonb := '{}'::jsonb;
  better bigint;
  total bigint;
begin
  select * into pl from public.lb_players where id = p_id;
  if pl.id is null then return null; end if;
  select * into me from public.lb_stats where player_id = p_id and mode = p_mode;
  if me.player_id is null then
    me.player_id := p_id;
    me.mode := p_mode;
    me.matches := 0; me.wins := 0; me.losses := 0; me.ties := 0; me.points := 0; me.best_points := 0;
    me.alliance_points := 0; me.best_alliance := 0; me.hits := 0; me.shots := 0; me.tips := 0; me.parks := 0;
  end if;
  foreach stat in array array['wins', 'matches', 'win_rate', 'points', 'avg_points', 'best_points', 'avg_alliance',
                              'best_alliance', 'hits', 'accuracy', 'tips', 'parks'] loop
    mine := public.lb_stat_value(me, stat);
    select count(*) filter (where public.lb_stat_value(st, stat) > mine),
           count(*) filter (where public.lb_stat_value(st, stat) is not null)
      into better, total
      from public.lb_stats st where st.mode = p_mode and st.matches > 0;
    ranks := ranks || jsonb_build_object(stat, jsonb_build_object(
      'value', mine, 'rank', case when mine is null or me.matches = 0 then null else better + 1 end, 'of', total));
  end loop;
  return jsonb_build_object(
    'name', pl.name, 'matches', me.matches, 'wins', me.wins, 'losses', me.losses, 'ties', me.ties,
    'points', me.points, 'best_points', me.best_points, 'alliance_points', me.alliance_points,
    'best_alliance', me.best_alliance, 'hits', me.hits, 'shots', me.shots, 'tips', me.tips, 'parks', me.parks,
    'players', (select count(*) from public.lb_stats where mode = p_mode and matches > 0),
    'ranks', ranks);
end $$;

revoke all on function public.lb_player(uuid, text) from public, anon, authenticated;
grant execute on function public.lb_register(uuid, text, text) to anon, authenticated;
grant execute on function public.lb_submit(uuid, text, text, jsonb) to anon, authenticated;
grant execute on function public.lb_top(text, integer, uuid, text) to anon, authenticated;
grant execute on function public.lb_me(uuid, text) to anon, authenticated;
