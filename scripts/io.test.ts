import { describe, expect } from "bun:test";

import { Effect } from "effect";

import { emptyProduction } from "../src/production";
import { effectTest } from "../tests/effect-test";
import { decodeProduction, run } from "./io";

const failure = <A>(effect: Effect.Effect<A, { message: string }>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.message),
  );

describe("process helpers", () => {
  effectTest("run returns trimmed stdout", () =>
    Effect.gen(function* () {
      const output = yield* run(["sh", "-c", "echo ' ready '"]);
      expect(output).toBe("ready");
    }),
  );
  effectTest("run reports the exit failure with stderr", () =>
    Effect.gen(function* () {
      const message = yield* failure(
        run(["sh", "-c", "echo broken >&2; exit 3"]),
      );
      expect(message).toStartWith("sh failed: broken");
    }),
  );
  effectTest("run reports a command that cannot start", () =>
    Effect.gen(function* () {
      const message = yield* failure(
        run(["stackanvil-command-that-does-not-exist"]),
      );
      expect(message).toStartWith(
        "Cannot start stackanvil-command-that-does-not-exist",
      );
    }),
  );
});

describe("production manifest", () => {
  const clip = {
    file: "media/footage/intro.mp4",
    sha256: "abc",
    duration: 4,
    reviewed: true,
    provenance: "Lab capture",
    recordedAt: "2026-01-01T00:00:00.000Z",
    portraitMenus: [
      { from: 0, to: 1, focus: { x: 0, y: 0, width: 1, height: 1 } },
    ],
  };
  effectTest("accepts a saved manifest", () =>
    Effect.gen(function* () {
      const production = {
        clips: { intro: clip },
        voices: {
          intro: {
            file: "media/voiceover/intro.wav",
            sha256: "def",
            text: "Hello",
            duration: 2,
            captions: [
              {
                text: "Hello",
                startMs: 0,
                endMs: 400,
                timestampMs: null,
                confidence: null,
              },
            ],
          },
        },
      };
      const decoded = yield* decodeProduction(production);
      expect(decoded).toEqual(production);
      const empty = yield* decodeProduction(emptyProduction);
      expect(empty).toEqual(emptyProduction);
    }),
  );
  effectTest("rejects a clip without a hash", () =>
    Effect.gen(function* () {
      const { sha256: _, ...unhashed } = clip;
      const message = yield* failure(
        decodeProduction({ clips: { intro: unhashed }, voices: {} }),
      );
      expect(message).toStartWith("production.local.json is malformed");
    }),
  );
});
