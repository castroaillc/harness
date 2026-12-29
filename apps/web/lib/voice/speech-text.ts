export type Speech = {
  /** What to say. Empty when the text has nothing to read aloud. */
  text: string
  /** Where the next piece starts. */
  end: number
}

const abbreviation = /\b(?:mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|approx)\.$/i
/** The number of a list item, such as "2." */
const listNumber = /(?:^|\n)\s*\d+\.$/

/**
 * Finds the next sentence to read aloud in a reply that is still being written.
 * Returns null when there is no complete sentence yet.
 */
export function nextSpeech(
  reply: string,
  start: number,
  finished: boolean
): Speech | null {
  const rest = reply.slice(start)
  const fence = rest.indexOf("```")

  if (fence >= 0 && !rest.slice(0, fence).trim()) {
    const close = rest.indexOf("```", fence + 3)
    if (close < 0) return finished ? { text: "", end: reply.length } : null
    return { text: "", end: start + close + 3 }
  }

  const prose = fence >= 0 ? rest.slice(0, fence) : rest
  // A sentence needs something after it: "3." could still become "3.5"
  for (const match of prose.matchAll(/[.!?…]+["'”’)\]*_]*(?=\s)|\n/g)) {
    const length = match.index + match[0].length
    const sentence = prose.slice(0, length)
    if (!sentence.trim()) continue
    if (abbreviation.test(sentence) || listNumber.test(sentence)) continue
    return { text: toSpokenText(sentence), end: start + length }
  }
  if (fence >= 0 || (finished && prose.trim())) {
    return { text: toSpokenText(prose), end: start + prose.length }
  }
  return null
}

/** Removes formatting that sounds odd when read aloud. */
export function toSpokenText(markdown: string): string {
  const text = markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*`#|]+/g, "")
    // Underscores around words are formatting; the ones inside names aren't
    .replace(/(^|\s)_+|_+(?=\s|[.,!?]|$)/g, "$1")
    .replace(/_/g, " ")
    .replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, "")
    .replace(/\s+/g, " ")
    .trim()
  return /[\p{L}\p{N}]/u.test(text) ? text : ""
}

/** Sounds that aren't meant as something to answer. */
export function isFiller(text: string): boolean {
  return /^(?:(?:u+h+|u+m+|h+m+|m+|e+r+|a+h+)[\s.,!?…-]*)*$/i.test(text.trim())
}
