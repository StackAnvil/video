import { Effect, Option } from "effect";

type Child = Pick<Bun.Subprocess, "exitCode" | "kill" | "exited">;

// A signal only requests shutdown. Wait for exit before releasing dependent resources.
export const stopChild = Effect.fn("stopChild")(function* (child: Child) {
  if (child.exitCode !== null) return;
  const wait = Effect.promise(() => child.exited).pipe(
    Effect.interruptible,
    Effect.timeoutOption("2 seconds"),
  );
  child.kill();
  const graceful = yield* wait;
  if (Option.isSome(graceful)) return;
  child.kill("SIGKILL");
  const forced = yield* wait;
  if (Option.isNone(forced))
    yield* Effect.logWarning("Child process did not exit after SIGKILL");
});
