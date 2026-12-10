import { describe, expect, it } from 'vitest'
import { codeFromText, codeLetters, fullCode, hasRefusedLetter, pasteReplacesCode } from './codeInput.ts'
import { nicknameError, normaliseNickname } from './nickname.ts'
import { inviteLink } from './route.ts'
import { startBlockedReason } from './types.ts'

describe('room code letters', () => {
  it('keeps only the 20 code letters, upper-cased', () => {
    expect(codeLetters('kpzw')).toEqual(['K', 'P', 'Z', 'W'])
    expect(codeLetters('a1-Le b')).toEqual(['B'])
    expect(hasRefusedLetter('a')).toBe(true)
    expect(hasRefusedLetter('L')).toBe(true)
    expect(hasRefusedLetter('k1 -')).toBe(false)
  })
})

describe('the room code box', () => {
  it('upper-cases what is typed and drops what a code cannot hold', () => {
    expect(codeFromText('k')).toBe('K')
    expect(codeFromText('kpa')).toBe('KP')
    expect(codeFromText('K7p z')).toBe('KPZ')
    expect(codeFromText('')).toBe('')
  })

  it('holds at most 4 letters', () => {
    expect(codeFromText('kpzwx')).toBe('KPZW')
  })

  it('takes the code from an invite link', () => {
    expect(codeFromText('https://pokemondle.io/party/#BCDF')).toBe('BCDF')
    expect(codeFromText('https://pokemondle.io/party/#bcdf ')).toBe('BCDF')
    // A stray "#" with no code after it is ignored.
    expect(codeFromText('KP#')).toBe('KP')
  })

  it('replaces the box for a pasted link or whole code, else pastes at the caret', () => {
    expect(pasteReplacesCode('https://pokemondle.io/party/#KPZW')).toBe(true)
    expect(pasteReplacesCode(' kpzw ')).toBe(true)
    expect(pasteReplacesCode('pz')).toBe(false)
    expect(pasteReplacesCode('#')).toBe(false)
  })

  it('reads the code back once all 4 letters are in', () => {
    expect(fullCode('KPZW')).toBe('KPZW')
    expect(fullCode('kpzw')).toBe('KPZW')
    expect(fullCode('KPZ')).toBeNull()
    expect(fullCode('')).toBeNull()
  })
})

describe('nicknames', () => {
  it('trims and squeezes spaces like the server', () => {
    expect(normaliseNickname('  Ash   Ketchum ')).toBe('Ash Ketchum')
  })

  it('accepts 1 to 12 letters, digits and spaces', () => {
    expect(nicknameError('A')).toBeNull()
    expect(nicknameError('Ash 2')).toBeNull()
    expect(nicknameError('abcdefghijkl')).toBeNull()
    expect(nicknameError('  Red   Blue  ')).toBeNull()
  })

  it('explains what is wrong', () => {
    expect(nicknameError('')).toBe('Type a name first.')
    expect(nicknameError('   ')).toBe('Type a name first.')
    expect(nicknameError('abcdefghijklm')).toBe('Keep it to 12 characters.')
    expect(nicknameError('Pokémon')).toBe('Use only letters, digits and spaces.')
    expect(nicknameError('Ash!')).toBe('Use only letters, digits and spaces.')
  })
})

describe('lobby helpers', () => {
  const player = { id: 'a', nickname: 'Ash', icon: 1, online: true }
  it('lets the host start alone (a solo run) or with friends, only in the lobby', () => {
    expect(startBlockedReason({ status: 'lobby', players: [player] })).toBeNull()
    expect(startBlockedReason({ status: 'lobby', players: [] })).toBe('Waiting for 1 more player to join.')
    expect(startBlockedReason({ status: 'lobby', players: [player, { ...player, id: 'b' }] })).toBeNull()
    expect(startBlockedReason({ status: 'playing', players: [player, { ...player, id: 'b' }] })).not.toBeNull()
  })

  it('builds the invite link from the page address without its query', () => {
    expect(inviteLink('KPZW', { origin: 'https://pokemondle.io', pathname: '/party/' })).toBe('https://pokemondle.io/party/#KPZW')
  })
})
