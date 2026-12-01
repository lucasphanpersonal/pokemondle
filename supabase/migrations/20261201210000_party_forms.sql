-- Party: each form is its own answer.
--
-- Until now a round allowed one answer per species (dex number), so a player saying Vulpix blocked Alolan Vulpix.
-- Now only the exact same entry (pokemon_id) is "already said"; another form of the species is a new answer if it
-- fits the category itself. party_apply_answer needs no change: it already turns a unique_violation on party_answers
-- into 'already_used', and the unique index below is what raises it. The species column stays (the dex number, for
-- reference) but no longer decides anything.

alter table public.party_answers drop constraint party_answers_species_once;
-- Existing rows can't clash: they were already unique per species, hence per pokemon_id.
alter table public.party_answers add constraint party_answers_pokemon_once unique (room_id, game_no, round, pokemon_id);

-- The Edge Function checks "already said" against this list, so it now holds the pokemon ids said this round
-- (it held species). Same shape and order otherwise.
-- NOTE: party_answer_context's `used` now holds pokemon ids, not dex numbers. party_misses.species (migration
-- 20261201200000) stays as it is: it is display data, and the comment on its 'used' reason ("species already said") now means that exact form.
create or replace function public.party_answer_context(p_room_id uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'status', r.status,
    'game_no', r.game_no,
    'round', r.round,
    'category_no', r.category_no,
    'turn_player_id', r.turn_player_id,
    'parts', (select c.parts from public.party_categories c
              where c.room_id = r.id and c.game_no = r.game_no and c.deck_no = r.category_no),
    'used', coalesce((select jsonb_agg(a.pokemon_id order by a.id) from public.party_answers a
                      where a.room_id = r.id and a.game_no = r.game_no and a.round = r.round), '[]'::jsonb))
  from public.party_rooms r
  where r.id = p_room_id
$$;
