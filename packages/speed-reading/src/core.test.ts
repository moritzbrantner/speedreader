import { describe, expect, test } from "bun:test";

import {
  chunkText,
  millisecondsForChunk,
  millisecondsPerChunk,
  pivotIndex,
  progressFor,
  segmentsFromText,
} from "./core";

describe("chunkText", () => {
  test("normalizes whitespace and retains deterministic chunk order", () => {
    expect(chunkText("One  two\nthree", 2)).toEqual([
      { index: 0, text: "One two", words: ["One", "two"], pivot: 2 },
      { index: 1, text: "three", words: ["three"], pivot: 1 },
    ]);
  });

  test("rejects an invalid chunk size", () => {
    expect(() => chunkText("one", 0)).toThrow("chunkSize must be a positive integer");
  });
});

test("pivot uses a stable optimal-recognition-point approximation", () => {
  expect(pivotIndex("reading")).toBe(2);
  expect(pivotIndex("")).toBe(0);
});

test("pivot never splits a surrogate pair", () => {
  for (const { text, pivot } of chunkText("😀 a😀 😀😀😀 𝒳𝒴")) {
    const focus = String.fromCodePoint(text.codePointAt(pivot) ?? 0);
    const pieces = [text.slice(0, pivot), focus, text.slice(pivot + focus.length)];
    expect(pieces.join("")).toBe(text);
    expect(pieces.every((piece) => !/\p{Surrogate}/u.test(piece))).toBeTrue();
  }
});

test("punctuation-aware segmentation keeps numbers", () => {
  const segments = (text: string) => segmentsFromText(text, "punctuation");
  expect(segments("In 2026, prices rose 3.5% to $1,200.")).toEqual([
    "In", "2026,", "prices", "rose", "3.5%", "to", "$1,200.",
  ]);
  expect(segments("At 10:30 (room 4) we met: 5€!")).toEqual([
    "At", "10:30", "room", "4", "we", "met:", "5€!",
  ]);
});

test("pacing scales with the number of words in a chunk", () => {
  expect(millisecondsPerChunk(300, 2)).toBe(400);
});

test("punctuation-aware pacing keeps the whitespace path available", () => {
  const [chunk] = chunkText("Stop!", 1);
  expect(millisecondsForChunk(chunk, 300)).toBe(320);
  expect(segmentsFromText("hello, world!", "punctuation")).toEqual(["hello,", "world!"]);
});

test("progress clamps seeks and marks completion", () => {
  const chunks = chunkText("one two three", 1);
  expect(progressFor(chunks, 8)).toEqual({ chunkIndex: 3, completed: true, totalChunks: 3 });
});
