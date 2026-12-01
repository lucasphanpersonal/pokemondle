-- Party: wrong guesses shown live to the room (migration 20261201200000). Display only: nothing about the game changes.
-- now() is fixed in a transaction, so "time passing" is done by moving created_at / starts_at / deadline by hand.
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
                                        'tier', 'easy', 'pool', 100))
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
  -- Past the lead-in.
  update public.party_rooms set starts_at = now() - interval '1 second' where id = v_room;
  return v_room;
end $$;

create function pg_temp.tok(p uuid) returns text language sql as $$ select token from ctx where pid = p $$;
create function pg_temp.turn(r uuid) returns uuid language sql as $$ select turn_player_id from public.party_rooms where id = r $$;
create function pg_temp.room(r uuid) returns public.party_rooms language sql as $$ select * from public.party_rooms where id = r $$;
create function pg_temp.miss(r uuid, p uuid, poke int, why text default 'part') returns jsonb language sql as $$
  select public.party_record_miss(r, p, pg_temp.tok(p), poke, poke, why, 'Pokemon ' || poke || ' isn''t Gen 1') $$;
create function pg_temp.misses(r uuid) returns int language sql as $$
  select count(*)::int from public.party_misses where room_id = r $$;
-- Moves every miss of the room back in time, as if a second had passed.
create function pg_temp.later(r uuid) returns void language sql as $$
  update public.party_misses set created_at = created_at - interval '1 second' where room_id = r $$;
create function pg_temp.other(r uuid) returns uuid language sql as $$
  select pid from ctx where room = r and pid <> pg_temp.turn(r) limit 1 $$;

create temp table r as select pg_temp.mkroom(array['Red', 'Blue', 'Green']) as id;
create temp table before_room as select * from public.party_rooms where id = (select id from r);
create temp table before_players as select * from public.party_players where room_id = (select id from r);

-- ------------------------------------------------------------- recorded ----
select is((pg_temp.miss((select id from r), pg_temp.turn((select id from r)), 4)->>'recorded')::boolean, true,
  'a wrong guess on your turn is recorded');
select is((select row(player_id, pokemon_id, species, why, turn_no, round, game_no)::text from public.party_misses where room_id = (select id from r)),
  (select row(pg_temp.turn((select id from r)), 4, 4, 'part', turn_no, round, game_no)::text from before_room),
  'the row has who, the Pokémon, why, and the turn');

-- ------------------------------------------------------- display only ----
select is((select row(pr.*)::text from public.party_rooms pr where id = (select id from r)), (select row(b.*)::text from before_room b),
  'the room row is untouched (turn, deadline, last_event, last_activity)');
select is((select string_agg(row(p.*)::text, ',' order by p.id) from public.party_players p where room_id = (select id from r)),
  (select string_agg(row(b.*)::text, ',' order by b.id) from before_players b), 'no player row changes (lives, answers)');
select is((select count(*)::int from public.party_answers where room_id = (select id from r)), 0, 'no answer is written');

-- ------------------------------------------------------------- the caps ----
select is(pg_temp.miss((select id from r), pg_temp.turn((select id from r)), 5)->>'skipped', 'too_soon', 'a second miss within 500 ms is skipped');
select pg_temp.later((select id from r));
select is(pg_temp.miss((select id from r), pg_temp.turn((select id from r)), 4)->>'skipped', 'repeat', 'the same Pokémon twice in a turn is shown once');
select is((pg_temp.miss((select id from r), pg_temp.turn((select id from r)), 5, 'used')->>'recorded')::boolean, true, 'another Pokémon a second later is recorded');
select pg_temp.later((select id from r));
select is((pg_temp.miss((select id from r), pg_temp.turn((select id from r)), 6)->>'recorded')::boolean, true, 'a third one too');
select pg_temp.later((select id from r));
select is(pg_temp.miss((select id from r), pg_temp.turn((select id from r)), 7)->>'skipped', 'cap', 'a fourth miss in one turn is skipped');
select is(pg_temp.misses((select id from r)), 3, 'three misses kept for the turn');

