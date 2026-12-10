-- Party: the last player standing must still answer to win (Lucas, 2026-12-03: "I want the last player to still have to
-- answer even if everyone else has lost").
--
-- Before, the game ended the moment only one player was left in the turn order (the others out of lives, or gone), and
-- that player won without playing. Now the game goes on with the normal rules:
--   * the last player standing takes their turn (in the same category if they hadn't played in this lap yet, else in
--     the next round's new category, after the usual pause and lead-in),
--   * a valid answer wins: the game is over with them as winner_id, and last_event is
--     {"kind":"win","round","player_id","pokemon_id","deck_no","cleared","over":true,"winner_id"} (the category is marked
--     cleared / failed exactly as a completed lap would be; "cleared" says which),
--   * running out of time costs a life as usual and a new round (harder category) comes; on their last life the game
--     ends with nobody left and no winner (winner_id null, "No winner this time.").
-- A player leaving when it isn't their turn no longer ends the game either: the one left is on turn and must answer.
--
-- party__fail and party_apply_answer are as in 20261201220000 apart from that; party__remove_from_order as in
-- 20261127200000 apart from that. All keep their grants (create or replace).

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

  v_round_over := public.party__active_count(p_room_id) = 0 or public.party__lap_done(p_room_id);
  v_event := jsonb_build_object(
    'kind', 'timeout', 'round', v_room.round, 'turn_no', v_room.turn_no, 'player_id', p_player,
    'lives', v_p.lives, 'out', v_p.is_out, 'deck_no', v_room.category_no, 'round_over', v_round_over,
    'said', coalesce((
      select jsonb_agg(a.pokemon_id order by a.id) from public.party_answers a
      where a.room_id = p_room_id and a.game_no = v_room.game_no and a.round = v_room.round
    ), '[]'::jsonb));

  -- The game ends here only when nobody is left: the last player standing ran out of time on their last life (no
  -- winner). With one player left the game goes on, and they must still give an answer to win (party_apply_answer).
  if public.party__active_count(p_room_id) = 0 then
    v_event := v_event || jsonb_build_object('over', true, 'winner_id', public.party__finish(p_room_id, v_event));
    return v_event;
  end if;

  if v_round_over then
    -- The next round starts with the next player after this round's starter, not the one who failed.
    perform public.party__begin_round(p_room_id, v_room.round + 1, null, public.party__moment_pause('timeout'));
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
  end if;

  if public.party__active_count(p_room_id) = 1 then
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

create or replace function public.party__remove_from_order(p_room_id uuid, p_player uuid, p_reason text) returns void
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_room public.party_rooms;
  v_p public.party_players;
  v_event jsonb;
begin
  select * into v_room from public.party_rooms where id = p_room_id;
  select * into v_p from public.party_players where id = p_player and room_id = p_room_id;
  if not found or v_p.gone_at is not null then
    return;
  end if;

  update public.party_players set gone_at = now(), gone_reason = p_reason where id = p_player;

  if v_room.status = 'playing' and v_p.seat is not null and not v_p.is_out then
    if v_room.turn_player_id = p_player then
      perform public.party__fail(p_room_id, p_player);
    else
      v_event := jsonb_build_object('kind', 'gone', 'round', v_room.round, 'player_id', p_player, 'reason', p_reason);
      -- Even with one player left the game goes on: they are on turn (the leaver wasn't) and must answer to win.
      update public.party_rooms set last_event = v_event, last_activity = now() where id = p_room_id;
    end if;
  end if;

  perform public.party__pass_host(p_room_id);
end;
$$;
