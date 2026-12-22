import { act, create } from "react-test-renderer";
import { expect, test } from "bun:test";
import { useState } from "react";

import { createReadingSession, type ReadingSession } from "./session";
import {
  createEmptyPersistedReaderState,
  createReadingDocument,
  updatePersistedReaderState,
  type PersistedReaderState,
  type ReaderPersistence,
} from "./persistence";
import {
  useDurableSpeedReader,
  useReadingSession,
  useSpeedReader,
  type DurableSpeedReaderController,
  type ReadingSessionController,
} from "./react";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let controller: ReadingSessionController | undefined;
let durableController: DurableSpeedReaderController | undefined;

const initialDurableDocument = createReadingDocument({
  id: "draft",
  title: "Draft",
  text: "fallback words",
  source: "plain-text",
  updatedAt: "2026-08-29T10:00:00.000Z",
});

function UncontrolledHarness() {
  controller = useReadingSession({ initialSession: createReadingSession("one two") });
  return null;
}

function ControlledHarness() {
  const [session, setSession] = useState(createReadingSession("one two"));
  controller = useReadingSession({ session, onSessionChange: setSession });
  return null;
}

function harnessStatus(playing: boolean, completed: boolean): ReadingSession["status"] {
  if (playing) {
    return "playing";
  }
  return completed ? "complete" : "paused";
}

function TextHarness({ text }: { text: string }) {
  const reader = useSpeedReader(text);
  controller = {
    dispatch: () => {},
    snapshot: {
      chunks: reader.chunks,
      currentChunk: reader.currentChunk,
      progress: reader.progress,
      session: {
        version: 1,
        text,
        settings: reader.settings,
        chunkIndex: reader.progress.chunkIndex,
        status: harnessStatus(reader.isPlaying, reader.progress.completed),
      } satisfies ReadingSession,
    },
  };
  return null;
}

function DurableHarness({ persistence }: Readonly<{ persistence: ReaderPersistence }>) {
  durableController = useDurableSpeedReader({
    initialDocument: initialDurableDocument,
    persistence,
    now: () => "2026-08-29T11:00:00.000Z",
  });
  return null;
}

test("controlled and uncontrolled controllers share transition semantics", () => {
  let uncontrolled: ReturnType<typeof create>;
  act(() => {
    uncontrolled = create(<UncontrolledHarness />);
  });
  act(() => controller?.dispatch({ type: "play" }));
  expect(controller?.snapshot.session.status).toBe("playing");
  act(() => uncontrolled!.unmount());

  let controlled: ReturnType<typeof create>;
  act(() => {
    controlled = create(<ControlledHarness />);
  });
  act(() => controller?.dispatch({ type: "play" }));
  expect(controller?.snapshot.session.status).toBe("playing");
  act(() => controlled!.unmount());
});

test("the convenience hook resets when its text input changes", () => {
  let renderer: ReturnType<typeof create>;
  act(() => {
    renderer = create(<TextHarness text="one two" />);
  });
  expect(controller?.snapshot.progress.totalChunks).toBe(2);

  act(() => {
    renderer!.update(<TextHarness text="naïve café 東京" />);
  });
  expect(controller?.snapshot.progress.totalChunks).toBe(3);
  act(() => renderer!.unmount());
});

