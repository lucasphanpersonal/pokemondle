import type { AnswerCheck, Category } from '../lib/party/types.ts'
import type { Pokemon } from '../types/pokemon.ts'

/*
 * Queued answers: while it isn't your turn you can line up a few answers. When your turn starts the screen sends the
 * first one that still passes the shared engine's check (checkAnswer, the same check the server makes); the ones before
 * it that were said meanwhile or don't fit are dropped with a short note. Client-side only: the server sees one ordinary
 * answer. Pure: no React, no DOM.
 */

/** How many answers a player can queue. */
export const QUEUE_MAX = 3

/** A player's queue: dataset ids in the order picked, for one category (`scope`). */
export interface AnswerQueue {
  scope: string
  ids: number[]
}

/**
 * What a queue belongs to: the round and its category. A new round (a new category) empties the queue; a time's up
 * mid-lap keeps the same round and category, so the queue stays.
 */
export const queueScope = (view: { round: number; category: Category }): string => `${view.round}|${JSON.stringify(view.category)}`

export const emptyQueue = (scope: string): AnswerQueue => ({ scope, ids: [] })

/**
 * The queue for what the screen shows now: emptied when the category changed or the player can't queue any more (out,
 * or only watching). Returns the same object when nothing changes, so it can run on every draw.
 */
export function syncQueue(queue: AnswerQueue, scope: string, canQueue: boolean): AnswerQueue {
  if (queue.scope !== scope) return emptyQueue(scope)
  if (!canQueue && queue.ids.length) return emptyQueue(scope)
  return queue
}

/** Adds `pokemon` to the end of the queue, or says why not. `said` are the ids said this round (each form is its own answer) (public). */
export function addToQueue(queue: AnswerQueue, pokemon: Pick<Pokemon, 'id' | 'name'>, said: ReadonlySet<number>): { queue: AnswerQueue; note: string | null } {
  if (queue.ids.includes(pokemon.id)) return { queue, note: `${pokemon.name} is already in your queue.` }
  if (said.has(pokemon.id)) return { queue, note: `${pokemon.name} was already said this round.` }
  if (queue.ids.length >= QUEUE_MAX) return { queue, note: `Your queue is full (${QUEUE_MAX}). Remove one first.` }
  return { queue: { ...queue, ids: [...queue.ids, pokemon.id] }, note: null }
}

export function removeFromQueue(queue: AnswerQueue, id: number): AnswerQueue {
  return queue.ids.includes(id) ? { ...queue, ids: queue.ids.filter((x) => x !== id) } : queue
}

/** What to do with the queue when the turn starts. */
export interface QueuePick {
  /** The answer to send, or null when none still passes (the player just types). */
  send: number | null
  /** Queued answers skipped before it, with the engine's reason ("Vulpix was already said"). */
  dropped: { id: number; reason: string }[]
  /** What stays queued: the ones after the sent answer (none of them were checked). */
  rest: number[]
}

/** Picks the first queued answer that passes `check` (the engine's checkAnswer against this round's answers). */
export function pickFromQueue(ids: readonly number[], check: (id: number) => AnswerCheck | null): QueuePick {
  const dropped: QueuePick['dropped'] = []
  for (let i = 0; i < ids.length; i++) {
    const res = check(ids[i])
    if (res?.ok) return { send: ids[i], dropped, rest: ids.slice(i + 1) }
    dropped.push({ id: ids[i], reason: res && !res.ok ? res.reason : 'not found' })
  }
  return { send: null, dropped, rest: [] }
}

/** The short note for skipped answers: "Skipped: Vulpix was already said." (several joined with "; "). */
export function droppedNote(dropped: QueuePick['dropped']): string | null {
  if (!dropped.length) return null
  return `Skipped: ${dropped.map((d) => d.reason).join('; ')}.`
}

/**
 * Whether the queue should fire now: the turn is this player's and open (`live`), and the queue hasn't fired for this
 * turn yet. The caller records `turnKey` as fired at once, so one turn never sends twice (even if the box unlocks again
 * after a refusal).
 */
export const queueShouldFire = (firedFor: string | null, turnKey: string, live: boolean): boolean => live && firedFor !== turnKey
