import { runMain } from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Cause, Effect, FileSystem, Layer, Path, Schema } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";

import { emptyProduction, type Production } from "../src/production";

// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory.
export class ToolError extends Schema.TaggedError<
  ToolError,
  { readonly brand: unique symbol }
>()("ToolError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Unknown),
}) {}

const encodeJsonText = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Unknown),
);
const encodeIndentedJsonText = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Unknown, { space: 2 }),
);

/** Encodes a value as JSON text. Invalid input fails with a tool error. */
export const encodeJson = (value: unknown) =>
  encodeJsonText(value).pipe(
    Effect.mapError((cause) =>
      ToolError.make({ message: "Could not encode JSON", cause }),
    ),
  );
/** Encodes a value as JSON text indented by two spaces. */
export const encodeIndentedJson = (value: unknown) =>
  encodeIndentedJsonText(value).pipe(
    Effect.mapError((cause) =>
      ToolError.make({ message: "Could not encode formatted JSON", cause }),
    ),
  );

export const reason = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

/** Wraps a promise-based call and names it in the failure message. */
export const io = <A>(
  label: string,
  task: (signal: AbortSignal) => Promise<A>,
) =>
  Effect.tryPromise({
    try: task,
    catch: (cause) =>
      ToolError.make({ message: `${label}: ${reason(cause)}`, cause }),
  });

export const fail = (message: string) =>
  Effect.fail(ToolError.make({ message }));

/** The Bun file system, path and process services and the fetch HTTP client for scripts. */
export const scriptLayer = Layer.merge(
  BunServices.layer,
  FetchHttpClient.layer,
);

/**
 * Runs a script at the edge with `scriptLayer` and reports typed failures
 * without a stack. Defects go to stderr. SIGINT and SIGTERM interrupt the
 * program, so scoped processes stop before it exits.
 */
export const main = (
  program: Effect.Effect<
    unknown,
    ToolError,
    BunServices.BunServices | HttpClient.HttpClient
  >,
): void => {
  runMain(
    program.pipe(
      // oxlint-disable-next-line effecttsgo/strict-effect-provide -- main is the single entry point of every script, so it provides scriptLayer once for the whole program.
      Effect.provide(scriptLayer),
      Effect.catchTag("ToolError", (error) =>
        Effect.sync(() => {
          process.stderr.write(`${error.message}\n`);
          process.exitCode = 1;
        }),
      ),
      Effect.tapCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.sync(() => process.stderr.write(`${Cause.pretty(cause)}\n`)),
      ),
    ),
    { disableErrorReporting: true },
  );
};

/** Decodes unknown input and turns schema issues into a ToolError. */
export const decode =
  <S extends Schema.Decoder<unknown>>(schema: S, label: string) =>
  (input: unknown): Effect.Effect<S["Type"], ToolError> =>
    Schema.decodeUnknownEffect(schema)(input).pipe(
      Effect.mapError((cause) =>
        ToolError.make({ message: `${label}: ${cause.message}`, cause }),
      ),
    );

const Finite = Schema.Finite;
const Focus = Schema.Struct({
  x: Finite,
  y: Finite,
  width: Finite,
  height: Finite,
});
const Caption = Schema.Struct({
  text: Schema.String,
  startMs: Finite,
  endMs: Finite,
  timestampMs: Schema.NullOr(Finite),
  confidence: Schema.NullOr(Finite),
  pageBreakAfter: Schema.optionalKey(Schema.Boolean),
});
const Asset = {
  file: Schema.String,
  sha256: Schema.String,
  duration: Finite,
};
const ProductionManifest = Schema.Struct({
  clips: Schema.Record(
    Schema.String,
    Schema.Struct({
      ...Asset,
      reviewed: Schema.Boolean,
      provenance: Schema.String,
      recordedAt: Schema.String,
      focus: Schema.optionalKey(Focus),
      portraitMenus: Schema.Struct({
        from: Finite,
        to: Finite,
        focus: Focus,
      }).pipe(Schema.Array, Schema.mutable, Schema.optionalKey),
    }),
  ),
  voices: Schema.Record(
    Schema.String,
    Schema.Struct({
      ...Asset,
      text: Schema.String,
      captions: Caption.pipe(Schema.Array, Schema.mutable),
    }),
  ),
  music: Schema.optionalKey(
    Schema.Struct({ ...Asset, license: Schema.String }),
  ),
});
export const decodeProduction = (
  input: unknown,
): Effect.Effect<Production, ToolError> =>
  decode(ProductionManifest, "production.local.json is malformed")(input);

