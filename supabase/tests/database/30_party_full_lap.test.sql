-- Party: a failed turn no longer ends the round (migration 20261201120000_party_full_lap.sql).
-- One transaction, rolled back at the end. now() is fixed in a transaction, so deadlines are moved by hand.
begin;
select no_plan();
-- now() is fixed inside a transaction, so no lead-in here (41_party_lead_in.test.sql covers it).
select set_config('party.lead_seconds', '0', true);

create temp table ctx (room uuid, pid uuid primary key, token text, name text);

-- Hosts a room for names[1], joins the others, starts with a 6-entry deck. Returns the room id.
create function pg_temp.mkroom(p_names text[]) returns uuid language plpgsql as $$
declare
  j jsonb;
  v_room uuid;
  v_code text;
  i int;
  v_deck jsonb := (
    select jsonb_agg(jsonb_build_object('parts', jsonb_build_array(jsonb_build_object('kind', 'gen', 'value', n)),
                                        'tier', 'easy', 'pool', 100, 'seconds', 20))
    from generate_series(1, 6) n);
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
create function pg_temp.ans(r uuid, p uuid, species int, exhausted boolean default false) returns jsonb language sql as $$
  select public.party_apply_answer(r, p, pg_temp.tok(p), species, species, exhausted) $$;
create function pg_temp.expire(r uuid) returns void language sql as $$
  update public.party_rooms set deadline = now() - interval '1 second' where id = r $$;
create function pg_temp.room(r uuid) returns public.party_rooms language sql as $$ select * from public.party_rooms where id = r $$;

-- ------------------------------------------- four players, one goes out mid-lap ----
create temp table r as select pg_temp.mkroom(array['Red', 'Blue', 'Green', 'Gold']) as id;
create temp table s as select pg_temp.at_seat((select id from r), 0) as a, pg_temp.at_seat((select id from r), 1) as b,
  pg_temp.at_seat((select id from r), 2) as c, pg_temp.at_seat((select id from r), 3) as d;

-- Round 1: a has one life left and runs out of time: out, mid-lap.
update public.party_players set lives = 1 where id = (select a from s);
select pg_temp.expire((select id from r));
create temp table e1 as select public.party_timeout((select id from r)) as j;
select is(((select j from e1)->>'out')::boolean, true, 'a goes out on the first turn');
select is(((select j from e1)->>'round_over')::boolean, false, 'the round goes on');
select is((pg_temp.room((select id from r))).status, 'playing', 'three left, still playing');
select is((pg_temp.room((select id from r))).round, 1, 'still round 1');
select is((pg_temp.room((select id from r))).category_no, 1, 'still the first category');
select is(pg_temp.turn((select id from r)), (select b from s), 'b plays next');
select is((pg_temp.ans((select id from r), (select b from s), 1)->>'result'), 'passed', 'b answers');
select is((pg_temp.ans((select id from r), (select c from s), 2)->>'result'), 'passed', 'c answers');
select is((pg_temp.room((select id from r))).round, 1, 'the lap is not done before d has played');
create temp table e2 as select pg_temp.ans((select id from r), (select d from s), 3) as j;
select is(((select j from e2)->>'result'), 'round_over', 'd completes the lap: round over (a failed)');
select is((pg_temp.room((select id from r))).last_event->>'kind', 'round_over', 'last_event: round_over');
select is((pg_temp.room((select id from r))).last_event->>'exhausted', 'false', 'not because the pool ran out');
select is((pg_temp.room((select id from r))).round, 2, 'round 2 starts after the full lap');
select is((pg_temp.room((select id from r))).category_no, 2, 'with a new category');
select is(pg_temp.turn((select id from r)), (select b from s), 'the next player after d starts, skipping the out player');
select is((select result from public.party_categories where room_id = (select id from r) and deck_no = 1), 'failed',
  'round 1''s category is failed');

