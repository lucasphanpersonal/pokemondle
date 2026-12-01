import { describe, expect, it } from 'vitest'
import { PARTY_CONFIG, PARTY_TIERS } from '../config/partyConfig.ts'
import { PARTY_CONFIG as SERVER_CONFIG } from '../../supabase/functions/_shared/party/partyConfig.ts'
import { turnTimeLabel, turnTimeWords } from './game.ts'

describe('turn time setting', () => {
  it('offers 10, 15, 20 and 30 s, 20 by default, the values the server accepts', () => {
    expect(PARTY_CONFIG.turnTimes).toEqual([10, 15, 20, 30])
    expect(PARTY_CONFIG.turnTimeDefault).toBe(20)
    expect(SERVER_CONFIG.turnTimeDefault).toBe(20)
    // The Edge Function validates against its synced copy; SQL's check lists the same four values.
    expect(SERVER_CONFIG.turnTimes).toEqual(PARTY_CONFIG.turnTimes)
  })

  it('every choice fits party_categories.seconds (3 to 120 s), and tiers carry no seconds of their own', () => {
    for (const t of PARTY_CONFIG.turnTimes) expect(t >= 3 && t <= 120).toBe(true)
    for (const tier of PARTY_TIERS) expect('seconds' in tier).toBe(false)
  })

  it('labels the times', () => {
    expect(turnTimeLabel(30)).toBe('30s')
    expect(turnTimeWords(15)).toBe('15 seconds')
  })
})
