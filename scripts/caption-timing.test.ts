import { describe, expect, test } from "bun:test";

import { Array as Arr, Effect } from "effect";

import { FPS, TRANSITION, VOICE_DELAY, VOICE_TAIL } from "../src/config";
import {
  duration,
  chapters,
  emptyProduction,
  readiness,
  timeline,
} from "../src/production";
import { effectTest } from "../tests/effect-test";
import { alignedCaptions, subtitles } from "./caption-timing";

describe("production timing", () => {
  test("adjacent scenes overlap only by the transition duration", () => {
    const entries = timeline(emptyProduction);
    for (const [previous, entry] of Arr.zip(entries, Arr.drop(entries, 1)))
      expect(entry.start).toBe(previous.start + previous.frames - TRANSITION);
    const last = entries.at(-1);
    expect(last).toBeDefined();
    expect(duration(emptyProduction)).toBe(
      (last?.start ?? Number.NaN) + (last?.frames ?? 0),
    );
  });
  test("long narration extends a scene and shifts later scenes", () => {
    const production = structuredClone(emptyProduction);
    const [first] = timeline(production);
    expect(first).toBeDefined();
    production.voices[first?.scene.id ?? ""] = {
      file: "voice.wav",
      sha256: "",
      text: "",
      duration: 20,
      captions: [],
    };
    expect(timeline(production)[0]?.frames).toBe(
      20 * FPS + VOICE_DELAY + VOICE_TAIL + TRANSITION,
    );
    expect(duration(production)).toBeGreaterThan(duration(emptyProduction));
  });
  test("every speech sequence retains its complete final frame and tail", () => {
    const production = structuredClone(emptyProduction);
    for (const { scene } of timeline(production)) {
      production.voices[scene.id] = {
        file: "",
        sha256: "",
        text: "",
        duration: 25.013,
        captions: [],
      };
    }
    for (const entry of timeline(production)) {
      const voice = production.voices[entry.scene.id];
      expect(voice).toBeDefined();
      const voiceEnd =
        entry.start +
        VOICE_DELAY +
        Math.ceil((voice?.duration ?? 0) * FPS) +
        VOICE_TAIL;
      expect(entry.start + entry.frames - TRANSITION).toBeGreaterThanOrEqual(
        voiceEnd,
      );
    }
  });
  test("each edition uses only its own voices and extends independently", () => {
    const production = structuredClone(emptyProduction);
    const landscapeBefore = duration(production);
    const shortBefore = duration(production, "vertical");
    const [firstShort] = timeline(production, "vertical");
    expect(firstShort).toBeDefined();
    production.voices[firstShort?.scene.id ?? ""] = {
      file: "",
      sha256: "",
      text: "",
      duration: 30.01,
      captions: [],
    };
    expect(duration(production)).toBe(landscapeBefore);
    expect(duration(production, "vertical")).toBeGreaterThan(shortBefore);
    const selected = timeline(production, "vertical");
    for (const [previous, entry] of Arr.zip(selected, Arr.drop(selected, 1)))
      expect(entry.start).toBe(previous.start + previous.frames - TRANSITION);
  });
  test("incomplete production cannot pass publication checks", () => {
    expect(readiness(emptyProduction).length).toBeGreaterThan(0);
  });
  test("rounded chapter timestamps leave at least ten seconds per chapter", () => {
    const entries = chapters(emptyProduction);
    expect(entries.length).toBeGreaterThanOrEqual(3);
    expect(entries[0]?.seconds).toBe(0);
    for (const entry of entries) {
      const timelineEntry = timeline(emptyProduction).find(
        ({ scene }) => scene.id === entry.scene.id,
      );
      expect(timelineEntry).toBeDefined();
      const start = timelineEntry?.start ?? Number.NaN;
      expect(entry.seconds * FPS).toBeGreaterThanOrEqual(start);
      expect(entry.seconds * FPS).toBeLessThan(start + FPS);
    }
    for (const [previous, entry] of Arr.zip(entries, Arr.drop(entries, 1)))
      expect(entry.seconds - previous.seconds).toBeGreaterThanOrEqual(10);
    const lastSeconds = entries.at(-1)?.seconds;
    expect(lastSeconds).toBeDefined();
    expect(
      Math.floor(duration(emptyProduction) / FPS) - (lastSeconds ?? Number.NaN),
    ).toBeGreaterThanOrEqual(10);
  });
});

describe("speech alignment", () => {
  effectTest("caption boundaries follow measured character timestamps", () =>
    Effect.gen(function* () {
      const characters = Array.from(
        "one two three four five six seven eight nine ten",
      );
      const captions = yield* alignedCaptions({
        characters,
        character_start_times_seconds: characters.map((_, i) => i * 0.1),
        character_end_times_seconds: characters.map((_, i) => (i + 1) * 0.1),
      });
      expect(captions).toHaveLength(2);
      const [first, second] = captions;
      expect(first?.startMs).toBe(0);
      expect(first?.endMs).toBe(4400);
      expect(second?.startMs).toBe(4500);
      expect(second?.endMs).toBeCloseTo(4800);
    }),
  );
  effectTest("invalid alignment cannot create subtitles", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        alignedCaptions({
          characters: ["a"],
          character_start_times_seconds: [],
          character_end_times_seconds: [],
        }),
      );
      expect(error.message).toBe("Alignment lengths differ");
    }),
  );
  test("subtitle timestamps carry milliseconds into the next minute", () => {
    const result = subtitles([
      {
        text: "",
        startMs: 59_999.7,
        endMs: 61_000,
        timestampMs: null,
        confidence: null,
      },
    ]);
    const times = result.split("\n")[1]?.split(" --> ");
    expect(times).toEqual(["00:01:00,000", "00:01:01,000"]);
  });
});
