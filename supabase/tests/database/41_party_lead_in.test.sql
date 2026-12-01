-- Party: the first turn of a game and of each new round starts after a lead-in (migration 20261201180000), after the
-- round-end pause of migration 20261201220000 (5.5 s after a cleared / over round, 6.5 s after a time's up that ends it).
-- Everything here runs WITH the lead-in (party.lead_seconds is not set). now() is fixed in a transaction, so "time
-- passing" is done by moving starts_at / deadline by hand.
begin;
select no_plan();

create temp table ctx (room uuid, pid uuid primary key, token text, name text);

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
create function pg_temp.room(r uuid) returns public.party_rooms language sql as $$ select * from public.party_rooms where id = r $$;
create function pg_temp.ans(r uuid, p uuid, species int, exhausted boolean default false) returns jsonb language sql as $$
  select public.party_apply_answer(r, p, pg_temp.tok(p), species, species, exhausted) $$;
-- The lead-in has passed: Go was a second ago.
create function pg_temp.go(r uuid) returns void language sql as $$
  update public.party_rooms set starts_at = now() - interval '1 second' where id = r $$;

create temp table r as select pg_temp.mkroom(array['Red', 'Blue', 'Green']) as id;

-- ------------------------------------------------------------ game start ----
select ok((pg_temp.room((select id from r))).starts_at = now() + interval '3 seconds', 'round 1 starts after a 3 s lead-in');
select ok((pg_temp.room((select id from r))).deadline = (pg_temp.room((select id from r))).starts_at + make_interval(secs => (pg_temp.room((select id from r))).turn_time),
  'the turn''s deadline is starts_at + the room''s turn time');
select ok((pg_temp.room((select id from r))).turn_started_at = (pg_temp.room((select id from r))).starts_at, 'the turn starts at Go');
select is(pg_temp.ans((select id from r), pg_temp.turn((select id from r)), 1)->>'error', 'not_yet', 'an answer before Go is refused');
select is((select count(*)::int from public.party_answers where room_id = (select id from r)), 0, 'and nothing is recorded');
select is((pg_temp.room((select id from r))).turn_no, 1::bigint, 'the turn is unchanged');
select is((public.party_timeout((select id from r))->>'acted')::boolean, false, 'party_timeout does nothing during the lead-in');

-- The 300 ms grace: Go in 200 ms is accepted, in 400 ms is not.
update public.party_rooms set starts_at = now() + interval '400 milliseconds' where id = (select id from r);
select is(pg_temp.ans((select id from r), pg_temp.turn((select id from r)), 1)->>'error', 'not_yet', 'Go in 400 ms: still too early');
update public.party_rooms set starts_at = now() + interval '200 milliseconds' where id = (select id from r);
select is(pg_temp.ans((select id from r), pg_temp.turn((select id from r)), 1)->>'result', 'passed', 'Go in 200 ms: inside the grace');

-- The next turn in the lap has no lead-in: a fresh timer straight away.
select ok((pg_temp.room((select id from r))).starts_at = now() + interval '200 milliseconds', 'the next turn in the lap gets no new lead-in');
select ok((pg_temp.room((select id from r))).deadline = now() + make_interval(secs => (pg_temp.room((select id from r))).turn_time), 'its timer starts at once');
select is(pg_temp.ans((select id from r), pg_temp.turn((select id from r)), 2)->>'result', 'passed', 'it can answer at once');

-- ------------------------------------------------ a new round, cleared lap ----
select is(pg_temp.ans((select id from r), pg_temp.turn((select id from r)), 3)->>'result', 'cleared', 'the lap clears');
select ok((pg_temp.room((select id from r))).starts_at = now() + interval '8.5 seconds',
  'round 2: 3 s lead-in after the 5.5 s round cleared moment');
select ok((pg_temp.room((select id from r))).deadline = now() + interval '8.5 seconds' + make_interval(secs => (pg_temp.room((select id from r))).turn_time), 'its deadline follows starts_at');
select is(pg_temp.ans((select id from r), pg_temp.turn((select id from r)), 4)->>'error', 'not_yet', 'no answers before Go in round 2 either');
-- Late in the pause (the "3" is a second away) nothing can be played or timed out yet.
update public.party_rooms set starts_at = now() + interval '4 seconds', deadline = now() + interval '4 seconds' + make_interval(secs => turn_time)
where id = (select id from r);
create temp table before_sweep as select turn_no, turn_player_id from public.party_rooms where id = (select id from r);
select is((public.party_timeout((select id from r))->>'acted')::boolean, false, 'party_timeout does nothing during the round-end pause');
select public.party_sweep();
select ok((select turn_no from public.party_rooms where id = (select id from r)) = (select turn_no from before_sweep)
  and pg_temp.turn((select id from r)) = (select turn_player_id from before_sweep), 'the sweep leaves the turn alone during the pause');
select is(pg_temp.ans((select id from r), pg_temp.turn((select id from r)), 4)->>'error', 'not_yet', 'and no answer is taken during it');

-- ------------------------------------------------ a new round, round over ----
select pg_temp.go((select id from r));
update public.party_rooms set deadline = now() - interval '1 second' where id = (select id from r);
select public.party_timeout((select id from r));
select ok((pg_temp.room((select id from r))).deadline = now() + make_interval(secs => (pg_temp.room((select id from r))).turn_time),
  'a time''s up mid-lap adds no pause: the next turn''s timer starts at once');
select pg_temp.ans((select id from r), pg_temp.turn((select id from r)), 5);
select pg_temp.ans((select id from r), pg_temp.turn((select id from r)), 6);
select is((pg_temp.room((select id from r))).round, 3, 'round 3 after a lap with a failure');
select ok((pg_temp.room((select id from r))).starts_at = now() + interval '8.5 seconds', 'round over by an answer: 3 s + 5.5 s');
select pg_temp.go((select id from r));
update public.party_rooms set deadline = now() - interval '1 second' where id = (select id from r);
select public.party_timeout((select id from r));
select pg_temp.ans((select id from r), pg_temp.turn((select id from r)), 7);
update public.party_rooms set deadline = now() - interval '1 second' where id = (select id from r);
select public.party_timeout((select id from r));
select is((pg_temp.room((select id from r))).round, 4, 'round 4 after the last turn ran out');
select ok((pg_temp.room((select id from r))).starts_at = now() + interval '9.5 seconds', 'round over by a time''s up: 3 s + 6.5 s');

-- ----------------------------------------------------------- the override ----
select set_config('party.lead_seconds', '1', true);
create temp table r2 as select pg_temp.mkroom(array['Ethan', 'Lyra']) as id;
select ok((pg_temp.room((select id from r2))).starts_at = now() + interval '1 second', 'party.lead_seconds overrides the lead-in');
select set_config('party.lead_seconds', '', true);

select ok(not has_function_privilege('anon', 'public.party__lead(interval)', 'execute'), 'anon cannot call party__lead');
select ok(not has_function_privilege('service_role', 'public.party__lead(interval)', 'execute'), 'service_role cannot call party__lead');

select is(public.party__moment_pause('round_end'), interval '5.5 seconds', 'the round cleared / over pause is 5.5 s');
select is(public.party__moment_pause('timeout'), interval '6.5 seconds', 'the round-ending time''s up pause is 6.5 s');
select is(public.party__moment_pause('other'), interval '0', 'anything else has no pause');
select ok(not has_function_privilege('anon', 'public.party__moment_pause(text)', 'execute'), 'anon cannot call party__moment_pause');
select ok(not has_function_privilege('authenticated', 'public.party__moment_pause(text)', 'execute'), 'authenticated cannot call party__moment_pause');
select ok(not has_function_privilege('service_role', 'public.party__moment_pause(text)', 'execute'), 'service_role cannot call party__moment_pause');

select * from finish();
rollback;
