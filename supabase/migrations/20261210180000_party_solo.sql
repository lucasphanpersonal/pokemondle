-- Party: solo play (Lucas, 2026-12-10: "add the ability to just have 1 player in the party mode, where you can just play
-- till you're out of lives").
--
-- A host alone in the lobby can now press Start. A game that starts with one seated player is a solo game
-- (party__solo: exactly one player has a seat; seats are only handed out by party_start, so a later joiner who watches
-- never changes it, and neither does the player leaving). In a solo game:
--   * every answer completes the lap (one player), so each answer is a new round and the tier rises with every one,
--     exactly as a cleared lap does with friends;
--   * the last-player-standing win (migration 20261203000000) never applies: one player left is the normal state, so a
--     valid answer is 'cleared' (never 'win') and the next category comes up;
--   * the gap before that next category is short: party__solo_lead() (2 s) from the answer to Go, with no 3, 2, 1
--     (src/party/moments.ts SOLO_CLEARED_MS shows the answer for exactly as long; roundPause.test.ts checks they match);
--   * running out of time costs a life as usual, with the usual time's up pause and 3, 2, 1 before the next category,
--     and on the last life the game is over with no winner (party__fail is unchanged): the game over screen shows how
--     far the player got (rounds, answers) instead of a winner.
-- A multiplayer game that drops to one player is NOT solo (more than one seat was handed out): the last one standing
-- must still answer to win, as before.
--
-- party_start is as in 20261201180000 apart from accepting one player; party_apply_answer as in 20261203000000 apart
-- from the solo branch; party__begin_round as in 20261201180000 apart from the optional p_lead. Grants are kept (create
-- or replace), and the redefined internal helper is revoked again.

-- ------------------------------------------------------------------ helpers ----

-- The room's current (or last) game was started by one player alone.
create function public.party__solo(p_room_id uuid) returns boolean
language sql stable set search_path = public, pg_temp
as $$
  select count(*) = 1 from public.party_players where room_id = p_room_id and seat is not null
$$;
revoke all on function public.party__solo(uuid) from public, anon, authenticated, service_role;

-- The whole gap from a solo answer to the next category's Go (no 3, 2, 1). party.lead_seconds (tests) still wins.
create function public.party__solo_lead() returns interval
language sql immutable set search_path = public, pg_temp
as $$
  select interval '2 seconds'
$$;
revoke all on function public.party__solo_lead() from public, anon, authenticated, service_role;

-- p_lead, when given, replaces the whole lead-in (3 s count + p_pause). Callers with four arguments are unchanged.
drop function public.party__begin_round(uuid, int, uuid, interval);
create function public.party__begin_round(
  p_room_id uuid, p_round int, p_starter uuid default null, p_pause interval default '0', p_lead interval default null
)
returns void
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_game int;
  v_size int;
  v_deck_no int;
  v_seconds smallint;
  v_seat int;
  v_starter uuid;
  v_start timestamptz := now() + case
    when p_lead is not null and nullif(current_setting('party.lead_seconds', true), '') is null then p_lead
    else public.party__lead(p_pause)
  end;
begin
  select game_no into v_game from public.party_rooms where id = p_room_id;
  if p_starter is null then
    -- The next living player after the previous round's starter, in seat order (wrapping), whatever happened in the
    -- lap. If that starter is out or gone, their seat still marks the place in the order.
    select p.seat into v_seat from public.party_rooms r join public.party_players p on p.id = r.round_starter
    where r.id = p_room_id;
    v_starter := public.party__next_active(p_room_id, coalesce(v_seat, -1));
  else
    v_starter := p_starter;
  end if;
  select count(*) into v_size from public.party_categories where room_id = p_room_id and game_no = v_game;
  v_deck_no := public.party__deck_no(v_size, p_round);
  select seconds into v_seconds from public.party_categories
  where room_id = p_room_id and game_no = v_game and deck_no = v_deck_no;

  update public.party_rooms set
    round = p_round,
    category_no = v_deck_no,
    turn_player_id = v_starter,
    round_starter = v_starter,
    turn_no = turn_no + 1,
    turn_seconds = v_seconds,
    starts_at = v_start,
    turn_started_at = v_start,
    deadline = v_start + make_interval(secs => v_seconds),
    round_turns = '{}',
    round_fails = 0,
    last_activity = now()
  where id = p_room_id;
end;
$$;
revoke all on function public.party__begin_round(uuid, int, uuid, interval, interval) from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ start ----
create or replace function public.party_start(p_room_id uuid, p_player_id uuid, p_token text, p_deck jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_room public.party_rooms;
  v_me public.party_players;
  v_game int;
  v_count int;
  v_starter uuid;
  v_first uuid;
  v_prev_at timestamptz;
begin
  select * into v_room from public.party_rooms where id = p_room_id for update;
  if not found then return public.party__err('no_room'); end if;
  v_me := public.party__auth(p_room_id, p_player_id, p_token);
  if v_me.id is null or v_me.gone_at is not null then return public.party__err('bad_token'); end if;
  if v_room.host_id is distinct from v_me.id then return public.party__err('not_host'); end if;
  if v_room.status <> 'lobby' then return public.party__err('not_lobby'); end if;
  if jsonb_typeof(p_deck) is distinct from 'array' or jsonb_array_length(p_deck) not between 1 and 200
     or exists (select 1 from jsonb_array_elements(p_deck) e where not public.party__valid_deck_entry(e)) then
    return public.party__err('bad_deck');
  end if;

  -- One player is a solo game (party__solo); the host is always present, so this only guards odd states.
  select count(*) into v_count from public.party_players where room_id = p_room_id and gone_at is null;
  if v_count < 1 then return public.party__err('too_few_players'); end if;

  v_game := v_room.game_no + 1;
  insert into public.party_categories (room_id, game_no, deck_no, parts, tier, pool, seconds)
  select p_room_id, v_game, n::int, e->'parts', e->>'tier', (e->>'pool')::int, (e->>'seconds')::smallint
  from jsonb_array_elements(p_deck) with ordinality as d(e, n);

  update public.party_players set seat = null, lives = v_room.lives, is_out = false, answers_given = 0
  where room_id = p_room_id;

  -- Who starts round 1: a first game starts with a random seat 0. Later games (play again) start with the player who
  -- joined after the previous game's first starter (join order, wrapping, among those seated), so the first turn,
  -- which is the one with the most time to think before the lap, doesn't keep landing on the same person.
  if v_room.game_first_starter is not null then
    select joined_at into v_prev_at from public.party_players where id = v_room.game_first_starter;
    select id into v_first from (
      select id, joined_at from public.party_players where room_id = p_room_id and gone_at is null
      order by joined_at, id limit 8
    ) c
    order by (c.joined_at < v_prev_at or (c.joined_at = v_prev_at and c.id <= v_room.game_first_starter)), c.joined_at, c.id
    limit 1;
  end if;
  with chosen as (
    select id from public.party_players where room_id = p_room_id and gone_at is null
    order by joined_at, id limit 8
  ), shuffled as (
    select id, (row_number() over (order by (id is distinct from v_first), random()) - 1)::smallint as s from chosen
  )
  update public.party_players p set seat = shuffled.s from shuffled where p.id = shuffled.id;

  select id into v_starter from public.party_players where room_id = p_room_id and seat = 0;
  update public.party_rooms set game_no = v_game, winner_id = null, game_first_starter = v_starter where id = p_room_id;
  perform public.party__begin_round(p_room_id, 1, v_starter);
  update public.party_rooms set status = 'playing', last_event = jsonb_build_object('kind', 'start', 'round', 1)
  where id = p_room_id;

  return jsonb_build_object('ok', true, 'game_no', v_game, 'players', least(v_count, 8));
end;
$$;

-- ----------------------------------------------------------------- answer ----
create or replace function public.party_apply_answer(
  p_room_id uuid, p_player_id uuid, p_token text, p_pokemon_id int, p_species int, p_pool_exhausted boolean default false
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_room public.party_rooms;
  v_me public.party_players;
  v_answer public.party_answers;
  v_result text;
  v_lap boolean;
  v_exhausted boolean := coalesce(p_pool_exhausted, false);
  v_solo boolean;
begin
  select * into v_room from public.party_rooms where id = p_room_id for update;
  if not found then return public.party__err('no_room'); end if;
  v_me := public.party__auth(p_room_id, p_player_id, p_token);
  if v_me.id is null then return public.party__err('bad_token'); end if;
  if v_room.status <> 'playing' then return public.party__err('not_playing'); end if;
  if v_room.turn_player_id is distinct from v_me.id then return public.party__err('not_your_turn'); end if;
  if v_room.starts_at is not null and now() + public.party__grace() < v_room.starts_at then
    return public.party__err('not_yet');
  end if;
  if now() > v_room.deadline + public.party__grace() then
    return public.party__err('too_late') || jsonb_build_object('timeout', public.party__fail(p_room_id, v_me.id));
  end if;
  if p_pokemon_id is null or p_pokemon_id not between 1 and 100000 or p_species is null or p_species not between 1 and 100000 then
    return public.party__err('bad_answer');
  end if;

  begin
    insert into public.party_answers (room_id, game_no, round, player_id, pokemon_id, species)
    values (p_room_id, v_room.game_no, v_room.round, v_me.id, p_pokemon_id, p_species)
    returning * into v_answer;
  exception when unique_violation then
    return public.party__err('already_used');
  end;
  update public.party_players set answers_given = answers_given + 1 where id = v_me.id;
  update public.party_rooms set
    round_turns = case when v_me.id = any (round_turns) then round_turns else round_turns || v_me.id end
  where id = p_room_id
  returning * into v_room;

  v_lap := public.party__lap_done(p_room_id);
  v_solo := public.party__solo(p_room_id);

  if v_lap or v_exhausted then
    v_result := case when v_room.round_fails > 0 then 'round_over' else 'cleared' end;
    update public.party_categories set result = case when v_result = 'cleared' then 'cleared' else 'failed' end
    where room_id = p_room_id and game_no = v_room.game_no and deck_no = v_room.category_no;
  end if;

  if v_solo then
    -- Solo: every answer ends the lap. The next (harder) category comes up after the short solo lead, no 3, 2, 1.
    perform public.party__begin_round(p_room_id, v_room.round + 1, null, interval '0', public.party__solo_lead());
    update public.party_rooms set last_event = jsonb_build_object(
      'kind', v_result, 'round', v_room.round, 'player_id', v_me.id, 'deck_no', v_room.category_no,
      'exhausted', false, 'fails', v_room.round_fails, 'solo', true)
    where id = p_room_id;
  elsif public.party__active_count(p_room_id) = 1 then
    -- The last player standing answered: they win. (With one player left, every answer completes the lap.)
    perform public.party__finish(p_room_id, jsonb_build_object(
      'kind', 'win', 'round', v_room.round, 'player_id', v_me.id, 'pokemon_id', p_pokemon_id, 'deck_no', v_room.category_no,
      'cleared', v_result = 'cleared'));
    v_result := 'win';
  elsif v_lap or v_exhausted then
    perform public.party__begin_round(p_room_id, v_room.round + 1, null, public.party__moment_pause('round_end'));
    update public.party_rooms set last_event = jsonb_build_object(
      'kind', v_result, 'round', v_room.round, 'player_id', v_me.id, 'deck_no', v_room.category_no,
      'exhausted', v_exhausted and not v_lap, 'fails', v_room.round_fails)
    where id = p_room_id;
  else
    v_result := 'passed';
    perform public.party__next_turn(p_room_id, public.party__next_active(p_room_id, v_me.seat));
    update public.party_rooms set last_event = jsonb_build_object(
      'kind', 'answer', 'round', v_room.round, 'player_id', v_me.id, 'pokemon_id', p_pokemon_id)
    where id = p_room_id;
  end if;

  select * into v_room from public.party_rooms where id = p_room_id;
  return jsonb_build_object('ok', true, 'result', v_result, 'round', v_room.round,
    'turn_player_id', v_room.turn_player_id, 'deadline', v_room.deadline, 'turn_no', v_room.turn_no,
    'room', to_jsonb(v_room), 'answer', to_jsonb(v_answer));
end;
$$;
