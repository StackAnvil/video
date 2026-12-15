import type { Caption } from "@remotion/captions";
import { Array as Arr, Effect, Schema } from "effect";
import type { NonEmptyReadonlyArray } from "effect/Array";

// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory.
export class CaptionTimingError extends Schema.TaggedError<
  CaptionTimingError,
  { readonly brand: unique symbol }
>()("CaptionTimingError", { message: Schema.String }) {}

export interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

/** Splits words into caption lines of at most 58 characters and 9 words, ending at sentences. */
function captionLines(words: readonly RegExpExecArray[]) {
  const lines: NonEmptyReadonlyArray<RegExpExecArray>[] = [];
  let line: RegExpExecArray[] = [];
  const flush = () => {
    if (Arr.isArrayNonEmpty(line)) lines.push(line);
    line = [];
  };
  for (const word of words) {
    if ([...line.map((part) => part[0]), word[0]].join(" ").length > 58)
      flush();
    line.push(word);
    if (/[.!?]$/u.test(word[0]) || line.length >= 9) flush();
  }
  flush();
  return lines;
}

function lineCaption(
  alignment: Alignment,
  line: NonEmptyReadonlyArray<RegExpExecArray>,
): Effect.Effect<Caption, CaptionTimingError> {
  const first = Arr.headNonEmpty(line);
  const last = Arr.lastNonEmpty(line);
  const startSeconds = alignment.character_start_times_seconds[first.index];
  const endSeconds =
    alignment.character_end_times_seconds[last.index + last[0].length - 1];
  if (startSeconds === undefined || endSeconds === undefined)
    return CaptionTimingError.make({ message: "Invalid caption timing" });
  const startMs = startSeconds * 1000;
  const endMs = endSeconds * 1000;
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    startMs < 0 ||
    endMs <= startMs
  )
    return CaptionTimingError.make({ message: "Invalid caption timing" });
  return Effect.succeed({
    text: line.map((word) => word[0]).join(" "),
    startMs,
    endMs,
    timestampMs: null,
    confidence: null,
  });
}

/** Builds captions whose boundaries follow the measured character timestamps. */
export function alignedCaptions(
  alignment: Alignment,
): Effect.Effect<Caption[], CaptionTimingError> {
  if (
    alignment.characters.length !==
      alignment.character_start_times_seconds.length ||
    alignment.characters.length !== alignment.character_end_times_seconds.length
  )
    return CaptionTimingError.make({ message: "Alignment lengths differ" });
  const words = Array.from(alignment.characters.join("").matchAll(/\S+/gu));
  return Effect.forEach(
    captionLines(words),
    (line) => lineCaption(alignment, line),
    { concurrency: 1 },
  );
}
function timestamp(ms: number, separator = ",") {
  const rounded = Math.round(ms);
  return `${String(Math.floor(rounded / 3_600_000)).padStart(2, "0")}:${String(Math.floor(rounded / 60_000) % 60).padStart(2, "0")}:${String(Math.floor(rounded / 1000) % 60).padStart(2, "0")}${separator}${String(rounded % 1000).padStart(3, "0")}`;
}
export function subtitles(captions: Caption[], vtt = false) {
  return `${vtt ? "WEBVTT\n\n" : ""}${captions.map((caption, index) => `${index + 1}\n${timestamp(caption.startMs, vtt ? "." : ",")} --> ${timestamp(caption.endMs, vtt ? "." : ",")}\n${caption.text.trim()}\n`).join("\n")}`;
}