test("the durable controller restores validated progress paused and saves later changes", async () => {
  const document = createReadingDocument({
    id: "persisted",
    title: "Persisted",
    text: "one two three four",
    source: "plain-text",
    updatedAt: "2026-08-29T10:00:00.000Z",
  });
  const session = createReadingSession(document.text, { wordsPerMinute: 450 });
  const progressed = { ...session, chunkIndex: 2, status: "playing" as const };
  const persisted = updatePersistedReaderState(
    createEmptyPersistedReaderState(),
    document,
    progressed,
    "2026-08-29T10:00:00.000Z",
  );
  let saved: PersistedReaderState | undefined;
  const persistence: ReaderPersistence = {
    async load() {
      return persisted;
    },
    async save(state) {
      saved = state;
    },
  };
  let renderer: ReturnType<typeof create> | undefined;

  await act(async () => {
    renderer = create(<DurableHarness persistence={persistence} />);
    await Promise.resolve();
  });

  expect(durableController?.document.id).toBe("persisted");
  expect(durableController?.progress.chunkIndex).toBe(2);
  expect(durableController?.isPlaying).toBeFalse();
  expect(durableController?.settings.wordsPerMinute).toBe(450);

  await act(async () => {
    durableController?.seek(3);
    await Promise.resolve();
  });
  expect(saved?.progress[0]).toMatchObject({ documentId: "persisted", chunkIndex: 3 });
  act(() => renderer?.unmount());
});

test("transient reading text preserves the durable source document", async () => {
  let saved: PersistedReaderState | undefined;
  const persistence: ReaderPersistence = {
    async load() {
      return undefined;
    },
    async save(state) {
      saved = state;
    },
  };
  let renderer: ReturnType<typeof create> | undefined;

  await act(async () => {
    renderer = create(<DurableHarness persistence={persistence} />);
    await Promise.resolve();
  });

  await act(async () => {
    durableController?.setReadingText("projected reading only");
    await Promise.resolve();
  });

  expect(durableController?.document.text).toBe("fallback words");
  expect(durableController?.chunks.map((chunk) => chunk.text)).toEqual([
    "projected",
    "reading",
    "only",
  ]);
  expect(saved?.recentDocuments[0]?.text).toBe("fallback words");
  act(() => renderer?.unmount());
});

test("the durable controller remains usable when persistence rejects", async () => {
  const persistence: ReaderPersistence = {
    async load() {
      throw new Error("read failed");
    },
    async save() {
      throw new Error("write failed");
    },
  };
  let renderer: ReturnType<typeof create> | undefined;

  await act(async () => {
    renderer = create(<DurableHarness persistence={persistence} />);
    await Promise.resolve();
  });
  act(() => durableController?.seek(1));

  expect(durableController?.document.text).toBe("fallback words");
  expect(durableController?.progress.chunkIndex).toBe(1);
  expect(durableController?.restored).toBeTrue();
  act(() => renderer?.unmount());
});

function RerenderHarness({ session }: Readonly<{ session: ReadingSession }>) {
  controller = useReadingSession({ initialSession: session });
  return null;
}

test("re-rendering during playback does not restart the current chunk's time", async () => {
  // 600 words per minute: one word every 100 ms.
  const session = {
    ...createReadingSession("one two three", { wordsPerMinute: 600 }),
    status: "playing" as const,
  };
  let renderer: ReturnType<typeof create> | undefined;
  act(() => {
    renderer = create(<RerenderHarness session={session} />);
  });

  const deadline = performance.now() + 160;
  while (performance.now() < deadline) {
    await act(async () => {
      renderer?.update(<RerenderHarness session={session} />);
      await Bun.sleep(20);
    });
  }

  expect(controller?.snapshot.session.chunkIndex).toBeGreaterThanOrEqual(1);
  act(() => renderer?.unmount());
});

test("settings changed together are all applied", () => {
  let renderer: ReturnType<typeof create> | undefined;
  act(() => {
    renderer = create(<RerenderHarness session={createReadingSession("one two three four")} />);
  });
  act(() => {
    controller?.dispatch({ type: "set-wpm", wordsPerMinute: 450 });
    controller?.dispatch({ type: "set-chunk-size", chunkSize: 2 });
    controller?.dispatch({ type: "set-segmentation", segmentation: "punctuation" });
  });

  expect(controller?.snapshot.session.settings).toEqual({
    wordsPerMinute: 450,
    chunkSize: 2,
    segmentation: "punctuation",
  });
  act(() => renderer?.unmount());
});
