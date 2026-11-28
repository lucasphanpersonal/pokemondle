import { PARTY_CONFIG } from '../config/partyConfig.ts'

/**
 * The logic of the room-code box on the start screen, kept apart from React so it can be tested. The box holds up to
 * PARTY_CONFIG.roomCodeLength letters from PARTY_CONFIG.roomCodeAlphabet, upper case.
 */

const LENGTH = PARTY_CONFIG.roomCodeLength
const ALLOWED = new Set(PARTY_CONFIG.roomCodeAlphabet)

/** The letters in some text that can be in a room code, upper-cased, in order (vowels, L, digits and the rest dropped). */
export const codeLetters = (text: string): string[] => [...text.toUpperCase()].filter((c) => ALLOWED.has(c))

/** True when the text has a letter a room code never holds (a vowel or L), so the box can say why it was ignored. */
export const hasRefusedLetter = (text: string): boolean =>
  [...text.toUpperCase()].some((c) => c >= 'A' && c <= 'Z' && !ALLOWED.has(c))

/**
 * What the box holds for some text: its code letters, upper case, at most 4. An invite link
 * ("https://pokemondle.io/party/#KPZW") gives the code after its "#".
 */
export function codeFromText(text: string): string {
  const hash = text.lastIndexOf('#')
  const afterHash = hash >= 0 ? codeLetters(text.slice(hash + 1)) : []
  // A stray "#" typed with no code after it is just ignored like any other character.
  return (afterHash.length > 0 ? afterHash : codeLetters(text)).slice(0, LENGTH).join('')
}

/**
 * True when pasted text should replace the whole box rather than go in at the caret: an invite link, or text holding
 * a whole code.
 */
export const pasteReplacesCode = (text: string): boolean =>
  (text.includes('#') && codeLetters(text.slice(text.lastIndexOf('#') + 1)).length > 0) || codeLetters(text).length >= LENGTH

/** The whole code once all 4 letters are in, else null. */
export const fullCode = (value: string): string | null => {
  const code = codeFromText(value)
  return code.length === LENGTH ? code : null
}