-- Round 2: c leaves while b is on turn; b and d answer and the lap (without c) is cleared.
select is((public.party_leave((select id from r), (select c from s), pg_temp.tok((select c from s)))->>'ok')::boolean, true,
  'c leaves mid-lap');
select is((pg_temp.ans((select id from r), (select b from s), 4)->>'result'), 'passed', 'b answers');
select is(pg_temp.turn((select id from r)), (select d from s), 'the player who left is skipped');
select is((pg_temp.ans((select id from r), (select d from s), 5)->>'result'), 'cleared', 'a lap with no failure is cleared');
select is((pg_temp.room((select id from r))).round, 3, 'round 3');
select is((pg_temp.room((select id from r))).category_no, 3, 'a new category');
select is(pg_temp.turn((select id from r)), (select d from s), 'd starts round 3: after b (round 2''s starter), skipping c who left');
select is((select result from public.party_categories where room_id = (select id from r) and deck_no = 2), 'cleared',
  'round 2''s category is cleared');

-- Round 3 (order d, b): d runs out of time with lives to spare, b plays on in the same category.
select pg_temp.expire((select id from r));
create temp table e3 as select public.party_timeout((select id from r)) as j;
select is(((select j from e3)->>'lives')::int, 2, 'd lost a life');
select is(((select j from e3)->>'round_over')::boolean, false, 'two left: the round goes on to b');
select is(pg_temp.turn((select id from r)), (select b from s), 'b plays next in the same category');
select is((pg_temp.room((select id from r))).category_no, 3, 'same category');

-- b runs out too: that ends the lap (both had their turn); the next round starts with b, the next in order after d (a is out).
select pg_temp.expire((select id from r));
create temp table e4 as select public.party_timeout((select id from r)) as j;
select is(((select j from e4)->>'round_over')::boolean, true, 'the lap''s last turn ran out: round over');
select is((pg_temp.room((select id from r))).round, 4, 'round 4');
select is((pg_temp.room((select id from r))).category_no, 4, 'a new category');
select is(pg_temp.turn((select id from r)), (select b from s), 'b, the next living seat after round 3''s starter d, starts');

-- Round 4: b answers, then d (one life left) goes out: b is the last one standing. The lap is done (b already played),
-- so round 5 starts with a new category, and b must still answer it to win (migration 20261203000000).
select is((pg_temp.ans((select id from r), (select b from s), 6)->>'result'), 'passed', 'b answers');
update public.party_players set lives = 1 where id = (select d from s);
select pg_temp.expire((select id from r));
create temp table e5 as select public.party_timeout((select id from r)) as j;
select is(((select j from e5)->>'over'), null, 'one player left: no game over yet');
select is(((select j from e5)->>'round_over')::boolean, true, 'd''s turn ended the lap');
select is((pg_temp.room((select id from r))).status, 'playing', 'still playing');
select is((pg_temp.room((select id from r))).round, 5, 'round 5');
select is(pg_temp.turn((select id from r)), (select b from s), 'b plays round 5');
-- b runs out with lives to spare: a life lost, a new round, still playing.
select pg_temp.expire((select id from r));
create temp table e5b as select public.party_timeout((select id from r)) as j;
select is(((select j from e5b)->>'over'), null, 'the last one standing running out with lives left: the game goes on');
select is((pg_temp.room((select id from r))).round, 6, 'round 6 for b alone');
select is(pg_temp.turn((select id from r)), (select b from s), 'b again');
create temp table e5c as select pg_temp.ans((select id from r), (select b from s), 7) as j;
select is(((select j from e5c)->>'result'), 'win', 'b answers: win');
select is((pg_temp.room((select id from r))).status, 'over', 'game over');
select is((pg_temp.room((select id from r))).winner_id, (select b from s), 'b wins');
select is((pg_temp.room((select id from r))).last_event->>'cleared', 'true', 'the winning lap had no failure');
select is((select result from public.party_categories where room_id = (select id from r) and deck_no = 6), 'cleared',
  'the winning category counts as cleared');

