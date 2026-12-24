import { expect, test } from "bun:test";
import { chunkText } from "@moritzbrantner/speed-reading/core";

import { placeInChunks, remainingMilliseconds, timeLeftLabel } from "./reading-place";

const text = "one two three four five six seven eight nine ten";

test("keeps the current word when the chunk size changes", () => {
  const single = chunkText(text, 1);
  const triple = chunkText(text, 3);
  const index = placeInChunks(single, 7, triple);
  expect(triple[index]?.words).toContain("eight");
  expect(placeInChunks(triple, index, single)).toBe(6);
  expect(placeInChunks(single, single.length, triple)).toBe(triple.length);
  expect(placeInChunks([], 0, [])).toBe(0);
});

test("stays inside the text when punctuation changes the number of words", () => {
  const spaces = chunkText("one - two - three", 1, "whitespace");
  const punctuation = chunkText("one - two - three", 1, "punctuation");
  expect(punctuation[placeInChunks(spaces, 4, punctuation)]?.text).toBe("three");
});

test("counts down the reading time", () => {
  expect(remainingMilliseconds(chunkText("one two."), 60)).toEqual([2_600, 1_600, 0]);
  expect(timeLeftLabel(2_600)).toBe("3 s left");
  expect(timeLeftLabel(61_000)).toBe("2 min left");
  expect(timeLeftLabel(3_900_000)).toBe("1 h 5 min left");
});
