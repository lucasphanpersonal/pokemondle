-- Party: solo play (migration 20261210180000). A host alone can start; every answer is a new round after the short
-- solo lead (2 s, no 3, 2, 1); the last-player-standing win never applies; the game ends when the lives run out, with
-- no winner. A game that drops to one player is still not solo. now() is fixed in a transaction, so "time passing" is
-- done by moving starts_at / deadline by hand.
begin;
select no_plan();

create temp table ctx (room uuid, pid uuid primary key, token text, name text);

create function pg_temp.mkroom(p_names text[], p_lives int default 3) returns uuid language plpgsql as $$
declare
  j jsonb;
  v_room uuid;
  v_code text;
  i int;
  v_deck jsonb := (
    select jsonb_agg(jsonb_build_object('parts', jsonb_build_array(jsonb_build_object('kind', 'gen', 'value', n)),
                                        'tier', case when n < 4 then 'easy' else 'medium' end, 'pool', 100, 'seconds', 20))
    from generate_series(1, 6) n);
begin
  j := public.party_create(p_names[1]);
  v_room := (j->>'room_id')::uuid; v_code := j->>'code';
  insert into ctx values (v_room, (j->>'player_id')::uuid, j->>'token', p_names[1]);
  for i in 2..coalesce(array_length(p_names, 1), 1) loop
    j := public.party_join(v_code, p_names[i]);
    insert into ctx values (v_room, (j->>'player_id')::uuid, j->>'token', p_names[i]);
  end loop;
  update public.party_rooms set lives = p_lives where id = v_room;
  j := public.party_start(v_room, (select pid from ctx where room = v_room and name = p_names[1]),
                          (select token from ctx where room = v_room and name = p_names[1]), v_deck);
  if not (j->>'ok')::boolean then raise exception 'start failed: %', j; end if;
  return v_room;
end $$;

create function pg_temp.tok(p uuid) returns text language sql as $$ select token from ctx where pid = p $$;
create function pg_temp.turn(r uuid) returns uuid language sql as $$ select turn_player_id from public.party_rooms where id = r $$;
create function pg_temp.room(r uuid) returns public.party_rooms language sql as $$ select * from public.party_rooms where id = r $$;
create function pg_temp.ans(r uuid, p uuid, species int) returns jsonb language sql as $$
  select public.party_apply_answer(r, p, pg_temp.tok(p), species, species, false) $$;
-- The lead-in has passed: Go was a second ago.
create function pg_temp.go(r uuid) returns void language sql as $$
  update public.party_rooms set starts_at = now() - interval '1 second' where id = r $$;
-- The turn ran out a while ago.
create function pg_temp.expire(r uuid) returns void language sql as $$
  update public.party_rooms set starts_at = now() - interval '30 seconds', deadline = now() - interval '5 seconds' where id = r $$;

-- --------------------------------------------------------------- start ----
create temp table r as select pg_temp.mkroom(array['Solo']) as id;
create temp table s as select pid as me from ctx where name = 'Solo';
select is((pg_temp.room((select id from r))).status, 'playing', 'a host alone can start: a solo game');
select ok(public.party__solo((select id from r)), 'party__solo: one seat was handed out');
select is(pg_temp.turn((select id from r)), (select me from s), 'the first turn is theirs');
select ok((pg_temp.room((select id from r))).starts_at = now() + interval '3 seconds', 'round 1 still opens with the 3, 2, 1');

-- ------------------------------------------------------------- answers ----
select pg_temp.go((select id from r));
create temp table a1 as select pg_temp.ans((select id from r), (select me from s), 25) as j;
select is((select j from a1)->>'result', 'cleared', 'a solo answer clears the round, never wins');
select is((pg_temp.room((select id from r))).status, 'playing', 'the game goes on');
select is((pg_temp.room((select id from r))).winner_id, null::uuid, 'nobody won');
select is((pg_temp.room((select id from r))).round, 2, 'the next round');
select is(pg_temp.turn((select id from r)), (select me from s), 'their turn again');
select ok((pg_temp.room((select id from r))).starts_at = now() + interval '2 seconds', 'after the short solo lead (2 s, no 3, 2, 1)');
select ok((pg_temp.room((select id from r))).deadline = now() + interval '2 seconds' + make_interval(secs => (pg_temp.room((select id from r))).turn_time),
  'its deadline follows starts_at');
