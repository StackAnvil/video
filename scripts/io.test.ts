import { describe, expect } from "bun:test";

import { Effect, FileSystem, Path } from "effect";

import { emptyProduction } from "../src/production";
import { effectTest } from "../tests/effect-test";
import {
  decodeProduction,
  makeDirectory,
  move,
  projectPath,
  run,
  scriptLayer,
} from "./io";

const failure = <A, R>(effect: Effect.Effect<A, { message: string }, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.message),
  );

describe("process helpers", () => {
  effectTest(
    "run returns trimmed stdout",
    () =>
      Effect.gen(function* () {
        const output = yield* run(["sh", "-c", "echo ' ready '"]);
        expect(output).toBe("ready");
      }),
    { layer: scriptLayer },
  );
  effectTest(
    "run reports the exit code without child output",
    () =>
      Effect.gen(function* () {
        const message = yield* failure(
          run(["sh", "-c", "echo private-marker >&2; exit 3"]),
        );
        expect(message).toBe("sh exited with status 3");
      }),
    { layer: scriptLayer },
  );
  effectTest(
    "run reports a command that cannot start",
    () =>
      Effect.gen(function* () {
        const message = yield* failure(
          run(["stackanvil-command-that-does-not-exist"]),
        );
        expect(message).toStartWith(
          "Cannot start stackanvil-command-that-does-not-exist",
        );
      }),
    { layer: scriptLayer },
  );
});

describe("file helpers", () => {
  effectTest(
    "projectPath resolves against the project directory",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const root = yield* projectPath();
        const media = yield* projectPath("public", "media");
        expect(media).toBe(path.join(root, "public", "media"));
        expect(path.basename(path.dirname(import.meta.path))).toBe("scripts");
        expect(root).toBe(path.dirname(path.dirname(import.meta.path)));
      }),
    { layer: scriptLayer },
  );
  effectTest(
    "makeDirectory creates parents and move renames a file",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fs.makeTempDirectoryScoped();
        const nested = path.join(base, "a", "b");
        yield* makeDirectory(nested);
        const from = path.join(nested, "from.txt");
        const to = path.join(nested, "to.txt");
        yield* fs.writeFileString(from, "data");
        yield* move(from, to);
        const moved = yield* fs.readFileString(to);
        const sourceLeft = yield* fs.exists(from);
        expect(moved).toBe("data");
        expect(sourceLeft).toBe(false);
      }),
    { layer: scriptLayer },
  );
  effectTest(
    "move reports a missing file with the source path",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fs.makeTempDirectoryScoped();
        const from = path.join(base, "missing.txt");
        const message = yield* failure(move(from, path.join(base, "to.txt")));
        expect(message).toStartWith(`Move ${from}: `);
      }),
    { layer: scriptLayer },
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
