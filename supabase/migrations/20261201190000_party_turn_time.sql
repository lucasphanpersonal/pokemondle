-- Party: the host picks the turn time in the lobby, and it stays the same all game (Lucas, 2026-12-01: "Make the
-- timer setting configurable", then "I think the timer should stay consistent instead of getting shorter as the
-- difficulty goes up too").
--
--   * party_rooms.turn_time: seconds per turn, 10 / 15 / 20 / 30 (PARTY_CONFIG.turnTimes), default 20 (the old
--     starting time). Rooms made before this migration get 20. It is a room setting like lives and start_tier, so Play
--     again keeps it.
--   * party_settings takes it as a sixth argument, p_turn_time (default null = keep the room's current value, so a
--     settings call without it, e.g. from an Edge Function deployed before this migration, still works). Anything
--     other than null, 10, 15, 20 or 30 is refused with bad_settings. Host only, lobby only, as before.
--   * Deadlines: every turn's deadline comes from party_categories.seconds (party__begin_round copies it into
--     party_rooms.turn_seconds, party__next_turn reuses turn_seconds). The per-tier seconds are gone: deck entries no
--     longer carry seconds (party__valid_deck_entry ignores the field), and a BEFORE INSERT trigger on party_categories
--     always sets a dealt entry's seconds to the room's turn_time. So the whole deck dealt by party_start, and every
--     deadline of that game, uses the host's pick whatever the tier. Done as a trigger so this migration leaves
--     party_start / party__begin_round as they are (another change, rotate-start, replaces those).
--   * The setting can only change in the lobby, and the deck is dealt at Start, so a running game never changes time.

alter table public.party_rooms
  add column turn_time smallint not null default 20 check (turn_time in (10, 15, 20, 30));

-- --------------------------------------------------------------- settings ----
-- The old five-argument version goes (a second overload would make PostgREST's named-argument call ambiguous).
drop function public.party_settings(uuid, uuid, text, int, text);

create function public.party_settings(
  p_room_id uuid, p_player_id uuid, p_token text, p_lives int, p_start_tier text, p_turn_time int default null
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_room public.party_rooms;
  v_me public.party_players;
begin
  select * into v_room from public.party_rooms where id = p_room_id for update;
  if not found then return public.party__err('no_room'); end if;
  v_me := public.party__auth(p_room_id, p_player_id, p_token);
  if v_me.id is null or v_me.gone_at is not null then return public.party__err('bad_token'); end if;
  if v_room.host_id is distinct from v_me.id then return public.party__err('not_host'); end if;
  if v_room.status <> 'lobby' then return public.party__err('not_lobby'); end if;
  if p_lives is null or p_lives not between 1 and 5
     or coalesce(p_start_tier, '') not in ('easy', 'medium', 'hard', 'expert')
     or (p_turn_time is not null and p_turn_time not in (10, 15, 20, 30)) then
    return public.party__err('bad_settings');
  end if;
  update public.party_rooms set
    lives = p_lives,
    start_tier = p_start_tier,
    turn_time = coalesce(p_turn_time, turn_time),
    last_activity = now()
  where id = p_room_id
  returning * into v_room;
  update public.party_players set lives = p_lives where room_id = p_room_id;
  return jsonb_build_object('ok', true, 'room', to_jsonb(v_room));
end;
$$;

revoke all on function public.party_settings(uuid, uuid, text, int, text, int) from public, anon, authenticated, service_role;
grant execute on function public.party_settings(uuid, uuid, text, int, text, int) to service_role;

-- ------------------------------------------------------------ turn time ----
-- Every dealt category takes the room's turn time (any seconds the deck came with, e.g. from an Edge Function deployed
-- before this migration, are overwritten).
create function public.party__turn_time_seconds() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  select turn_time into new.seconds from public.party_rooms where id = new.room_id;
  return new;
end;
$$;

revoke all on function public.party__turn_time_seconds() from public, anon, authenticated, service_role;

create trigger party_categories_turn_time
  before insert on public.party_categories
  for each row execute function public.party__turn_time_seconds();

-- A deck entry is {parts, tier, pool}; a "seconds" field is no longer needed and is ignored if sent.
create or replace function public.party__valid_deck_entry(e jsonb) returns boolean
language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if jsonb_typeof(e) is distinct from 'object' then return false; end if;
  if jsonb_typeof(e->'parts') is distinct from 'array' then return false; end if;
  if jsonb_array_length(e->'parts') not between 1 and 3 then return false; end if;
  if coalesce(e->>'tier', '') not in ('easy', 'medium', 'hard', 'expert') then return false; end if;
  if jsonb_typeof(e->'pool') is distinct from 'number' or (e->>'pool') !~ '^[0-9]{1,6}$' then return false; end if;
  if (e->>'pool')::int < 1 then return false; end if;
  return true;
end;
$$;
