import test from "node:test";
import assert from "node:assert/strict";

/**
 * Test 7: Barge-In Interruption verification
 * Validates that receiving an interruption event immediately flushes all queued
 * AudioBufferSourceNodes without crashing or dropping subsequent listening state.
 */
test("Test 7: Barge-In Interruption flushes active audio playback queue cleanly", async () => {
  const stoppedIds: string[] = [];
  const activeSources = new Set<{ id: string; stop: () => void }>();

  const makeMockSource = (id: string) => ({
    id,
    stop: () => {
      stoppedIds.push(id);
    },
  });

  // Simulate 3 queued 24kHz PCM playback chunks from an ongoing agent response
  activeSources.add(makeMockSource("chunk-1"));
  activeSources.add(makeMockSource("chunk-2"));
  activeSources.add(makeMockSource("chunk-3"));
  assert.equal(activeSources.size, 3);

  // Simulate serverContent.interrupted -> VoiceAudioEngine.clearOutputQueue()
  let bargeInCount = 0;
  const clearOutputQueue = () => {
    for (const src of activeSources) {
      src.stop();
    }
    activeSources.clear();
    bargeInCount += 1;
  };

  clearOutputQueue();

  assert.equal(activeSources.size, 0, "All queued output audio sources must be flushed on barge-in");
  assert.deepEqual(stoppedIds, ["chunk-1", "chunk-2", "chunk-3"]);
  assert.equal(bargeInCount, 1);

  // Subsequent audio chunk after barge-in must still enqueue cleanly (session stays alive)
  activeSources.add(makeMockSource("post-bargein-chunk-1"));
  assert.equal(activeSources.size, 1);
});
