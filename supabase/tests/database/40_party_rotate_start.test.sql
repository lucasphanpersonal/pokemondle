-- Party: each round starts with the next living player after the previous round's starter
-- (migration 20261201180000_party_rotate_start.sql). One transaction, rolled back at the end.
begin;
select no_plan();
-- now() is fixed inside a transaction, so no lead-in here (41_party_lead_in.test.sql covers it).
select set_config('party.lead_seconds', '0', true);

create temp table ctx (room uuid, pid uuid primary key, token text, name text);

create function pg_temp.mkroom(p_names text[]) returns uuid language plpgsql as $$
declare
  j jsonb;
  v_room uuid;
  v_code text;
  i int;
  v_deck jsonb := (
    select jsonb_agg(jsonb_build_object('parts', jsonb_build_array(jsonb_build_object('kind', 'gen', 'value', 1 + n % 8)),
                                        'tier', 'easy', 'pool', 100, 'seconds', 20))
    from generate_series(1, 12) n);
begin
  j := public.party_create(p_names[1]);
  v_room := (j->>'room_id')::uuid; v_code := j->>'code';
  insert into ctx values (v_room, (j->>'player_id')::uuid, j->>'token', p_names[1]);
  for i in 2..array_length(p_names, 1) loop
    j := public.party_join(v_code, p_names[i]);
    insert into ctx values (v_room, (j->>'player_id')::uuid, j->>'token', p_names[i]);
  end loop;
  j := public.party_start(v_room, (select pid from ctx where room = v_room and name = p_names[1]),
                          (select token from ctx where room = v_room and name = p_names[1]), v_deck);
  if not (j->>'ok')::boolean then raise exception 'start failed: %', j; end if;
  return v_room;
end $$;

create function pg_temp.tok(p uuid) returns text language sql as $$ select token from ctx where pid = p $$;
create function pg_temp.turn(r uuid) returns uuid language sql as $$ select turn_player_id from public.party_rooms where id = r $$;
create function pg_temp.at_seat(r uuid, s int) returns uuid language sql as $$
  select id from public.party_players where room_id = r and seat = s $$;
create function pg_temp.room(r uuid) returns public.party_rooms language sql as $$ select * from public.party_rooms where id = r $$;
create function pg_temp.expire(r uuid) returns void language sql as $$
  update public.party_rooms set deadline = now() - interval '1 second' where id = r $$;
create function pg_temp.ans(r uuid, p uuid, species int, exhausted boolean default false) returns jsonb language sql as $$
  select public.party_apply_answer(r, p, pg_temp.tok(p), species, species, exhausted) $$;
-- Whoever is on turn answers (a fresh species each time) until the round changes.
create function pg_temp.play_lap(r uuid, species_from int) returns void language plpgsql as $$
declare
  v_round int := (pg_temp.room(r)).round;
  n int := species_from;
  p uuid;
begin
  while (pg_temp.room(r)).round = v_round and (pg_temp.room(r)).status = 'playing' loop
    p := pg_temp.turn(r);
    perform pg_temp.ans(r, p, n);
    n := n + 1;
  end loop;
end $$;

-- ------------------------------------------------ three players, cleared laps ----
create temp table r as select pg_temp.mkroom(array['Red', 'Blue', 'Green']) as id;
create temp table s as select pg_temp.at_seat((select id from r), 0) as a, pg_temp.at_seat((select id from r), 1) as b,
  pg_temp.at_seat((select id from r), 2) as c;
select is((pg_temp.room((select id from r))).round_starter, (select a from s), 'round 1: seat 0 starts and is the round starter');
-- a starts, c finishes: the next round goes to b, not back to a.
select pg_temp.play_lap((select id from r), 1);
select is((pg_temp.room((select id from r))).last_event->>'kind', 'cleared', 'the lap was cleared');
select is(pg_temp.turn((select id from r)), (select b from s), 'round 2: b starts (not a again)');
select is((pg_temp.room((select id from r))).round_starter, (select b from s), 'the round starter is recorded');
select pg_temp.play_lap((select id from r), 10);
select is(pg_temp.turn((select id from r)), (select c from s), 'round 3: c starts');
select pg_temp.play_lap((select id from r), 20);
select is(pg_temp.turn((select id from r)), (select a from s), 'round 4: back to a after one full rotation');
select is((pg_temp.room((select id from r))).round, 4, 'four rounds in');