-- Last one standing mid-lap: three players, the second goes out with the third still to play. The third must still
-- answer, in the same category; running out on their last life too leaves nobody: no winner.
create temp table r2 as select pg_temp.mkroom(array['Ethan', 'Lyra', 'Silver']) as id;
create temp table s2 as select pg_temp.at_seat((select id from r2), 0) as a, pg_temp.at_seat((select id from r2), 1) as b,
  pg_temp.at_seat((select id from r2), 2) as c;
update public.party_players set lives = 1 where id in ((select a from s2), (select b from s2));
select pg_temp.expire((select id from r2));
select is((public.party_timeout((select id from r2))->>'over'), null, 'a goes out: two left, no game over');
select is(pg_temp.turn((select id from r2)), (select b from s2), 'b plays next');
select pg_temp.expire((select id from r2));
create temp table e6 as select public.party_timeout((select id from r2)) as j;
select is(((select j from e6)->>'over'), null, 'b goes out mid-lap: c is the last one standing, but must still play');
select is(((select j from e6)->>'round_over')::boolean, false, 'c still has their turn in this lap');
select is(pg_temp.turn((select id from r2)), (select c from s2), 'c on turn');
select is((pg_temp.room((select id from r2))).category_no, 1, 'in the same category');
update public.party_players set lives = 1 where id = (select c from s2);
select pg_temp.expire((select id from r2));
create temp table e6b as select public.party_timeout((select id from r2)) as j;
select is(((select j from e6b)->>'over')::boolean, true, 'c runs out on their last life: game over');
select is((pg_temp.room((select id from r2))).status, 'over', 'over');
select is((pg_temp.room((select id from r2))).winner_id, null::uuid, 'nobody left and nobody answered: no winner');

-- A win in a lap that had a failure: the category is failed and the event says cleared = false. Also a win sent with
-- the pool exhausted is still a win, and a too-late answer from the last one standing is a timeout (no winner on their
-- last life).
create temp table r2c as select pg_temp.mkroom(array['Calem', 'Serena']) as id;
create temp table s2c as select pg_temp.at_seat((select id from r2c), 0) as a, pg_temp.at_seat((select id from r2c), 1) as b;
update public.party_players set lives = 1 where id = (select a from s2c);
select pg_temp.expire((select id from r2c));
select is((public.party_timeout((select id from r2c))->>'out')::boolean, true, 'a goes out on the lap''s first turn');
create temp table e7w as select pg_temp.ans((select id from r2c), (select b from s2c), 3, true) as j;
select is(((select j from e7w)->>'result'), 'win', 'b wins (pool exhausted flag or not)');
select is((pg_temp.room((select id from r2c))).last_event->>'cleared', 'false', 'the winning lap had a failure');
select is((select result from public.party_categories where room_id = (select id from r2c) and deck_no = 1), 'failed',
  'so its category is failed');

create temp table r2d as select pg_temp.mkroom(array['Shauna', 'Tierno']) as id;
create temp table s2d as select pg_temp.at_seat((select id from r2d), 0) as a, pg_temp.at_seat((select id from r2d), 1) as b;
update public.party_players set lives = 1 where room_id = (select id from r2d);
select pg_temp.expire((select id from r2d));
select public.party_timeout((select id from r2d));
select pg_temp.expire((select id from r2d));
create temp table e7t as select pg_temp.ans((select id from r2d), (select b from s2d), 4) as j;
select is(((select j from e7t)->>'error'), 'too_late', 'the last one standing answers too late');
select is(((select j from e7t)->'timeout'->>'over')::boolean, true, 'on their last life: game over');
select is((pg_temp.room((select id from r2d))).winner_id, null::uuid, 'no winner');

-- Nobody left standing: the win goes to whoever answered most; a tie goes to whoever went out last.
create temp table rm as select pg_temp.mkroom(array['Rosa', 'Nate', 'Hugh']) as id;
create temp table sm as select pg_temp.at_seat((select id from rm), 0) as a, pg_temp.at_seat((select id from rm), 1) as b,
  pg_temp.at_seat((select id from rm), 2) as c;
