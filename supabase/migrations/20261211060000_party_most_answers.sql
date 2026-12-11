-- Party: when nobody is left standing, the win goes to whoever gave the most answers (Lucas, 2026-12-11: "if everyone
-- doesn't get the last round, maybe it should default to who answered the most as the winner").
--
-- Before: the last player left had to answer to win; running out of time on their last life left nobody and no winner.
-- Now party__finish, called with nobody living, picks among the seated players who are still in the room (gone players
-- can't win) the one with the most answers_given. A tie goes to whoever went out last (party_players.out_at, set when
-- a player runs out of lives), then to the lower seat. Nobody answered anything = still no winner. A solo game never has
-- a winner (party__solo). The event keeps its kind ('timeout' etc.); the client says the winner won on answers because
-- the game ended without a 'win' event.
--
-- party__fail is as in 20261203000000 apart from stamping out_at (and its comment). The trigger below clears out_at when
-- party_start resets is_out.

alter table public.party_players add column out_at timestamptz;

create function public.party__clear_out_at() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if not new.is_out then new.out_at := null; end if;
  return new;
end;
$$;
revoke all on function public.party__clear_out_at() from public, anon, authenticated, service_role;
create trigger party_players_clear_out_at before update of is_out on public.party_players
  for each row execute function public.party__clear_out_at();

create or replace function public.party__finish(p_room_id uuid, p_event jsonb) returns uuid
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_winner uuid;
begin
  select id into v_winner from public.party_players
  where room_id = p_room_id and seat is not null and not is_out and gone_at is null
  order by seat limit 1;

  if v_winner is null and not public.party__solo(p_room_id) then
    select id into v_winner from public.party_players
    where room_id = p_room_id and seat is not null and gone_at is null and answers_given > 0
    order by answers_given desc, out_at desc nulls last, seat limit 1;
  end if;

  update public.party_rooms set
    status = 'over',
    winner_id = v_winner,
    turn_player_id = null,
    deadline = null,
    turn_started_at = null,
    last_event = p_event || jsonb_build_object('over', true, 'winner_id', v_winner),
    last_activity = now()
  where id = p_room_id;
  return v_winner;
end;
$$;

-- as in 20261203000000, plus out_at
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
    is_out = lives <= 1,
    out_at = case when lives <= 1 then clock_timestamp() else out_at end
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

  -- The game ends here only when nobody is left: the last player standing ran out of time on their last life (the
  -- win then goes to whoever answered most, party__finish). With one player left the game goes on, and they must still give an answer to win (party_apply_answer).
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
