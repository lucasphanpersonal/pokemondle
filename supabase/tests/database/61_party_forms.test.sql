-- Party: each form is its own answer (migration 20261201210000_party_forms.sql). Rolled back at the end.
begin;
select no_plan();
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
    j := public.party_join(lower(v_code), p_names[i]);
    insert into ctx values (v_room, (j->>'player_id')::uuid, j->>'token', p_names[i]);
  end loop;
  j := public.party_start(v_room, (select pid from ctx where room = v_room and name = p_names[1]),
                          (select token from ctx where room = v_room and name = p_names[1]), v_deck);
  if not (j->>'ok')::boolean then raise exception 'start failed: %', j; end if;
  return v_room;
end $$;

create function pg_temp.room(r uuid) returns public.party_rooms language sql as $$ select * from public.party_rooms where id = r $$;
-- The player on turn says pokemon p of species s (as the Edge Function sends it: the entry's id and its dex number).
create function pg_temp.say(r uuid, p int, s int) returns jsonb language sql as $$
  select public.party_apply_answer(r, (pg_temp.room(r)).turn_player_id,
                                   (select token from ctx where pid = (pg_temp.room(r)).turn_player_id), p, s) $$;

create temp table r1 as select pg_temp.mkroom(array['Ash', 'Misty', 'Brock']) as id;

-- Vulpix (37) and Alolan Vulpix (10103) are two forms of species 37.
select is((pg_temp.say((select id from r1), 37, 37)->>'result'), 'passed', 'Vulpix is accepted');
select is((pg_temp.say((select id from r1), 10103, 37)->>'result'), 'passed',
  'Alolan Vulpix is accepted by the next player: another form of a species already said is its own answer');
select is((select count(*)::int from public.party_answers where room_id = (select id from r1) and species = 37), 2,
  'both forms are stored under species 37');
select is((public.party_answer_context((select id from r1)))->'used', '[37, 10103]'::jsonb,
  'context lists the pokemon ids said, in order');

-- The same form again is refused and keeps the turn.
create temp table t1 as select turn_player_id as p from public.party_rooms where id = (select id from r1);
select is((pg_temp.say((select id from r1), 10103, 37)->>'error'), 'already_used', 'the same form twice is refused');
select is((pg_temp.say((select id from r1), 37, 37)->>'error'), 'already_used', 'the base form twice is refused');
select is((pg_temp.room((select id from r1))).turn_player_id, (select p from t1), 'a refused answer keeps the turn');
select is((select count(*)::int from public.party_answers where room_id = (select id from r1)), 2, 'refusals write nothing');

-- The table itself: one row per pokemon per round, any number per species.
select throws_ok(
  format('insert into public.party_answers (room_id, game_no, round, player_id, pokemon_id, species) values (%L, 1, 1, %L, 10103, 37)',
         (select id from r1), (select p from t1)),
  '23505', null, 'unique constraint: one answer per pokemon per round');
select lives_ok(
  format('insert into public.party_answers (room_id, game_no, round, player_id, pokemon_id, species) values (%L, 1, 1, %L, 10104, 37)',
         (select id from r1), (select p from t1)),
  'a third form of the same species can be stored');
select is((select count(*)::int from pg_constraint where conname = 'party_answers_species_once'), 0,
  'the old one-per-species constraint is gone');

select * from finish();
rollback;
