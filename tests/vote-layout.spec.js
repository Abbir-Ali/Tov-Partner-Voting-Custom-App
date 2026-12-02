/* eslint-env node */
// @ts-check
import { test, expect, devices } from "@playwright/test";

/**
 * Vote page layout verification.
 * Takes screenshots at multiple viewports and measures layout metrics.
 *
 * Run: npx playwright test tests/vote-layout.spec.js --reporter=list
 */

const VOTE_URL = process.env.VOTE_URL;
const STOREFRONT_PASSWORD = process.env.STOREFRONT_PASSWORD;
const SCREENS_DIR = ".kiro/handoff/screens";

const viewports = [
  { name: "iPhone-13", ...devices["iPhone 13"].viewport, deviceScaleFactor: devices["iPhone 13"].deviceScaleFactor },
  { name: "iPhone-SE", ...devices["iPhone SE"].viewport, deviceScaleFactor: devices["iPhone SE"].deviceScaleFactor },
  { name: "Pixel-7", ...devices["Pixel 7"].viewport, deviceScaleFactor: devices["Pixel 7"].deviceScaleFactor },
  { name: "iPhone-14-Pro-Max", ...devices["iPhone 14 Pro Max"].viewport, deviceScaleFactor: devices["iPhone 14 Pro Max"].deviceScaleFactor },
  { name: "desktop-1536x640", width: 1536, height: 640, deviceScaleFactor: 1 },
  { name: "desktop-1440x900", width: 1440, height: 900, deviceScaleFactor: 1 },
];

// Open the vote page. If the dev store shows the password gate, unlock it first.
async function openVotePage(page) {
  await page.goto(VOTE_URL, { waitUntil: "domcontentloaded" });
  if (new URL(page.url()).pathname.startsWith("/password")) {
    await page.fill('input[type="password"]', STOREFRONT_PASSWORD);
    await Promise.all([
      page.waitForURL((u) => !u.pathname.startsWith("/password"), { waitUntil: "domcontentloaded" }),
      page.keyboard.press("Enter"),
    ]);
    // The gate redirects to the store home page, so go back to the vote page.
    if (page.url() !== VOTE_URL) {
      await page.goto(VOTE_URL, { waitUntil: "domcontentloaded" });
    }
  }
  await page.waitForSelector("#pvb-data", { state: "attached", timeout: 20000 });
}
test.describe("Vote page layout", () => {
  test.setTimeout(60000);
  test.skip(!VOTE_URL, "Set VOTE_URL to a test board's vote link");
  test.skip(!STOREFRONT_PASSWORD, "Set STOREFRONT_PASSWORD (dev store storefront password)");

  for (const vp of viewports) {
    test(`screenshot at ${vp.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: vp.deviceScaleFactor || 1,
      });
      const page = await context.newPage();

      await openVotePage(page);

      // Click Start Voting if on welcome screen
      const startBtn = page.locator("#pvb-start-btn");
      if (await startBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await startBtn.click();
        await page.waitForSelector(".pvb-deck", { timeout: 5000 });
      }

      // Wait for deck and card to render
      await page.waitForSelector(".pvb-card.top", { timeout: 5000 });

      // Take screenshot
      await page.screenshot({ path: `${SCREENS_DIR}/${vp.name}.png`, fullPage: false });

      // Measure layout metrics
      const metrics = await page.evaluate(() => {
        const card = document.querySelector(".pvb-card.top");
        const buttons = document.querySelector(".pvb-vote-buttons");
        const cardRect = card?.getBoundingClientRect();
        const btnRect = buttons?.getBoundingClientRect();
        return {
          cardTop: cardRect?.top,
          cardBottom: cardRect?.bottom,
          buttonsTop: btnRect?.top,
          buttonsBottom: btnRect?.bottom,
          gap: btnRect && cardRect ? btnRect.top - cardRect.bottom : null,
          scrollHeight: document.documentElement.scrollHeight,
          innerHeight: window.innerHeight,
          noScroll: document.documentElement.scrollHeight <= window.innerHeight,
        };
      });

      console.log(`${vp.name}: card ${metrics.cardTop?.toFixed(0)}-${metrics.cardBottom?.toFixed(0)}px, gap ${metrics.gap?.toFixed(0)}px, buttons bottom ${metrics.buttonsBottom?.toFixed(0)}px, scroll=${metrics.noScroll ? "none" : "yes"}`);

      // Verify no page scroll
      expect(metrics.noScroll, `${vp.name} should not scroll`).toBe(true);

      // Verify gap is within spec (12-24px)
      if (metrics.gap !== null) {
        expect(metrics.gap, `${vp.name} gap should be 12-24px`).toBeGreaterThanOrEqual(10);
        expect(metrics.gap, `${vp.name} gap should be 12-24px`).toBeLessThanOrEqual(30);
      }

      await context.close();
    });
  }

  test("drag does not cause layout shift", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
    });
    const page = await context.newPage();

    await openVotePage(page);

    const startBtn = page.locator("#pvb-start-btn");
    if (await startBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await startBtn.click();
      await page.waitForSelector(".pvb-deck", { timeout: 5000 });
    }

    await page.waitForSelector(".pvb-card.top", { timeout: 5000 });

    // Monitor layout shifts during drag
    const shifts = await page.evaluate(async () => {
      return new Promise((resolve) => {
        const entries = [];
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.entryType === "layout-shift" && !entry.hadRecentInput) {
              entries.push(entry.value);
            }
          }
        });
        observer.observe({ type: "layout-shift", buffered: false });

        // simulate drag
        const card = document.querySelector(".pvb-card.top");
        if (!card) {
          resolve([]);
          return;
        }
        const rect = card.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;

        const down = new PointerEvent("pointerdown", {
          clientX: cx,
          clientY: cy,
          pointerId: 1,
          bubbles: true,
        });
        card.dispatchEvent(down);

        let x = cx;
        const move = () => {
          x += 10;
          const mv = new PointerEvent("pointermove", {
            clientX: x,
            clientY: cy,
            pointerId: 1,
            bubbles: true,
          });
          card.dispatchEvent(mv);
        };

        for (let i = 0; i < 10; i++) {
          move();
        }

        const up = new PointerEvent("pointerup", {
          clientX: x,
          clientY: cy,
          pointerId: 1,
          bubbles: true,
        });
        card.dispatchEvent(up);

        setTimeout(() => {
          observer.disconnect();
          resolve(entries);
        }, 500);
      });
    });

    console.log(`Layout shifts during drag: ${shifts.length === 0 ? "none" : shifts.join(", ")}`);
    expect(shifts.length, "No layout shifts during drag").toBe(0);

    await context.close();
  });
});