update public.party_players set lives = 1 where room_id = (select id from rm);
update public.party_players set answers_given = 2 where id in ((select a from sm), (select b from sm));
update public.party_players set answers_given = 1 where id = (select c from sm);
select pg_temp.expire((select id from rm));
select public.party_timeout((select id from rm));
select pg_temp.expire((select id from rm));
select public.party_timeout((select id from rm));
select pg_temp.expire((select id from rm));
create temp table em as select public.party_timeout((select id from rm)) as j;
select is(((select j from em)->>'over')::boolean, true, 'everyone out: game over');
select is((pg_temp.room((select id from rm))).winner_id, (select b from sm), 'tie on answers: the one who went out last wins');

-- A player leaving off-turn so one is left doesn't end the game either: the one on turn must answer.
create temp table r2b as select pg_temp.mkroom(array['Hilbert', 'Bianca']) as id;
create temp table s2b as select pg_temp.turn((select id from r2b)) as on_turn,
  (select id from public.party_players where room_id = (select id from r2b) and id <> pg_temp.turn((select id from r2b))) as other;
select is((public.party_leave((select id from r2b), (select other from s2b), pg_temp.tok((select other from s2b)))->>'ok')::boolean, true,
  'the other player leaves off-turn');
select is((pg_temp.room((select id from r2b))).status, 'playing', 'still playing');
select is((pg_temp.ans((select id from r2b), (select on_turn from s2b), 1)->>'result'), 'win', 'the one left answers and wins');
select is((pg_temp.room((select id from r2b))).winner_id, (select on_turn from s2b), 'winner');

-- ---------------------------------------------- pool runs out after a failure ----
create temp table r3 as select pg_temp.mkroom(array['Kris', 'Hilda', 'Nate']) as id;
create temp table s3 as select pg_temp.at_seat((select id from r3), 0) as a, pg_temp.at_seat((select id from r3), 1) as b,
  pg_temp.at_seat((select id from r3), 2) as c;
select pg_temp.expire((select id from r3));
select is((public.party_timeout((select id from r3))->>'round_over')::boolean, false, 'a fails mid-lap');
create temp table e7 as select pg_temp.ans((select id from r3), (select b from s3), 9, true) as j;
select is(((select j from e7)->>'result'), 'round_over', 'the pool running out mid-lap still ends the round');
select is((pg_temp.room((select id from r3))).last_event->>'exhausted', 'true', 'round over because the pool ran out');
select is((pg_temp.room((select id from r3))).round, 2, 'round 2');
select is(pg_temp.turn((select id from r3)), (select b from s3), 'b, the next after a (round 1''s starter), starts');

-- A cleared round's pool running out, no failure: still cleared (as before).
create temp table e8 as select pg_temp.ans((select id from r3), (select b from s3), 10, true) as j;
select is(((select j from e8)->>'result'), 'cleared', 'pool out with no failure: cleared');

-- ------------------------------------------------------------- the sweep ----
create temp table r4 as select pg_temp.mkroom(array['Brendan', 'May']) as id;
create temp table s4 as select pg_temp.at_seat((select id from r4), 0) as a, pg_temp.at_seat((select id from r4), 1) as b;
select pg_temp.expire((select id from r4));
select ok(public.party_sweep() >= 1, 'the sweep times out a turn mid-lap');
select is(pg_temp.turn((select id from r4)), (select b from s4), 'and passes it on in the same round');
select is((pg_temp.room((select id from r4))).round, 1, 'round 1 goes on');
select is(public.party_sweep(), 0, 'the sweep does nothing more: the next turn has a fresh deadline');

-- No role but the owner can run the new helper.
select ok(not has_function_privilege('anon', 'public.party__lap_done(uuid)', 'execute'), 'anon cannot call party__lap_done');
select ok(not has_function_privilege('service_role', 'public.party__lap_done(uuid)', 'execute'),
  'service_role cannot call party__lap_done');

select * from finish();
rollback;
