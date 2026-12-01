-- Party: everyone sees a wrong guess live (Lucas, 2026-12-01: "I think it should show when people make wrong guesses
-- too", then "Not in the side thing, just when they guess it can show in real time").
--
-- Display only: a wrong guess still costs nothing but time. Nothing here touches lives, turns, deadlines, answers,
-- last_event or last_activity, so the game plays exactly as before.
--
--   * party_misses: one row per wrong guess the room is shown. Public read (select-only RLS, like party_answers) and
--     in the Realtime publication, so every player and spectator gets the INSERT live and flashes it at the turn area.
--     Clients only use live inserts; they never read old rows, and rows go with the room (idle clean-up cascade). Rows
--     are never deleted during play, for the same reason as party_answers (Realtime deletes under RLS can't be
--     filtered by room).
--   * party_record_miss: called by the party Edge Function (service_role only) after the shared engine has judged a
--     guess wrong. The function only ever sends a real Pokémon from its dataset (never free text) and the engine's own
--     reason. Recorded only when:
--       - the token is the player's and it's their turn of a game being played,
--       - the turn has started (not during the lead-in) and isn't past deadline + grace (too late isn't a wrong guess),
--       - the player has fewer than 3 misses this turn (turn_no), hasn't had one in the last 500 ms, and hasn't
--         already had this same Pokémon shown this turn.
--     Otherwise it returns {ok: true, recorded: false, skipped: <why>} (or an error for a bad token / no room), and
--     writes nothing.

create table public.party_misses (
  id          bigint      generated always as identity primary key,
  room_id     uuid        not null references public.party_rooms (id) on delete cascade,
  game_no     int         not null,
  round       int         not null,
  turn_no     bigint      not null,
  player_id   uuid        not null references public.party_players (id) on delete cascade,
  pokemon_id  int         not null check (pokemon_id between 1 and 100000),
  species     int         not null check (species between 1 and 100000),
  -- 'part': doesn't fit the category; 'used': its species was already said this round.
  why         text        not null check (why in ('part', 'used')),
  -- The shared engine's sentence ("Charmander isn't Stage 2"), for screen readers and the guesser's own line.
  reason      text        not null check (char_length(reason) between 1 and 120),
  created_at  timestamptz not null default now()
);
create index party_misses_turn_idx on public.party_misses (room_id, turn_no, player_id);
create index party_misses_player_idx on public.party_misses (player_id);

alter table public.party_misses enable row level security;
revoke all on public.party_misses from public, anon, authenticated, service_role;
revoke all on sequence public.party_misses_id_seq from public, anon, authenticated, service_role;
grant select on public.party_misses to anon, authenticated, service_role;
create policy party_misses_read on public.party_misses for select to anon, authenticated, service_role using (true);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.party_misses;
  else
    raise notice 'supabase_realtime publication missing; add party_misses to it by hand';
  end if;
end;
$$;

-- Caps: misses shown per player per turn, and the shortest gap between two of them.
create function public.party__miss_cap() returns int
language sql immutable set search_path = public, pg_temp
as $$ select 3 $$;

create function public.party__miss_gap() returns interval
language sql immutable set search_path = public, pg_temp
as $$ select interval '500 milliseconds' $$;

revoke all on function public.party__miss_cap(), public.party__miss_gap() from public, anon, authenticated, service_role;

create function public.party_record_miss(
  p_room_id uuid, p_player_id uuid, p_token text, p_pokemon_id int, p_species int, p_why text, p_reason text
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_room public.party_rooms;
  v_me public.party_players;
  v_miss public.party_misses;
  v_count int;
  v_last timestamptz;
begin
  -- Locks the room row (as every party_* write does) so two quick misses can't both slip under the cap.
  select * into v_room from public.party_rooms where id = p_room_id for update;
  if not found then return public.party__err('no_room'); end if;
  v_me := public.party__auth(p_room_id, p_player_id, p_token);
  if v_me.id is null then return public.party__err('bad_token'); end if;
  if p_pokemon_id is null or p_pokemon_id not between 1 and 100000 or p_species is null or p_species not between 1 and 100000
     or coalesce(p_why, '') not in ('part', 'used') or p_reason is null or char_length(p_reason) not between 1 and 120 then
    return public.party__err('bad_answer');
  end if;
  -- Not a wrong guess at all (not playing, not their turn, before Go, too late): show nothing.
  if v_room.status <> 'playing' then return public.party__err('not_playing'); end if;
  if v_room.turn_player_id is distinct from v_me.id then return public.party__err('not_your_turn'); end if;
  if v_room.starts_at is not null and now() + public.party__grace() < v_room.starts_at then
    return public.party__err('not_yet');
  end if;
  if now() > v_room.deadline + public.party__grace() then return public.party__err('too_late'); end if;

  select count(*)::int, max(created_at) into v_count, v_last
  from public.party_misses where room_id = p_room_id and turn_no = v_room.turn_no and player_id = v_me.id;
  if v_count >= public.party__miss_cap() then
    return jsonb_build_object('ok', true, 'recorded', false, 'skipped', 'cap');
  end if;
  if v_last is not null and v_last > now() - public.party__miss_gap() then
    return jsonb_build_object('ok', true, 'recorded', false, 'skipped', 'too_soon');
  end if;
  if exists (select 1 from public.party_misses
             where room_id = p_room_id and turn_no = v_room.turn_no and player_id = v_me.id and pokemon_id = p_pokemon_id) then
    return jsonb_build_object('ok', true, 'recorded', false, 'skipped', 'repeat');
  end if;

  insert into public.party_misses (room_id, game_no, round, turn_no, player_id, pokemon_id, species, why, reason)
  values (p_room_id, v_room.game_no, v_room.round, v_room.turn_no, v_me.id, p_pokemon_id, p_species, p_why, p_reason)
  returning * into v_miss;
  return jsonb_build_object('ok', true, 'recorded', true, 'miss', to_jsonb(v_miss));
end;
$$;

revoke all on function public.party_record_miss(uuid, uuid, text, int, int, text, text) from public, anon, authenticated, service_role;
grant execute on function public.party_record_miss(uuid, uuid, text, int, int, text, text) to service_role;
