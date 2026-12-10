import { describe, expect, it } from 'vitest'
import { LEAD_COUNT_MS } from './game.ts'
import { CLEARED_MS, SOLO_CLEARED_MS, TIMEUP_ROUND_MS } from './moments.ts'

/*
 * The pause the server adds before a new round's 3, 2, 1 (party__moment_pause in supabase/migrations) and the time the
 * round-end banners stay up on screen (moments.ts) are the same numbers: the banner leaves as the count begins. This
 * reads the function from the newest migration that defines it, so a change on either side alone fails here.
 */
const migrations = import.meta.glob('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>

function latestPauseFunction(): string {
  const names = Object.keys(migrations).sort()
  for (let i = names.length - 1; i >= 0; i--) {
    const sql = migrations[names[i]]
    const m = /create (?:or replace )?function public\.party__moment_pause\([\s\S]*?\$\$([\s\S]*?)\$\$/.exec(sql)
    if (m) return m[1]
  }
  throw new Error('no migration defines party__moment_pause')
}

/** The pause for `kind` in ms, from a `when '<kind>' then interval '<n> seconds'` line. */
function pauseMs(body: string, kind: string): number {
  const m = new RegExp(`when '${kind}' then interval '([0-9.]+) seconds?'`).exec(body)
  if (!m) throw new Error(`party__moment_pause has no '${kind}' pause`)
  return Math.round(Number(m[1]) * 1000)
}

describe('round pause: server and client agree', () => {
  const body = latestPauseFunction()

  it('a cleared / over round: the banner lasts exactly the server pause', () => {
    expect(pauseMs(body, 'round_end')).toBe(CLEARED_MS)
  })

  it("a time's up that ends the round: the panel lasts exactly the server pause", () => {
    expect(pauseMs(body, 'timeout')).toBe(TIMEUP_ROUND_MS)
  })

  it("the round's end shows about 4 s longer than it did (1.5 s and 2.5 s), and time's up is never shorter", () => {
    expect(CLEARED_MS).toBeGreaterThanOrEqual(5000)
    expect(TIMEUP_ROUND_MS).toBeGreaterThanOrEqual(CLEARED_MS)
    // Pause plus the 3 s count: the whole gap between rounds before Go.
    expect(CLEARED_MS + LEAD_COUNT_MS).toBe(8500)
  })

  it('the turn-moving calls use the helper, not a literal interval', () => {
    const names = Object.keys(migrations).sort()
    const latest = (fn: string) => {
      for (let i = names.length - 1; i >= 0; i--) {
        const sql = migrations[names[i]]
        const at = sql.indexOf(`create or replace function public.${fn}(`)
        if (at >= 0) return sql.slice(at, sql.indexOf('$$;', at))
      }
      throw new Error(`no migration defines ${fn}`)
    }
    expect(latest('party__fail')).toContain("party__moment_pause('timeout')")
    expect(latest('party_apply_answer')).toContain("party__moment_pause('round_end')")
  })

  it("a solo answer: the server's whole lead (party__solo_lead) is exactly the \"Got it!\" banner", () => {
    const names = Object.keys(migrations).sort()
    let body: string | null = null
    for (let i = names.length - 1; i >= 0 && body === null; i--) {
      const m = /create (?:or replace )?function public\.party__solo_lead\([\s\S]*?\$\$([\s\S]*?)\$\$/.exec(migrations[names[i]])
      if (m) body = m[1]
    }
    const secs = /interval '([0-9.]+) seconds?'/.exec(body ?? '')
    expect(secs).not.toBeNull()
    expect(Math.round(Number(secs![1]) * 1000)).toBe(SOLO_CLEARED_MS)
  })
})
