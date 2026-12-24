import { millisecondsForChunk, type ReaderChunk } from "@moritzbrantner/speed-reading/core";

/**
 * The chunk that holds the current word after the same text was split differently. Splitting at
 * punctuation can change the number of words; the place is then kept proportionally.
 */
export function placeInChunks(
  previous: readonly ReaderChunk[],
  chunkIndex: number,
  next: readonly ReaderChunk[],
): number {
  const previousWords = wordCount(previous);
  if (previousWords === 0) { return 0; }
  if (chunkIndex >= previous.length) { return next.length; }

  const wordsRead = wordCount(previous.slice(0, chunkIndex));
  const target = Math.floor((wordsRead * wordCount(next)) / previousWords);
  let wordsPassed = 0;
  for (const chunk of next) {
    wordsPassed += chunk.words.length;
    if (wordsPassed > target) { return chunk.index; }
  }
  return Math.max(0, next.length - 1);
}

/** Reading time left at the start of every chunk, with a final 0 for the end of the text. */
export function remainingMilliseconds(
  chunks: readonly ReaderChunk[],
  wordsPerMinute: number,
): readonly number[] {
  const remaining = Array.from({ length: chunks.length + 1 }, () => 0);
  for (let index = chunks.length - 1; index >= 0; index -= 1) {
    remaining[index] = remaining[index + 1] + millisecondsForChunk(chunks[index], wordsPerMinute);
  }
  return remaining;
}

export function timeLeftLabel(milliseconds: number): string {
  const seconds = Math.ceil(milliseconds / 1_000);
  if (seconds < 60) { return `${seconds} s left`; }
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) { return `${minutes} min left`; }
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
}

function wordCount(chunks: readonly ReaderChunk[]): number {
  return chunks.reduce((total, chunk) => total + chunk.words.length, 0);
}
