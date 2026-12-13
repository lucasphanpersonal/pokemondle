import { describe, expect, it } from 'vitest'
import { breakable, commaPieces, keepNamesWhole, lineChars, longestPiece, longestWord, noOrphan } from './tileText'

describe('tile text helpers', () => {
  it('finds the longest word across parts, ignoring soft hyphens', () => {
    expect(longestWord('Monster, Dragon')).toBe(8) // "Monster,": the comma is drawn on the same line
    expect(longestWord('Gen', 9)).toBe(3)
    expect(longestWord(breakable('Undiscovered'))).toBe(12)
  })

  it('measures the unsplittable pieces, counting the hyphen drawn at a break', () => {
    expect(longestPiece('Undiscovered')).toBe(7) // "Undis-" (6), "covered" (7)
    expect(longestPiece('Human-Like')).toBe(10) // kept whole: it never breaks at its hyphen
    expect(longestPiece('Fire')).toBe(4)
  })

  it('adds a soft hyphen only to known long words', () => {
    expect(breakable('Undiscovered')).toBe('Undis\u00ADcovered')
    expect(breakable('Fire')).toBe('Fire')
    expect(breakable('Human-Like, Electric')).toBe('Human-\u2060Like, Elec\u00ADtric')
    expect(longestWord(breakable('Ground, Human-Like'))).toBe(10)
    expect(breakable('Porygon-Z')).toBe('Porygon-\u2060Z')
    expect(breakable('G-Max 5-10')).toBe('G-\u2060Max 5-10') // not before a digit
    expect(breakable(breakable('Human-Like'))).toBe(breakable('Human-Like')) // safe to apply twice
    expect(longestPiece('Human-Like, Undiscovered')).toBe(11) // "Human-Like," whole; "Undiscovered" splits at its soft hyphen
  })

  it('glues each comma to the word before it, keeping soft hyphens usable', () => {
    expect(commaPieces('Run Away, Adaptability, Anticipation')).toEqual([
      { text: 'Run ', glue: false },
      { text: 'Away,', glue: true },
      { text: ' ', glue: false },
      { text: 'Adaptability,', glue: true },
      { text: ' Anticipation', glue: false },
    ])
    expect(commaPieces(breakable('Protosynthesis, Static'))).toEqual([
      { text: 'Proto\u00AD', glue: false },
      { text: 'synthesis,', glue: true },
      { text: ' Static', glue: false },
    ])
    expect(commaPieces('Static')).toEqual([{ text: 'Static', glue: false }])
    expect(commaPieces(breakable('Ground, Human-Like'))).toEqual([
      { text: 'Ground,', glue: true },
      { text: ' Human-\u2060Like', glue: false },
    ])
  })

  it('finds the narrowest line that keeps a name within a number of lines', () => {
    expect(lineChars('Pikachu', 3)).toBe(7)
    expect(lineChars('Gigantamax Venusaur', 3)).toBe(10)
    expect(lineChars('Gigantamax Single Strike Urshifu', 3)).toBe(13) // "Gigantamax" / "Single Strike" / "Urshifu"
    expect(lineChars('Paldean Tauros (Combat Breed)', 3)).toBe(14) // "Paldean Tauros" / "(Combat" / "Breed)"
    expect(lineChars('Mega Charizard X', 1)).toBe(16)
  })
})

describe('abilityColumnFit', () => {
  it('uses the most demanding row for the whole column, never less than any one row', async () => {
    const { POKEDEX } = await import('./pokedex')
    const { compareGuess } = await import('./compare')
    const { abilityColumnFit, abilityFit } = await import('./tileText')
    const { abilityCellText } = await import('./compare')
    const target = POKEDEX.find((p) => p.name === 'Dusknoir')!
    const guesses = ['Bulbasaur', 'Nidorina', 'Hydrapple'].map((n) => POKEDEX.find((p) => p.name === n)!)
    const feedback = guesses.map((g) => compareGuess(g, target))
    const col = abilityColumnFit(guesses, feedback)
    for (const [i, g] of guesses.entries()) {
      const own = abilityFit(abilityCellText(g, feedback[i].ability))
      expect(col.chars).toBeGreaterThanOrEqual(own.chars)
      expect(col.piece).toBeGreaterThanOrEqual(own.piece)
    }
    expect(abilityColumnFit([], [])).toEqual({ chars: 1, piece: 1 })
  })
})

describe('keepNamesWhole', () => {
  it('joins the words of each name and keeps the breaks after commas', () => {
    expect(keepNamesWhole('Gluttony, Hustle, Thick Fat')).toBe('Gluttony, Hustle, Thick Fat')
    expect(keepNamesWhole('Water 1, Field')).toBe('Water 1, Field')
  })
})

describe('noOrphan', () => {
  it('joins the last two words with a no-break space', () => {
    expect(noOrphan('Its base stat total is 485!')).toBe('Its base stat total is 485!')
    expect(noOrphan('Unlocks after 6 guesses. 1 more guess to go.')).toBe('Unlocks after 6 guesses. 1 more guess to go.')
    expect(noOrphan('Static')).toBe('Static')
  })
})