-- The next turn has its own cap.
select public.party_apply_answer((select id from r), pg_temp.turn((select id from r)), pg_temp.tok(pg_temp.turn((select id from r))), 1, 1, false);
select is((pg_temp.miss((select id from r), pg_temp.turn((select id from r)), 7)->>'recorded')::boolean, true, 'the next player''s turn starts a fresh cap');

-- ---------------------------------------------------------- not shown ----
select is(pg_temp.miss((select id from r), pg_temp.other((select id from r)), 8)->>'error', 'not_your_turn', 'not your turn: not a wrong guess');
select is(public.party_record_miss((select id from r), pg_temp.turn((select id from r)), repeat('0', 64), 9, 9, 'part', 'x')->>'error',
  'bad_token', 'a bad token is refused');
select is(public.party_record_miss((select id from r), pg_temp.turn((select id from r)), pg_temp.tok(pg_temp.turn((select id from r))), 9, 9, 'shout', 'x')->>'error',
  'bad_answer', 'an unknown why is refused');
select is(public.party_record_miss((select id from r), pg_temp.turn((select id from r)), pg_temp.tok(pg_temp.turn((select id from r))), 9, 9, 'part', repeat('x', 121))->>'error',
  'bad_answer', 'an over-long reason is refused');
select is(public.party_record_miss((select id from r), pg_temp.turn((select id from r)), pg_temp.tok(pg_temp.turn((select id from r))), 0, 9, 'part', 'x')->>'error',
  'bad_answer', 'a pokemon id out of range is refused');
select is(public.party_record_miss(gen_random_uuid(), pg_temp.turn((select id from r)), pg_temp.tok(pg_temp.turn((select id from r))), 9, 9, 'part', 'x')->>'error',
  'no_room', 'an unknown room is refused');

select pg_temp.later((select id from r));
update public.party_rooms set deadline = now() - interval '1 second' where id = (select id from r);
select is(pg_temp.miss((select id from r), pg_temp.turn((select id from r)), 10)->>'error', 'too_late', 'too late: not a wrong guess');
select is((pg_temp.room((select id from r))).turn_no, (select turn_no + 1 from before_room), 'and it doesn''t time the turn out (party_timeout does that)');
update public.party_rooms set deadline = now() + interval '10 seconds', starts_at = now() + interval '2 seconds' where id = (select id from r);
select is(pg_temp.miss((select id from r), pg_temp.turn((select id from r)), 10)->>'error', 'not_yet', 'during the lead-in: not a wrong guess');
select is(pg_temp.misses((select id from r)), 4, 'none of those were recorded');

-- ----------------------------------------------------------- access ----
select ok(exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'party_misses'),
  'party_misses in the realtime publication');
select ok(has_table_privilege('anon', 'public.party_misses', 'select'), 'anon can select party_misses');
select ok(not has_table_privilege('anon', 'public.party_misses', 'insert'), 'anon cannot insert party_misses');
select ok(not has_table_privilege('service_role', 'public.party_misses', 'insert'), 'service_role cannot insert party_misses directly');
select ok(not has_function_privilege('anon', 'public.party_record_miss(uuid, uuid, text, int, int, text, text)', 'execute'),
  'anon cannot call party_record_miss');
select ok(not has_function_privilege('authenticated', 'public.party_record_miss(uuid, uuid, text, int, int, text, text)', 'execute'),
  'authenticated cannot call party_record_miss');
select ok(has_function_privilege('service_role', 'public.party_record_miss(uuid, uuid, text, int, int, text, text)', 'execute'),
  'service_role (the Edge Function) can call party_record_miss');

set local role anon;
select is((select count(*)::int from public.party_misses), 4, 'anon reads the misses');
reset role;

-- ------------------------------------------------------------ clean-up ----
update public.party_rooms set last_activity = now() - interval '3 hours' where id = (select id from r);
update public.party_tokens set last_seen = now() - interval '3 hours'
  where player_id in (select pid from ctx where room = (select id from r));
select public.party_cleanup();
select is(pg_temp.misses((select id from r)), 0, 'misses go with the room');

select * from finish();
rollback;
