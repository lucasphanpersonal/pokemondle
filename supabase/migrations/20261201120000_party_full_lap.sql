-- Party: a failed turn no longer ends the round (Lucas, 2026-12-01: "if someone fails the turn and loses a life, it
-- should still go all the way around on that turn till everyone has answered").
--
-- Before: running out of time cost a life, ended the round at once, and the failed player started a new category.
-- Now:
--   * Running out of time still costs a life (out at 0). The category stays and the round goes on: the turn passes to
--     the next living player with a fresh timer, in the same category.
--   * A round ends when every player who was alive at its start has had their turn in it (answered, or ran out of
--     time). A player who goes out or leaves mid-lap is skipped for the rest of it.
--   * Nobody failed in the lap: the round is cleared, as before (last_event kind 'cleared').
--     Somebody failed: the round is over without being cleared (kind 'round_over', or the timeout event itself carries
--     round_over = true when the last turn of the lap ran out). The category's result is 'failed'.
--   * Either way the next round deals the next category of the deck (every completed lap counts toward the tier ramp,
--     Lucas 2026-12-01: "the difficulty should always go up") and the next player in order starts it, not the failed one.
--   * The pool running out mid-lap still ends the round; one player left alive mid-lap still ends the game at once.
--
-- Two new room columns track the lap: round_turns (players who have had their turn this round) and round_fails (turns
-- that ran out this round). Both are public like the rest of the room row.
--
-- The timeout event gains turn_no (the turn that ran out, so two timeouts in one round are two moments) and round_over.
-- party_timeout, party__timeout_locked and party_sweep are unchanged: they call party__fail, and each timeout still
-- happens once (the next turn has a new deadline and turn_no) and only after deadline + 300 ms grace.

alter table public.party_rooms
  add column round_turns uuid[]   not null default '{}',
  add column round_fails smallint not null default 0;

-- ----------------------------------------------------------------- helpers ----

-- Starts round p_round with p_starter's turn, with an empty lap. The room must be locked by the caller.
create or replace function public.party__begin_round(p_room_id uuid, p_round int, p_starter uuid) returns void
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_game int;
  v_size int;
  v_deck_no int;
  v_seconds smallint;
begin
  select game_no into v_game from public.party_rooms where id = p_room_id;
  select count(*) into v_size from public.party_categories where room_id = p_room_id and game_no = v_game;
  v_deck_no := public.party__deck_no(v_size, p_round);
  select seconds into v_seconds from public.party_categories
  where room_id = p_room_id and game_no = v_game and deck_no = v_deck_no;

  update public.party_rooms set
    round = p_round,
    category_no = v_deck_no,
    turn_player_id = p_starter,
    turn_no = turn_no + 1,
    turn_seconds = v_seconds,
    turn_started_at = now(),
    deadline = now() + make_interval(secs => v_seconds),
    round_turns = '{}',
    round_fails = 0,
    last_activity = now()
  where id = p_room_id;
end;
$$;

-- True when every player still in the turn order has had their turn this round (round_turns). Players who went out or
-- left mid-lap are no longer in the turn order, so they never hold a lap up. The room must be locked by the caller.
create function public.party__lap_done(p_room_id uuid) returns boolean
language sql stable set search_path = public, pg_temp
as $$
  select not exists (
    select 1 from public.party_players p join public.party_rooms r on r.id = p.room_id
    where p.room_id = p_room_id and p.seat is not null and not p.is_out and p.gone_at is null
      and not (p.id = any (r.round_turns))
  )
$$;

-- p_player failed the current turn (time ran out, or they dropped/left on their turn): they lose a life (out at 0) and
-- their turn counts as taken. The game ends when one player (or none) is left. Otherwise, if that was the lap's last
-- turn, the round is over (not cleared) and the next player in order starts the next category; if not, the next
-- player in order takes a fresh turn in the same category. The room must be locked and playing.
-- Returns the timeout event: {kind: 'timeout', round, turn_no, player_id, lives, out, deck_no, said, round_over
-- [, over, winner_id]}.
create or replace function public.party__fail(p_room_id uuid, p_player uuid) returns jsonb
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_room public.party_rooms;
  v_p public.party_players;
  v_event jsonb;
  v_next uuid;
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

  -- The next player in order after the failed one (it is never them: they had their turn).
  v_next := public.party__next_active(p_room_id, v_p.seat);
  if v_round_over then
    perform public.party__begin_round(p_room_id, v_room.round + 1, v_next);
  else
    perform public.party__next_turn(p_room_id, v_next);
  end if;
  update public.party_rooms set last_event = v_event where id = p_room_id;
  return v_event;
end;
$$;

-- ----------------------------------------------------------------- answer ----
-- As 20261128130000_party_fast_replies.sql, with the full-lap rule: the answer counts as the player's turn, and the round
-- ends when the lap is done (everyone in the turn order has had a turn) or the pool ran out (p_pool_exhausted).
-- Returns {ok, result: 'passed' | 'cleared' | 'round_over', round, turn_player_id, deadline, turn_no, room, answer}.
-- 'round_over' = the round ended but somebody failed in it (last_event kind 'round_over').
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
  v_next uuid;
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
  v_next := public.party__next_active(p_room_id, v_me.seat);

  if v_lap or v_exhausted then
    v_result := case when v_room.round_fails > 0 then 'round_over' else 'cleared' end;
    update public.party_categories set result = case when v_result = 'cleared' then 'cleared' else 'failed' end
    where room_id = p_room_id and game_no = v_room.game_no and deck_no = v_room.category_no;
    perform public.party__begin_round(p_room_id, v_room.round + 1, v_next);
    update public.party_rooms set last_event = jsonb_build_object(
      'kind', v_result, 'round', v_room.round, 'player_id', v_me.id, 'deck_no', v_room.category_no,
      'exhausted', v_exhausted and not v_lap, 'fails', v_room.round_fails)
    where id = p_room_id;
  else
    v_result := 'passed';
    perform public.party__next_turn(p_room_id, v_next);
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

-- ----------------------------------------------------------------- grants ----
-- create or replace keeps existing grants (party_apply_answer: service_role; the helpers: none). The new helper gets
-- none: Supabase grants execute on new functions by default, so take it back.
revoke all on function public.party__lap_done(uuid) from public, anon, authenticated, service_role;