select is((pg_temp.room((select id from r))).last_event->>'solo', 'true', 'the event says solo');
select is((pg_temp.room((select id from r))).last_event->>'kind', 'cleared', 'and is a cleared round');
select is((select result from public.party_categories where room_id = (select id from r) and deck_no = 1), 'cleared', 'round 1 counts as cleared');
select is(pg_temp.ans((select id from r), (select me from s), 26)->>'error', 'not_yet', 'no answer before Go');

select pg_temp.go((select id from r));
select is(pg_temp.ans((select id from r), (select me from s), 25)->>'result', 'cleared', 'the same Pokémon is fine in a new round');
select pg_temp.go((select id from r));
select is(pg_temp.ans((select id from r), (select me from s), 26)->>'result', 'cleared', 'a third answer');
select is((pg_temp.room((select id from r))).round, 4, 'every answer is a round: the tier ramp follows it');
select is((select tier from public.party_categories where room_id = (select id from r) and deck_no = (pg_temp.room((select id from r))).category_no),
  'medium', 'round 4 plays the deck''s Medium entry');
select is((select answers_given from public.party_players where id = (select me from s)), 3, 'three answers counted');

-- ------------------------------------------------------------ time's up ----
select pg_temp.expire((select id from r));
create temp table t1 as select public.party_timeout((select id from r)) as j;
select is((select lives::int from public.party_players where id = (select me from s)), 2, 'time''s up costs a life');
select is((pg_temp.room((select id from r))).status, 'playing', 'with lives left the run goes on');
select is((pg_temp.room((select id from r))).round, 5, 'with a new category');
select ok((pg_temp.room((select id from r))).starts_at = now() + interval '9.5 seconds', 'after the usual time''s up pause and 3, 2, 1');

select pg_temp.expire((select id from r));
select public.party_timeout((select id from r));
select pg_temp.expire((select id from r));
select public.party_timeout((select id from r));
select is((pg_temp.room((select id from r))).status, 'over', 'out of lives: game over');
select is((pg_temp.room((select id from r))).winner_id, null::uuid, 'no winner in a solo game');
select is((pg_temp.room((select id from r))).last_event->>'kind', 'timeout', 'ended by the time''s up');
select is((pg_temp.room((select id from r))).round, 6, 'rounds played');

-- ------------------------------------------------- leaving a solo run ----
create temp table r2 as select pg_temp.mkroom(array['Lone']) as id;
select public.party_leave((select id from r2), (select pid from ctx where name = 'Lone'), pg_temp.tok((select pid from ctx where name = 'Lone')));
select is((pg_temp.room((select id from r2))).status, 'over', 'leaving a solo run ends it');

-- A late joiner watches; the game stays solo.
create temp table r3 as select pg_temp.mkroom(array['Host']) as id;
select public.party_join((select c.code from public.party_room_codes c where c.room_id = (select id from r3)), 'Late');
select ok(public.party__solo((select id from r3)), 'a watcher joining mid-game doesn''t change it');
select pg_temp.go((select id from r3));
select is(pg_temp.ans((select id from r3), (select pid from ctx where name = 'Host'), 1)->>'result', 'cleared', 'the run goes on');

-- ------------------------------------- a group game dropping to one player ----
create temp table r4 as select pg_temp.mkroom(array['A', 'B']) as id;
select ok(not public.party__solo((select id from r4)), 'two players: not solo');
create temp table s4 as select pg_temp.turn((select id from r4)) as on_turn,
  (select pid from ctx where room = (select id from r4) and pid <> pg_temp.turn((select id from r4))) as other;
select public.party_leave((select id from r4), (select other from s4), pg_temp.tok((select other from s4)));
select ok(not public.party__solo((select id from r4)), 'one left after the other left: still not solo');
select pg_temp.go((select id from r4));
select is(pg_temp.ans((select id from r4), (select on_turn from s4), 1)->>'result', 'win', 'the last one standing still wins with an answer');

-- ------------------------------------------------------------------ grants ----
select ok(not has_function_privilege('anon', 'public.party__solo(uuid)', 'execute'), 'anon cannot call party__solo');
select ok(not has_function_privilege('service_role', 'public.party__solo_lead()', 'execute'), 'service_role cannot call party__solo_lead');
select ok(not has_function_privilege('service_role', 'public.party__begin_round(uuid, int, uuid, interval, interval)', 'execute'),
  'service_role cannot call party__begin_round');

select * from finish();
rollback;
