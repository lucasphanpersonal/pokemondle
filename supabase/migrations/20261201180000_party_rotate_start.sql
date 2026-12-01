-- Party: the starting player rotates every round (Lucas, 2026-12-01: "the starting position should switch person every
-- time, cause otherwise someone always has more time").
--
-- Why: the first turn of a lap is the only one with a head start on the category (everyone after it hears the answers
-- already given), so a starter who keeps coming round again gets it more often. After a full lap with no failure, or one
-- whose last turn failed, the next round used to go back to the same starter (3 players: A starts, C finishes, A starts
-- again). Only mid-lap failures shifted it.
--
-- Now:
--   * party_rooms.round_starter is the player who started the current round (set in party__begin_round).
--   * Each new round starts with the next living player after the PREVIOUS ROUND'S STARTER in seat order (wrapping),
--     skipping players who are out, gone or unseated. That holds whatever happened in the lap: cleared, round over (a
--     failure), the pool running out, or someone going out. If the previous starter went out or left, their seat still
--     marks the place in the order.
--   * party_rooms.game_first_starter is the player who started round 1 of the last game. Play again: the next game's
--     round 1 is started by the player who joined after them (join order, wrapping, among those seated), and seats are
--     still shuffled for everyone else. The first game has a random seat 0 as before.
--   * party__begin_round(room, round, starter default null): round 1 of a game passes the starter, later rounds pass
--     null and it works the starter out. party__fail and party_apply_answer no longer pass one; party_start sets the
--     first one. Mid-lap turns still go to the next living player after whoever just played.
--   * Within a round every turn has the same timer (the tier and seconds are per category), so rotating the starter
--     evens out who gets the first, easiest pick.
-- party_start, party__fail and party_apply_answer keep their grants (create or replace); party__begin_round has none.

alter table public.party_rooms
  add column round_starter uuid,
  add column game_first_starter uuid,
  add column starts_at timestamptz;

-- ------------------------------------------------------------------ lead-in ----
-- Lucas, 2026-12-01: "I feel like the first person is starting with less time - there should be a countdown before the
-- game starts". The first turn of a game and of every new round gets a lead-in before its timer starts:
--   starts_at = now() + 3 s (+ a pause for the end-of-round moment the clients play), deadline = starts_at + seconds.
-- Clients show "3, 2, 1, Go!" until starts_at (server clock) and the turn timer runs from there. Mid-lap turns (the turn
-- passing on) have no lead-in: starts_at stays in the past. An answer that arrives before starts_at is REFUSED with
-- 'not_yet' (not held: the box is locked until Go on every client, so an early one is a race or a hand-made request).
-- The timeout and its 300 ms grace still work from the real deadline.
-- The pause covers the moment played over the card first (time's up 2.5 s, round cleared / over 1.5 s; moments.ts), so
-- the digits are not hidden behind it and the starter still gets a full 3, 2, 1.
-- party.lead_seconds (a session setting, which only a direct database session can set, never the API) overrides the whole
-- lead-in in seconds: the pgTAP tests set it to 0 because now() is fixed inside a transaction.
create function public.party__lead(p_pause interval default '0') returns interval
language sql stable set search_path = public, pg_temp
as $$
  select case
    when nullif(current_setting('party.lead_seconds', true), '') is not null
      then make_interval(secs => greatest(0, least(30, current_setting('party.lead_seconds', true)::numeric)))
    else interval '3 seconds' + coalesce(p_pause, interval '0')
  end
$$;
revoke all on function public.party__lead(interval) from public, anon, authenticated, service_role;

-- ----------------------------------------------------------------- helpers ----

-- p_pause is extra lead-in for a moment the clients play first (see above). The room must be locked by the caller.
drop function public.party__begin_round(uuid, int, uuid);
create function public.party__begin_round(p_room_id uuid, p_round int, p_starter uuid default null, p_pause interval default '0')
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
  v_start timestamptz := now() + public.party__lead(p_pause);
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

create or replace function public.party__fail(p_room_id uuid, p_player uuid) returns jsonb
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_room public.party_rooms;
  v_p public.party_players;
  v_event jsonb;
  v_round_over boolean;
begin
  select * into v_room from public.party_rooms where id = p_room_id;

  update public.party_players set
    lives = greatest(lives - 1, 0),
    is_out = lives <= 1
  where id = p_player
  returning * into v_p;

  update public.party_rooms set
    round_turns = case when p_player = any (round_turns) then round_turns else round_turns || p_player end,
    round_fails = round_fails + 1
  where id = p_room_id;

  -- A lap with a failure can't be cleared any more, so its result is settled now.
  update public.party_categories set result = 'failed'
  where room_id = p_room_id and game_no = v_room.game_no and deck_no = v_room.category_no;

  v_round_over := public.party__active_count(p_room_id) <= 1 or public.party__lap_done(p_room_id);
  v_event := jsonb_build_object(
    'kind', 'timeout', 'round', v_room.round, 'turn_no', v_room.turn_no, 'player_id', p_player,
    'lives', v_p.lives, 'out', v_p.is_out, 'deck_no', v_room.category_no, 'round_over', v_round_over,
    'said', coalesce((
      select jsonb_agg(a.pokemon_id order by a.id) from public.party_answers a
      where a.room_id = p_room_id and a.game_no = v_room.game_no and a.round = v_room.round
    ), '[]'::jsonb));

  if public.party__active_count(p_room_id) <= 1 then
    v_event := v_event || jsonb_build_object('over', true, 'winner_id', public.party__finish(p_room_id, v_event));
    return v_event;
  end if;

  if v_round_over then
    -- The next round starts with the next player after this round's starter, not the one who failed.
    perform public.party__begin_round(p_room_id, v_room.round + 1, null, interval '2.5 seconds');
  else
    -- The next player in order after the failed one (it is never them: they had their turn).
    perform public.party__next_turn(p_room_id, public.party__next_active(p_room_id, v_p.seat));
  end if;
  update public.party_rooms set last_event = v_event where id = p_room_id;
  return v_event;
end;
$$;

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

  if v_lap or v_exhausted then
    v_result := case when v_room.round_fails > 0 then 'round_over' else 'cleared' end;
    update public.party_categories set result = case when v_result = 'cleared' then 'cleared' else 'failed' end
    where room_id = p_room_id and game_no = v_room.game_no and deck_no = v_room.category_no;
    perform public.party__begin_round(p_room_id, v_room.round + 1, null, interval '1.5 seconds');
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

  select count(*) into v_count from public.party_players where room_id = p_room_id and gone_at is null;
  if v_count < 2 then return public.party__err('too_few_players'); end if;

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

-- The new helper has no grants (Supabase grants execute on new functions by default: take it back).
revoke all on function public.party__begin_round(uuid, int, uuid, interval) from public, anon, authenticated, service_role;
