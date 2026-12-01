-- Party: the host picks the turn time, the same for every tier (migration 20261201190000_party_turn_time.sql).
-- One transaction, rolled back at the end. now() is fixed in a transaction, so a deadline is exactly now() + seconds.
begin;
select no_plan();
-- No lead-in, so a deadline is now() + the turn time (the lead-in is checked separately at the end of play again).
select set_config('party.lead_seconds', '0', true);

create temp table ctx (room uuid, pid uuid primary key, token text, name text);

-- Hosts a room for names[1] and joins the others. Returns the room id.
create function pg_temp.mkroom(p_names text[]) returns uuid language plpgsql as $$
declare
  j jsonb;
  v_room uuid;
  v_code text;
  i int;
begin
  j := public.party_create(p_names[1]);
  v_room := (j->>'room_id')::uuid; v_code := j->>'code';
  insert into ctx values (v_room, (j->>'player_id')::uuid, j->>'token', p_names[1]);
  for i in 2..array_length(p_names, 1) loop
    j := public.party_join(v_code, p_names[i]);
    insert into ctx values (v_room, (j->>'player_id')::uuid, j->>'token', p_names[i]);
  end loop;
  return v_room;
end $$;

create function pg_temp.pid(r uuid, n text) returns uuid language sql as $$ select pid from ctx where room = r and name = n $$;
create function pg_temp.tok(p uuid) returns text language sql as $$ select token from ctx where pid = p $$;
-- Settings as the named player: lives 3, Easy, and the given turn time (null = leave it out).
create function pg_temp.set_time(r uuid, n text, t int) returns jsonb language sql as $$
  select public.party_settings(r, pg_temp.pid(r, n), pg_temp.tok(pg_temp.pid(r, n)), 3, 'easy', t) $$;
-- Starts with a 6-entry deck over all four tiers. Entries carry no seconds, except two with an old per-tier time
-- (as an Edge Function deployed before the migration would send), which must be ignored.
create function pg_temp.start(r uuid, n text) returns jsonb language sql as $$
  select public.party_start(r, pg_temp.pid(r, n), pg_temp.tok(pg_temp.pid(r, n)), (
    select jsonb_agg(jsonb_build_object('parts', jsonb_build_array(jsonb_build_object('kind', 'gen', 'value', g)),
                                        'tier', (array['easy', 'medium', 'hard', 'expert', 'expert', 'expert'])[g],
                                        'pool', 100)
                     || case when g <= 2 then jsonb_build_object('seconds', (array[20, 17])[g]) else '{}'::jsonb end
                     order by g)
    from generate_series(1, 6) g)) $$;
create function pg_temp.room(r uuid) returns public.party_rooms language sql as $$ select * from public.party_rooms where id = r $$;
create function pg_temp.ans(r uuid, species int) returns jsonb language sql as $$
  select public.party_apply_answer(r, (pg_temp.room(r)).turn_player_id, pg_temp.tok((pg_temp.room(r)).turn_player_id),
                                   species, species) $$;

-- ------------------------------------------------------------------ column ----
create temp table rt as select pg_temp.mkroom(array['Ash', 'Misty']) as id;
select is((pg_temp.room((select id from rt))).turn_time, 20::smallint, 'a new room has a 20 s turn time');
select is((select column_default from information_schema.columns
           where table_schema = 'public' and table_name = 'party_rooms' and column_name = 'turn_time'), '20',
  'rooms without a value (made before the migration) get 20');
select throws_ok(format('update public.party_rooms set turn_time = 25 where id = %L', (select id from rt)), '23514', null,
  'the column refuses a value outside 10, 15, 20, 30');
select throws_ok(format('update public.party_rooms set turn_time = 0 where id = %L', (select id from rt)), '23514', null,
  'the column refuses 0 (there is no Auto)');

-- ---------------------------------------------------------------- settings ----
create temp table st as select pg_temp.set_time((select id from rt), 'Ash', 30) as j;
select is(((select j from st)->>'ok')::boolean, true, 'the host can set 30 s');
select is(((select j from st)->'room'->>'turn_time')::int, 30, 'the reply room row carries the new turn time');
select is((pg_temp.room((select id from rt))).turn_time, 30::smallint, 'turn time stored');

select is(pg_temp.set_time((select id from rt), 'Ash', v)->>'error', 'bad_settings', format('turn time %s is refused', v))
from unnest(array[0, -1, 1, 5, 12, 25, 31, 60, 32767]) v;
select is((pg_temp.room((select id from rt))).turn_time, 30::smallint, 'refused values leave the turn time alone');

select is(public.party_settings((select id from rt), pg_temp.pid((select id from rt), 'Ash'),
  pg_temp.tok(pg_temp.pid((select id from rt), 'Ash')), 4, 'easy')->>'ok', 'true', 'a call without p_turn_time still works');
