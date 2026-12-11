import type { Client } from "discord.js";
import { deletePost, duePosts, recordFailure, recordSuccess, setPaused, setSchedule, type PostRow } from "./db.js";
import { MAX_FAILURES, sendPost } from "./posts.js";
import { nextSlot } from "./time.js";

const TICK_MS = 30_000;

/** Moves a repeating post to its next future slot, or returns false for a one-off post. */
function advance(post: PostRow): boolean {
  const next = nextSlot(post.anchor_at, post.repeat, post.timezone, post.runs, Math.floor(Date.now() / 1000));
  if (!next) return false;
  setSchedule(post.id, next.runs, next.at);
  return true;
}

async function runPost(client: Client, post: PostRow): Promise<void> {
  try {
    await sendPost(client, post);
  } catch (err) {
    const reason = (err as Error).message || "Unknown error";
    const failures = recordFailure(post.id, reason);
    console.warn(`[post ${post.id}] send failed (${failures}/${MAX_FAILURES}): ${reason}`);
    if (failures >= MAX_FAILURES) {
      // Give up on this slot and pause, so a broken channel doesn't retry forever.
      advance(post);
      setPaused(post.id, true); // keeps last_error so /post list can show why
    }
    return;
  }
  recordSuccess(post.id);
  // A post that was offline for several slots goes out once, late, then picks up the schedule.
  if (!advance(post)) deletePost(post.id);
}

async function tick(client: Client): Promise<void> {
  for (const post of duePosts()) await runPost(client, post);
}

export function startScheduler(client: Client): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await tick(client);
    } catch (err) {
      console.error("[scheduler]", err);
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(run, TICK_MS).unref();
}
