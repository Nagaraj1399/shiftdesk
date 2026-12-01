import { test, expect } from "@playwright/test";

const APP_URL = process.env.E2E_BASE_URL || "http://localhost:3000";

test.describe("ShiftDesk AI Browser Voice E2E", () => {
  test.use({
    permissions: ["microphone"],
    launchOptions: {
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
      ],
    },
  });

  test("routine query updates transcript without triggering ESCALATED banner", async ({ page }) => {
    await page.goto(APP_URL);
    await expect(page.getByText("ShiftDesk AI", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Check booking BK-1001" }).click();
    await expect(page.locator("[data-testid='escalation-banner']")).toHaveCount(0);
    await expect(page.getByText("BK-1001")).toBeVisible({ timeout: 10000 });
  });

  test("frustrated caller triggers ESCALATED banner within bounded latency", async ({ page }) => {
    await page.goto(APP_URL);
    const t0 = Date.now();

    await page.getByRole("button", { name: "Trigger A2A escalation" }).click();
    const banner = page.locator("[data-testid='escalation-banner']");
    await expect(banner).toBeVisible({ timeout: 10000 });
    await expect(banner).toContainText("ESCALATED");

    const latencyMs = Date.now() - t0;
    expect(latencyMs).toBeLessThan(10000);
  });

  test("websocket disconnect displays explicit reconnect error banner", async ({ page }) => {
    await page.routeWebSocket(/\/ws\/voice\//, (ws) => {
      ws.onMessage(() => {});
      ws.send(
        JSON.stringify({
          type: "sidecar",
          error: "disconnected",
          message: "Simulated mid-call websocket drop",
        })
      );
      ws.close();
    });

    await page.goto(APP_URL);
    await page.getByRole("button", { name: "Start Live Voice" }).click();

    const errorBanner = page.locator("[data-testid='voice-error-banner']");
    await expect(errorBanner).toBeVisible({ timeout: 5000 });
    await expect(errorBanner).toContainText("Reconnect Voice");
  });

  test("Test 7: barge-in mid-playback flushes audio output queue and keeps session listening", async ({
    page,
  }) => {
    // 24kHz 16-bit PCM silence/tone chunk (2400 samples = 100ms)
    const pcmChunkBase64 = Buffer.alloc(4800, 1).toString("base64");
    const receivedTexts: string[] = [];

    await page.routeWebSocket(/\/ws\/voice\//, (ws) => {
      ws.send(
        JSON.stringify({
          type: "ready",
          escalated: false,
        })
      );

      // Simulate agent speaking audio mid-turn
      setTimeout(() => {
        ws.send(JSON.stringify({ type: "interim_agent", text: "Checking booking BK-1001..." }));
        ws.send(JSON.stringify({ type: "audio", audio: pcmChunkBase64 }));
        ws.send(JSON.stringify({ type: "audio", audio: pcmChunkBase64 }));
      }, 150);

      ws.onMessage((raw) => {
        try {
          const parsed = JSON.parse(raw.toString()) as { text?: string };
          if (parsed.text) {
            receivedTexts.push(parsed.text);
            // Mid-playback interruption triggers serverContent.interrupted -> client flushes queue
            ws.send(JSON.stringify({ type: "interrupted" }));
            ws.send(
              JSON.stringify({
                type: "sidecar",
                escalated: false,
                transcript: "Sure, checking SKU-101 instead.",
                context: {
                  sessionId: "bargein-e2e",
                  turns: [
                    { id: "t1", speaker: "caller", text: parsed.text, ts: Date.now() },
                    {
                      id: "t2",
                      speaker: "agent",
                      agentRole: "front",
                      text: "Sure, checking SKU-101 instead.",
                      ts: Date.now(),
                    },
                  ],
                  customerName: null,
                  detectedLanguage: "en",
                  sentimentScore: 0.08,
                  sentimentHistory: [],
                  escalated: false,
                  escalationReason: null,
                  escalatedAt: null,
                  activeAgent: "front",
                  escalationThreshold: -0.5,
                },
              })
            );
          }
        } catch {
          // ignore binary/audio frames
        }
      });
    });

    await page.goto(APP_URL);
    await page.getByRole("button", { name: "Start Live Voice" }).click();
    await expect(page.getByText("Gemini Live Connected")).toBeVisible({ timeout: 5000 });

    // Wait until agent audio chunks are actively queued
    await page.waitForFunction(() => {
      const dbg = (window as unknown as { __shiftdeskAudioDebug?: { activeSources: number } })
        .__shiftdeskAudioDebug;
      return dbg && dbg.activeSources > 0;
    });

    // Inject second caller input mid-playback (barge-in)
    await page
      .getByPlaceholder(/Type a caller utterance/i)
      .fill("Wait, check SKU-101 instead");
    await page.getByRole("button", { name: "Send Turn" }).click();

    // Assert output playback queue was flushed (0 active sources) and bargeInCount >= 1
    await page.waitForFunction(() => {
      const dbg = (
        window as unknown as {
          __shiftdeskAudioDebug?: { activeSources: number; bargeInCount: number };
        }
      ).__shiftdeskAudioDebug;
      return dbg && dbg.activeSources === 0 && dbg.bargeInCount >= 1;
    });

    // Session stays connected and processes the interrupting turn
    await expect(page.getByText("Gemini Live Connected")).toBeVisible();
    await expect(page.getByText("Sure, checking SKU-101 instead.")).toBeVisible();
    expect(receivedTexts).toContain("Wait, check SKU-101 instead");
  });
});