select is((pg_temp.room((select id from rt))).turn_time, 30::smallint, '... and keeps the turn time');
select is((pg_temp.room((select id from rt))).lives, 4::smallint, '... and still changes the lives');

select is(pg_temp.set_time((select id from rt), 'Misty', 10)->>'error', 'not_host', 'a guest cannot set the turn time');
select is((pg_temp.room((select id from rt))).turn_time, 30::smallint, '... and it stays 30');

select is(pg_temp.set_time((select id from rt), 'Ash', t)->>'ok', 'true', format('turn time %s is allowed', t))
from unnest(array[10, 15, 20, 30]) t;
select is((pg_temp.room((select id from rt))).turn_time, 30::smallint, 'the last allowed value (30) stands');

-- --------------------------------------------------------------- deadlines ----
select is(pg_temp.start((select id from rt), 'Ash')->>'ok', 'true', 'start with 30 s');
select ok(not exists (select 1 from public.party_categories where room_id = (select id from rt) and seconds <> 30),
  'every dealt category, of every tier, takes the 30 s (old per-tier seconds in the deck are ignored)');
select is((pg_temp.room((select id from rt))).turn_seconds, 30::smallint, 'the first turn lasts 30 s');
select is((pg_temp.room((select id from rt))).deadline, now() + interval '30 seconds', 'the first deadline is 30 s away');
select is(pg_temp.set_time((select id from rt), 'Ash', 10)->>'error', 'not_lobby', 'no changing the time mid-game');

select is(pg_temp.ans((select id from rt), 1)->>'result', 'passed', 'first answer passes the turn');
select is((pg_temp.room((select id from rt))).deadline, now() + interval '30 seconds', 'the next turn (party__next_turn) gets 30 s');
select is(pg_temp.ans((select id from rt), 2)->>'result', 'cleared', 'second answer clears the lap');
select is((pg_temp.room((select id from rt))).round, 2, 'round 2 began');
select is((pg_temp.room((select id from rt))).turn_seconds, 30::smallint, 'round 2 (party__begin_round, a Medium category) is 30 s too');
select is((pg_temp.room((select id from rt))).deadline, now() + interval '30 seconds', 'round 2 deadline is 30 s away');

-- -------------------------------------------------------------- play again ----
update public.party_rooms set status = 'over', turn_player_id = null where id = (select id from rt);
select is(public.party_play_again((select id from rt), pg_temp.pid((select id from rt), 'Ash'),
  pg_temp.tok(pg_temp.pid((select id from rt), 'Ash')))->>'ok', 'true', 'play again');
select is((pg_temp.room((select id from rt))).turn_time, 30::smallint, 'play again keeps the turn time');
-- This time with a 3 s lead-in (migration 20261201180000): the timer still runs the full 30 s after Go.
select set_config('party.lead_seconds', '3', true);
select is(pg_temp.start((select id from rt), 'Ash')->>'ok', 'true', 'second game starts');
select is((pg_temp.room((select id from rt))).starts_at, now() + interval '3 seconds', 'with a 3 s lead-in');
select is((pg_temp.room((select id from rt))).deadline, now() + interval '33 seconds', 'the deadline is starts_at + 30 s');
select set_config('party.lead_seconds', '0', true);
select ok(not exists (select 1 from public.party_categories c where c.room_id = (select id from rt)
  and c.game_no = (pg_temp.room((select id from rt))).game_no and c.seconds <> 30), 'the second game is 30 s too');

-- ----------------------------------------------------------------- default ----
create temp table ra as select pg_temp.mkroom(array['Brock', 'Dawn']) as id;
select is(pg_temp.start((select id from ra), 'Brock')->>'ok', 'true', 'start a room left on the default');
select ok(not exists (select 1 from public.party_categories where room_id = (select id from ra) and seconds <> 20),
  'every tier lasts the default 20 s (nothing gets shorter as the tiers get harder)');
select is((pg_temp.room((select id from ra))).deadline, now() + interval '20 seconds', 'the first deadline is 20 s away');
select is(public.party__valid_deck_entry('{"parts": [{"kind": "gen", "value": 1}], "tier": "hard", "pool": 9}'), true,
  'a deck entry needs no seconds');

-- ------------------------------------------------------------------ grants ----
select ok(to_regprocedure('public.party_settings(uuid, uuid, text, int, text)') is null, 'the old five-argument party_settings is gone');
select ok(has_function_privilege('service_role', 'public.party_settings(uuid, uuid, text, int, text, int)', 'execute'),
  'service_role can call party_settings');
select ok(not has_function_privilege('anon', 'public.party_settings(uuid, uuid, text, int, text, int)', 'execute'),
  'anon cannot call party_settings');
select ok(not has_function_privilege('authenticated', 'public.party_settings(uuid, uuid, text, int, text, int)', 'execute'),
  'authenticated cannot call party_settings');

select * from finish();
rollback;
