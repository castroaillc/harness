import { expect, it } from "vitest"

import { isFiller, nextSpeech, toSpokenText } from "./speech-text"

/** Feeds a reply in small pieces, the way it arrives, and collects what is said. */
function readAloud(reply: string, step = 3): string[] {
  const said: string[] = []
  let end = 0
  for (let length = step; ; length += step) {
    const finished = length >= reply.length
    let speech
    while ((speech = nextSpeech(reply.slice(0, length), end, finished))) {
      end = speech.end
      if (speech.text) said.push(speech.text)
    }
    if (finished) return said
  }
}

it("speaks sentence by sentence, whatever the size of the pieces", () => {
  const reply =
    "Sure! The table is 0.75 meters tall. Dr. Smith's chair isn't. Anything else?"
  const expected = [
    "Sure!",
    "The table is 0.75 meters tall.",
    "Dr. Smith's chair isn't.",
    "Anything else?",
  ]
  for (const step of [1, 2, 7, 1000]) {
    expect(readAloud(reply, step)).toEqual(expected)
  }
})

it("speaks a sentence as soon as it's complete", () => {
  expect(nextSpeech("Sure! The tab", 0, false)).toEqual({
    text: "Sure!",
    end: 5,
  })
  expect(nextSpeech("Sure! The tab", 5, false)).toBeNull()
  expect(nextSpeech("It is 3.", 0, false)).toBeNull()
})

it("skips code but reads the text around it", () => {
  const reply =
    "Here it is:\n```python\nprint('Hi. There.')\n```\nWant to run it?"
  for (const step of [1, 5, 1000]) {
    expect(readAloud(reply, step)).toEqual(["Here it is:", "Want to run it?"])
  }
  expect(readAloud("```js\nunfinished")).toEqual([])
})

it("removes formatting", () => {
  expect(
    toSpokenText("## **Done** 🎉 with `my_file`, see [the docs](https://a.b)")
  ).toBe("Done with my file, see the docs")
  expect(readAloud("1. One\n2. Two\n\n---\n- _Three_")).toEqual([
    "One",
    "Two",
    "Three",
  ])
})

it("recognizes sounds that aren't an answer", () => {
  for (const text of ["", "Uh", "Um, hmm.", "Mm."]) {
    expect(isFiller(text), text).toBe(true)
  }
  for (const text of ["No.", "Um, yes", "Hi", "Home"]) {
    expect(isFiller(text), text).toBe(false)
  }
})