-- A round over (somebody failed in it) rotates the same way: round 4 starts with a; a fails, b and c answer.
select pg_temp.expire((select id from r));
select public.party_timeout((select id from r));
select is(pg_temp.turn((select id from r)), (select b from s), 'a failed: b takes the turn in the same category');
select pg_temp.ans((select id from r), (select b from s), 30);
select is(pg_temp.ans((select id from r), (select c from s), 31)->>'result', 'round_over', 'the lap with a failure is a round over');
select is(pg_temp.turn((select id from r)), (select b from s), 'round 5: b starts (next after a), not the failed player');

-- The last turn failing: round 5 order b, c, a; a runs out last. Round 6 starts with c (after b), not a (the failed one).
select pg_temp.ans((select id from r), (select b from s), 40);
select pg_temp.ans((select id from r), (select c from s), 41);
select pg_temp.expire((select id from r));
select is(((public.party_timeout((select id from r)))->>'round_over')::boolean, true, 'the last turn ran out: round over');
select is(pg_temp.turn((select id from r)), (select c from s), 'round 6: c starts');

-- The pool running out ends the round whoever is on turn; the starter still rotates (c -> a).
select is(pg_temp.ans((select id from r), (select c from s), 50, true)->>'result', 'cleared', 'pool out with no failure: cleared');
select is(pg_temp.turn((select id from r)), (select a from s), 'round 7: a starts after c');

-- ------------------------------------------------------ four players, rotation ----
create temp table r4 as select pg_temp.mkroom(array['Gold', 'Silver', 'Crystal', 'Ruby']) as id;
create temp table s4 as select pg_temp.at_seat((select id from r4), 0) as a, pg_temp.at_seat((select id from r4), 1) as b,
  pg_temp.at_seat((select id from r4), 2) as c, pg_temp.at_seat((select id from r4), 3) as d;
select pg_temp.play_lap((select id from r4), 1);
select is(pg_temp.turn((select id from r4)), (select b from s4), '4 players, round 2: b starts');
select pg_temp.play_lap((select id from r4), 10);
select is(pg_temp.turn((select id from r4)), (select c from s4), '4 players, round 3: c starts');
select pg_temp.play_lap((select id from r4), 20);
select is(pg_temp.turn((select id from r4)), (select d from s4), '4 players, round 4: d starts');
select pg_temp.play_lap((select id from r4), 30);
select is(pg_temp.turn((select id from r4)), (select a from s4), '4 players, round 5: a starts again');

-- The starter goes out: round 5 starter a (one life) runs out and is out; the lap goes on, and round 6 skips on from a.
update public.party_players set lives = 1 where id = (select a from s4);
select pg_temp.expire((select id from r4));
select is(((public.party_timeout((select id from r4)))->>'out')::boolean, true, 'the starter runs out of lives');
select pg_temp.play_lap((select id from r4), 40);
select is(pg_temp.turn((select id from r4)), (select b from s4), 'round 6: b starts, the next living player after the starter who went out');
-- Round 6 starter b goes out too: later rounds skip both out players.
update public.party_players set lives = 1 where id = (select b from s4);
select pg_temp.expire((select id from r4));
select public.party_timeout((select id from r4));
select pg_temp.play_lap((select id from r4), 50);
select is(pg_temp.turn((select id from r4)), (select c from s4), 'round 7: c starts');
select pg_temp.play_lap((select id from r4), 60);
select is(pg_temp.turn((select id from r4)), (select d from s4), 'round 8: d starts');
select pg_temp.play_lap((select id from r4), 70);
select is(pg_temp.turn((select id from r4)), (select c from s4), 'round 9: wraps past the two out seats back to c');

-- ------------------------------------------------------------ players leave ----
create temp table r5 as select pg_temp.mkroom(array['Dawn', 'Lucas', 'Barry', 'Cyrus']) as id;
create temp table s5 as select pg_temp.at_seat((select id from r5), 0) as a, pg_temp.at_seat((select id from r5), 1) as b,
  pg_temp.at_seat((select id from r5), 2) as c, pg_temp.at_seat((select id from r5), 3) as d;
