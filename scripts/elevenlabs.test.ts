import { afterEach, describe, expect, spyOn } from "bun:test";

import { ConfigProvider, Effect } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";

import { required } from "../src/required";
import { effectTest } from "../tests/effect-test";
import { elevenLabs, setting, type ElevenLabsRequest } from "./elevenlabs";

const withEnv =
  (env: Record<string, string>) =>
  <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient>) =>
    effect.pipe(
      Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch),
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnvRecord(env),
      ),
    );
const request: ElevenLabsRequest = {
  path: "music?output_format=auto",
  body: "{}",
  purpose: "music",
  timeoutSeconds: 5,
  rejected: (status) => `Eleven Music returned ${status}`,
};
const failure = (env: Record<string, string>, input = request) =>
  elevenLabs(input).pipe(
    withEnv(env),
    Effect.flip,
    Effect.map((error) => error.message),
  );

afterEach(() => {
  spyOn(globalThis, "fetch").mockRestore();
});

describe("settings", () => {
  effectTest(
    "fall back when the variable is missing",
    () =>
      Effect.gen(function* () {
        const fallback = yield* setting("STACKANVIL_MUSIC", "original").pipe(
          withEnv({}),
        );
        expect(fallback).toBe("original");
        const configured = yield* setting("STACKANVIL_MUSIC", "original").pipe(
          withEnv({ STACKANVIL_MUSIC: "elevenlabs" }),
        );
        expect(configured).toBe("elevenlabs");
      }),
    { layer: FetchHttpClient.layer },
  );
});

describe("ElevenLabs requests", () => {
  effectTest(
    "require a non-empty API key before any request",
    () =>
      Effect.gen(function* () {
        const fetch = spyOn(globalThis, "fetch");
        const missing = yield* failure({});
        expect(missing).toBe("Set ELEVENLABS_API_KEY to generate music");
        const empty = yield* failure({ ELEVENLABS_API_KEY: "" });
        expect(empty).toBe("Set ELEVENLABS_API_KEY to generate music");
        expect(fetch).not.toHaveBeenCalled();
      }),
    { layer: FetchHttpClient.layer },
  );
  effectTest(
    "send the key and return the response body",
    () =>
      Effect.gen(function* () {
        const fetch = spyOn(globalThis, "fetch").mockResolvedValue(
          new Response("audio", { headers: { "song-id": "song-1" } }),
        );
        const response = yield* elevenLabs(request).pipe(
          withEnv({ ELEVENLABS_API_KEY: "secret" }),
        );
        expect(new TextDecoder().decode(response.bytes)).toBe("audio");
        expect(response.headers.get("song-id")).toBe("song-1");
        const [url, init] = required(fetch.mock.calls[0], "fetch call");
        expect(url).toEqual(
          new URL("https://api.elevenlabs.io/v1/music?output_format=auto"),
        );
        expect(new Headers(init?.headers).get("xi-api-key")).toBe("secret");
      }),
    { layer: FetchHttpClient.layer },
  );
  effectTest(
    "report a rejected request with its status",
    () =>
      Effect.gen(function* () {
        spyOn(globalThis, "fetch").mockResolvedValue(
          new Response("quota", { status: 429 }),
        );
        const message = yield* failure({ ELEVENLABS_API_KEY: "secret" });
        expect(message).toBe("Eleven Music returned 429");
      }),
    { layer: FetchHttpClient.layer },
  );
  effectTest(
    "abort a request that exceeds the timeout",
    () =>
      Effect.gen(function* () {
        let aborted = false;
        const hanging = (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("aborted"));
            });
          });
        spyOn(globalThis, "fetch").mockImplementation(
          Object.assign(hanging, { preconnect: globalThis.fetch.preconnect }),
        );
        const message = yield* failure(
          { ELEVENLABS_API_KEY: "secret" },
          { ...request, timeoutSeconds: 0.01 },
        );
        expect(message).toBe("ElevenLabs music request timed out after 0.01s");
        expect(aborted).toBe(true);
      }),
    { layer: FetchHttpClient.layer },
  );
});