/** Resolves path segments against the project directory, one level above `scripts/`. */
export const projectPath = Effect.fnUntraced(function* (
  ...segments: readonly string[]
) {
  const path = yield* Path.Path;
  return path.resolve(import.meta.dirname, "..", ...segments);
});
const manifest = projectPath("production.local.json");

export const exists = (path: string) =>
  io(`Check ${path}`, () => Bun.file(path).exists());
export const readJson = (path: string) =>
  io(`Read ${path}`, (): Promise<unknown> => Bun.file(path).json());
export const write = (
  path: string,
  data: string | Uint8Array | ArrayBuffer | Buffer,
) => io(`Write ${path}`, () => Bun.write(path, data));
/** Maps a platform failure to a ToolError that names the operation. */
const platformFailure =
  (label: string) =>
  <A, E extends Error, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.mapError((cause) =>
        ToolError.make({ message: `${label}: ${cause.message}`, cause }),
      ),
    );

export const move = (from: string, to: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.rename(from, to);
  }).pipe(platformFailure(`Move ${from}`));

export const load = Effect.fnUntraced(function* () {
  const path = yield* manifest;
  if (!(yield* exists(path))) return structuredClone(emptyProduction);
  const input = yield* readJson(path);
  return yield* decodeProduction(input);
});
export const save = Effect.fnUntraced(function* (production: Production) {
  const path = yield* manifest;
  const temporary = `${path}.tmp`;
  const text = yield* encodeIndentedJson(production);
  yield* write(temporary, `${text}\n`);
  yield* move(temporary, path);
});
export const hash = (path: string) =>
  io(`Hash ${path}`, () => Bun.file(path).arrayBuffer()).pipe(
    Effect.map((bytes) =>
      new Bun.CryptoHasher("sha256")
        .update(new Uint8Array(bytes))
        .digest("hex"),
    ),
  );

/** Starts a process that is killed if the scope closes before it exits. */
export const spawn = <
  const Out extends Bun.Spawn.Readable = "pipe",
  const Err extends Bun.Spawn.Readable = "inherit",
>(
  command: [string, ...string[]],
  options: Bun.Spawn.SpawnOptions<"ignore", Out, Err> = {},
) =>
  Effect.acquireRelease(
    projectPath().pipe(
      Effect.flatMap((root) =>
        Effect.try({
          try: () => Bun.spawn(command, { cwd: root, ...options }),
          catch: (cause) =>
            ToolError.make({
              message: `Cannot start ${command[0]}: ${reason(cause)}`,
              cause,
            }),
        }),
      ),
    ),
    (child) =>
      Effect.sync(() => {
        if (child.exitCode === null) child.kill();
      }),
  );

/** Runs a command and returns its trimmed stdout. */
export const run = Effect.fnUntraced(function* (
  command: [string, ...string[]],
) {
  const child = yield* spawn(command, { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = yield* Effect.all(
    [
      io(command[0], () => new Response(child.stdout).text()),
      io(command[0], () => new Response(child.stderr).text()),
      io(command[0], () => child.exited),
    ],
    { concurrency: "unbounded" },
  );
  if (code !== 0)
    return yield* fail(`${command[0]} failed: ${stderr.slice(-1500)}`);
  return stdout.trim();
}, Effect.scoped);

export const mediaDuration = Effect.fnUntraced(function* (path: string) {
  const output = yield* run([
    "ffprobe",
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    path,
  ]);
  const result = Number(output);
  if (!Number.isFinite(result) || result <= 0)
    return yield* fail("Invalid media duration");
  return result;
});
const createDirectory = (path: string, label: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.makeDirectory(path, { recursive: true });
  }).pipe(platformFailure(`Create ${label}`));
/** Creates an absolute or cwd-relative directory and its parents. */
export const makeDirectory = (path: string) => createDirectory(path, path);
/** Creates a project-relative directory and its parents. */
export const directory = (path: string) =>
  projectPath(path).pipe(
    Effect.flatMap((resolved) => createDirectory(resolved, path)),
  );
