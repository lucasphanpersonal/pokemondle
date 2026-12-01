-- Party: the end of a round stays on screen longer before the next round's 3, 2, 1 (Lucas, 2026-12-01: "The timer
-- between rounds is kind of short (I'd like for the final answer to show for a few more seconds, at least, before going
-- to the next round)").
--
-- The pause the server adds before a new round's lead-in (migration 20261201180000) grows by 4 s:
--   * round cleared / round over (the lap ended with an answer, or the pool ran out): 1.5 s -> 5.5 s,
--   * time's up on the lap's last turn (the round ends with a failure, "Also fit" shows): 2.5 s -> 6.5 s,
-- so the next round's starts_at is now() + 3 s + that pause, and its deadline starts_at + the turn time as before.
-- A time's up mid-lap (the next player goes on in the same category) and the one that ends the game add no pause; they
-- are unchanged. The sweep and party_timeout only act past deadline + grace, and an answer before starts_at is still
-- refused (not_yet), so nothing can time out or be played during the longer pause.
--
-- party__moment_pause(kind) is now the one place the server's pauses live. The client's banners last exactly as long
-- (src/party/moments.ts CLEARED_MS / TIMEUP_ROUND_MS); src/party/roundPause.test.ts reads this function from the
-- newest migration that defines it and fails if the numbers drift apart.
-- party__fail and party_apply_answer are redefined only to call it (they are otherwise as in 20261201180000; no later
-- migration changed them) and keep their grants (create or replace).

-- 'round_end' (cleared / over) or 'timeout' (a time's up that ends the round). Anything else: no pause.
create function public.party__moment_pause(p_kind text) returns interval
language sql immutable set search_path = public, pg_temp
as $$
  select case p_kind
    when 'round_end' then interval '5.5 seconds'
    when 'timeout' then interval '6.5 seconds'
    else interval '0'
  end
$$;
revoke all on function public.party__moment_pause(text) from public, anon, authenticated, service_role;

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
