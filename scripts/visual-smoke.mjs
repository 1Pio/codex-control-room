import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const outputDirectory = "/private/tmp/codex-control-room-visual";
await mkdir(outputDirectory, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});

const consoleErrors = [];
const pageErrors = [];
const page = await browser.newPage({
  viewport: { width: 1500, height: 940 },
  deviceScaleFactor: 1,
  colorScheme: "dark",
});
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));

await page.goto("http://127.0.0.1:4173", { waitUntil: "networkidle" });
await page.waitForSelector('[data-panel-id="overview-attention"][data-visible="true"]');
await page.waitForTimeout(1_000);
await page.screenshot({
  path: `${outputDirectory}/overview.png`,
  animations: "disabled",
});

await page.getByRole("button", { name: "Task 2" }).click();
await page.waitForSelector('[data-panel-id="project-thread"][data-visible="true"]');
await page.waitForTimeout(900);
await page.screenshot({
  path: `${outputDirectory}/project.png`,
  animations: "disabled",
});

await page.getByRole("button", { name: "Voice 3" }).click();
await page.waitForSelector('[data-panel-id="voice-exchange"][data-visible="true"]');
await page.waitForTimeout(900);
await page.screenshot({
  path: `${outputDirectory}/voice.png`,
  animations: "disabled",
});

await page.getByRole("button", { name: /Open time settings/ }).click();
await page.locator(".time-controls label").filter({ hasText: "World time" })
  .locator("select").selectOption("static");
await page.getByLabel("Held at").fill("23:30");
await page.waitForTimeout(600);
await page.screenshot({
  path: `${outputDirectory}/night.png`,
  animations: "disabled",
});

await page.getByLabel("Held at").fill("12:00");
await page.waitForTimeout(600);
await page.screenshot({
  path: `${outputDirectory}/day.png`,
  animations: "disabled",
});

await page.getByLabel("Held at").fill("23:30");

await page.setViewportSize({ width: 1024, height: 680 });
await page.waitForTimeout(500);
await page.screenshot({
  path: `${outputDirectory}/compact.png`,
  animations: "disabled",
});

await page.getByRole("button", { name: /Open time settings/ }).click();
await page.getByRole("button", { name: /Overview/ }).click();
await page.setViewportSize({ width: 750, height: 470 });
await page.waitForTimeout(500);
await page.getByRole("button", { name: /Open time settings/ }).click();
const settingsRect = await page.locator(".time-controls").boundingBox();
if (!settingsRect || settingsRect.width <= 0 || settingsRect.height <= 0) {
  throw new Error("Environment settings are unreachable at the compact viewport");
}
await page.screenshot({
  path: `${outputDirectory}/compact-settings.png`,
  animations: "disabled",
});
await page.getByRole("button", { name: /Open time settings/ }).click();
await page.screenshot({
  path: `${outputDirectory}/text-200.png`,
  animations: "disabled",
});

await page.setViewportSize({ width: 2048, height: 576 });
await page.waitForTimeout(500);
await page.screenshot({
  path: `${outputDirectory}/ultrawide.png`,
  animations: "disabled",
});

const summary = await page.evaluate(() => ({
  title: document.title,
  focus: document.querySelector(".focus-switcher .is-active")?.textContent?.trim(),
  visiblePanels: Array.from(document.querySelectorAll('.spatial-panel[data-visible="true"]'))
    .map((element) => element.getAttribute("data-panel-id")),
  hasCanvas: Boolean(document.querySelector("canvas")),
  bodyOverflow: getComputedStyle(document.body).overflow,
  inactivePanelsInert: Array.from(document.querySelectorAll('.spatial-panel[data-active="false"]'))
    .every((element) => element.inert),
}));

await page.keyboard.press("Meta+k");
await page.getByRole("dialog", { name: "Search and commands" }).waitFor();
await page.keyboard.press("Escape");
await page.getByRole("dialog", { name: "Search and commands" }).waitFor({ state: "detached" });

await browser.close();

process.stdout.write(`${JSON.stringify({ summary, consoleErrors, pageErrors }, null, 2)}\n`);
if (consoleErrors.length || pageErrors.length) process.exitCode = 1;