-- b (who would start round 2) leaves while a is on turn.
select is((public.party_leave((select id from r5), (select b from s5), pg_temp.tok((select b from s5)))->>'ok')::boolean, true, 'b leaves');
select pg_temp.play_lap((select id from r5), 1);
select is(pg_temp.turn((select id from r5)), (select c from s5), 'round 2: c starts, skipping b who left');
-- The round starter leaves on their own turn (a failed turn): their seat still marks the place in the order.
select is((public.party_leave((select id from r5), (select c from s5), pg_temp.tok((select c from s5)))->>'ok')::boolean, true,
  'the round starter c leaves');
select pg_temp.play_lap((select id from r5), 10);
select is(pg_temp.turn((select id from r5)), (select d from s5), 'round 3: d starts, the next living seat after c who left');

-- --------------------------------------------------------------- play again ----
create temp table r6 as select pg_temp.mkroom(array['Wally', 'Norman', 'Steven']) as id;
create temp table g1 as select (pg_temp.room((select id from r6))).round_starter as first1,
  (pg_temp.room((select id from r6))).host_id as h;
select is((pg_temp.room((select id from r6))).game_first_starter, (select first1 from g1), 'the game remembers who started round 1');
-- End the game: all three run out of their last life (the last one standing must still answer, and doesn't).
update public.party_players set lives = 1 where room_id = (select id from r6);
select pg_temp.expire((select id from r6));
select public.party_timeout((select id from r6));
select pg_temp.expire((select id from r6));
select public.party_timeout((select id from r6));
select is((pg_temp.room((select id from r6))).status, 'playing', 'one left: still playing');
select pg_temp.expire((select id from r6));
select public.party_timeout((select id from r6));
select is((pg_temp.room((select id from r6))).status, 'over', 'game over');
select is((public.party_play_again((select id from r6), (select h from g1), pg_temp.tok((select h from g1)))->>'ok')::boolean, true,
  'host plays again');
create temp table deck2 as select jsonb_agg(jsonb_build_object('parts', jsonb_build_array(jsonb_build_object('kind', 'gen', 'value', 1)),
  'tier', 'easy', 'pool', 100, 'seconds', 20)) as d from generate_series(1, 3);
select is((public.party_start((select id from r6), (select h from g1), pg_temp.tok((select h from g1)), (select d from deck2))->>'ok')::boolean,
  true, 'game 2 starts');
-- Game 2: round 1 is started by the player who joined after game 1's first starter (join order, wrapping).
select is((pg_temp.room((select id from r6))).game_no, 2, 'game 2');
select is(pg_temp.turn((select id from r6)),
  (select p.id from public.party_players p where p.room_id = (select id from r6)
   order by (p.joined_at < (select q.joined_at from public.party_players q where q.id = (select first1 from g1))
            or (p.joined_at = (select q.joined_at from public.party_players q where q.id = (select first1 from g1))
                and p.id <= (select first1 from g1))),
            p.joined_at, p.id
   limit 1),
  'game 2 round 1 starts with the player who joined after game 1''s first starter');
select isnt(pg_temp.turn((select id from r6)), (select first1 from g1), 'a different first starter than game 1');
select is((select seat::int from public.party_players where id = pg_temp.turn((select id from r6))), 0, 'and they hold seat 0');
select is((pg_temp.room((select id from r6))).round_starter, pg_temp.turn((select id from r6)), 'and are the round starter');

-- ------------------------------------------------------------------ grants ----
-- (party__begin_round gained an optional p_lead in migration 20261210180000.)
select ok(not has_function_privilege('anon', 'public.party__begin_round(uuid, int, uuid, interval, interval)', 'execute'), 'anon cannot call party__begin_round');
select ok(not has_function_privilege('service_role', 'public.party__begin_round(uuid, int, uuid, interval, interval)', 'execute'),
  'service_role cannot call party__begin_round');
select ok(has_function_privilege('service_role', 'public.party_start(uuid, uuid, text, jsonb)', 'execute'), 'party_start keeps its grants');

select * from finish();
rollback;
