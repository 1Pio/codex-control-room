import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const outputDirectory = "/private/tmp/codex-control-room-visual";
const baseUrl = process.env.CONTROL_ROOM_VISUAL_URL ?? "http://127.0.0.1:4173";
await mkdir(outputDirectory, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});

const consoleErrors = [];
const rendererErrors = [];
const pageErrors = [];
const assertions = [];
const page = await browser.newPage({
  viewport: { width: 1500, height: 940 },
  deviceScaleFactor: 1,
  colorScheme: "dark",
  reducedMotion: "no-preference",
});

page.on("console", (message) => {
  const text = message.text();
  if (message.type() === "error") consoleErrors.push(text);
  if (/shader|webglprogram|three\.webgl/i.test(text)) rendererErrors.push(text);
});
page.on("pageerror", (error) => pageErrors.push(error.message));

await page.goto(baseUrl, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.removeItem("codex-control-room:fixture-preferences"));
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector('[data-panel-id="overview-attention"][data-visible="true"]');
await page.waitForTimeout(1_100);

const overviewPanel = page.locator('[data-panel-id="overview-attention"]');
const initialProjection = await readProjection(overviewPanel);
assert(initialProjection.width > 300 && initialProjection.height > 300, "Overview panel has a useful projected size");
assert(initialProjection.projectionAligned, "Projected HTML surface aligns with its world screen bounds");
assert(await page.locator("canvas").count() === 1, "One world canvas is mounted");
assert(await page.getByText("shown of 18 loaded", { exact: false }).count() === 1, "Bounded project rail reports shown and loaded task counts truthfully");
const initialFocus = await page.evaluate(() => ({
  activeTag: document.activeElement?.tagName,
  activeText: document.activeElement?.textContent?.trim().slice(0, 80),
  selectedCount: document.querySelectorAll(".lr-project-bay__session[aria-current='page']").length,
}));
assert(await page.locator(".lr-project-bay__session[aria-current='page']").evaluate((element) => element === document.activeElement), `Overview restores focus to the selected task control (${JSON.stringify(initialFocus)})`);

await page.screenshot({ path: `${outputDirectory}/overview.png`, animations: "disabled" });

const selectedInstrumentTarget = page.locator('.instrument-identity-layer__target[data-selected="true"]');
assert(await selectedInstrumentTarget.count() === 1, "Selected task has one keyboard-reachable target tethered to its physical instrument");
await selectedInstrumentTarget.focus();
const instrumentCard = page.locator(".instrument-identity-card");
await instrumentCard.waitFor();
assert(await instrumentCard.getByRole("heading", { name: "Polish the spatial control room" }).count() === 1, "Instrument keyboard focus reveals the exact task title");
assert(await instrumentCard.getByText("control-room", { exact: true }).count() === 1, "Instrument identity reveals the owning project");
assert(await instrumentCard.getByText("Needs you", { exact: true }).count() === 1, "Instrument identity reveals lifecycle or attention state");
const instrumentReason = await instrumentCard.locator("dl > div").filter({ hasText: /^Why/ }).locator("dd").textContent();
assert(Boolean(instrumentReason?.trim()), "Instrument identity reveals the exact lifecycle or attention reason");
assert(await instrumentCard.locator("dt", { hasText: "Source" }).count() === 1, "Instrument identity reveals source age without a permanent garden label");
await page.screenshot({ path: `${outputDirectory}/overview-instrument-identity.png`, animations: "disabled" });
await selectedInstrumentTarget.evaluate((element) => element.blur());
const topmostInstrumentId = await page.evaluate(() => {
  const panel = document.querySelector('[data-panel-id="overview-attention"]')?.getBoundingClientRect();
  for (const element of Array.from(document.querySelectorAll('.instrument-identity-layer__target')).reverse()) {
    const bounds = element.getBoundingClientRect();
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    const outsidePanel = !panel || x < panel.x || x > panel.right || y < panel.y || y > panel.bottom;
    if (outsidePanel && document.elementFromPoint(x, y) === element) return element.getAttribute("data-session-id");
  }
  return null;
});
assert(Boolean(topmostInstrumentId), "At least one physical instrument has an unobstructed explicit hover and click target");
const topmostInstrumentTarget = page.locator(`.instrument-identity-layer__target[data-session-id="${topmostInstrumentId}"]`);
await topmostInstrumentTarget.hover();
await instrumentCard.waitFor();
assert(await instrumentCard.getByRole("heading").count() === 1, "Pointer hover reveals a bounded instrument identity card");
await topmostInstrumentTarget.click();
await page.waitForSelector('[data-panel-id="project-thread"][data-visible="true"]');
assert(await page.locator('.control-room[data-focus="project"]').count() === 1, "Clicking an explicit instrument target focuses its Codex task");
await page.keyboard.press("Meta+k");
await page.getByRole("combobox", { name: "Search commands" }).fill("Polish the spatial control room");
await page.getByRole("option").click();
await page.getByRole("heading", { name: "Polish the spatial control room" }).waitFor();
await page.getByRole("button", { name: /^Projects/ }).click();
await page.waitForSelector('[data-panel-id="overview-attention"][data-visible="true"]');
await page.waitForTimeout(450);
assert(await page.locator(".instrument-identity-card").count() === 0, "Instrument identity dismisses when focus leaves the garden");

await page.getByRole("button", { name: /^Arrange/ }).click();
const moveHandle = page.getByRole("button", { name: /^Move active spatial panel/ });
const moveHandleBox = await moveHandle.boundingBox();
if (!moveHandleBox) throw new Error("Arrange move handle has no visible bounds");
const storedBeforeMove = await readStoredPlacement(page, "overview");
await page.mouse.move(moveHandleBox.x + moveHandleBox.width / 2, moveHandleBox.y + moveHandleBox.height / 2);
await page.mouse.down();
await page.mouse.move(moveHandleBox.x + moveHandleBox.width / 2 + 72, moveHandleBox.y + moveHandleBox.height / 2 + 34, { steps: 8 });
await page.waitForTimeout(100);
const draftPlacement = await readPanelPlacement(overviewPanel);
const storedDuringMove = await readStoredPlacement(page, "overview");
assert(Math.abs(draftPlacement.offsetX) > 0.2 || Math.abs(draftPlacement.offsetY) > 0.2, "Arrange drag changes the active world-panel draft");
assert(samePlacement(storedBeforeMove, storedDuringMove), "Arrange drag does not persist before pointer-up");
await page.mouse.up();
await page.waitForTimeout(250);
const movedPlacement = await readPanelPlacement(overviewPanel);
const storedAfterMove = await readStoredPlacement(page, "overview");
assert(samePlacement(movedPlacement, storedAfterMove), "Arrange drag persists bounded numeric placement on pointer-up");
const movedPanelProjection = await readProjection(overviewPanel);
assert(movedPanelProjection.projectionAligned, "Moved DOM surface remains aligned with its physical world chassis");

const resizeHandle = page.getByRole("button", { name: "Resize active spatial panel" });
const resizeHandleBox = await resizeHandle.boundingBox();
if (!resizeHandleBox) throw new Error("Arrange resize handle has no visible bounds");
await page.mouse.move(resizeHandleBox.x + resizeHandleBox.width / 2, resizeHandleBox.y + resizeHandleBox.height / 2);
await page.mouse.down();
await page.mouse.move(resizeHandleBox.x + resizeHandleBox.width / 2 + 64, resizeHandleBox.y + resizeHandleBox.height / 2 + 36, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(250);
const resizedPlacement = await readPanelPlacement(overviewPanel);
const resizedProjection = await readProjection(overviewPanel);
assert(resizedPlacement.scale > movedPlacement.scale + 0.05, "Resize handle uniformly scales the active world-panel anchor");
assert(resizedProjection.width > movedPanelProjection.width + 8 && resizedProjection.projectionAligned, "Resized DOM surface follows the larger physical chassis without projection drift");
await page.screenshot({ path: `${outputDirectory}/overview-arranged.png`, animations: "disabled" });

await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector('[data-panel-id="overview-attention"][data-visible="true"]');
await page.waitForTimeout(500);
const reloadedPanel = page.locator('[data-panel-id="overview-attention"]');
const reloadedPlacement = await readPanelPlacement(reloadedPanel);
assert(samePlacement(resizedPlacement, reloadedPlacement), "Spatial placement survives a renderer reload through app-owned preferences");
await page.getByRole("button", { name: /^Arrange/ }).click();
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(120);
const nudgedPlacement = await readPanelPlacement(reloadedPanel);
assert(nudgedPlacement.offsetX > reloadedPlacement.offsetX, "Arrow keys nudge the active physical panel while Arrange is active");
await page.keyboard.press("Backspace");
await page.waitForTimeout(180);
const resetPlacement = await readPanelPlacement(reloadedPanel);
assert(samePlacement(resetPlacement, { offsetX: 0, offsetY: 0, scale: 1 }), "Backspace resets the active panel placement");
await page.getByRole("button", { name: /^Arrange/ }).click();
await page.waitForTimeout(250);

const canvas = page.locator("canvas");
const canvasBox = await canvas.boundingBox();
if (!canvasBox) throw new Error("World canvas has no visible bounds");
const emptyDrag = await findEmptyCanvasDrag(page, canvasBox);
assert(Boolean(emptyDrag), "Camera drag has a deterministic path through true empty canvas");
const passiveStart = await readProjection(overviewPanel);
await page.mouse.move(canvasBox.x + canvasBox.width * 0.78, canvasBox.y + canvasBox.height * 0.78);
await page.mouse.move(canvasBox.x + canvasBox.width * 0.86, canvasBox.y + canvasBox.height * 0.68);
await page.waitForTimeout(180);
const passiveEnd = await readProjection(overviewPanel);
assert(distance(passiveStart, passiveEnd) <= 2.5, "Passive pointer movement does not move the camera");

await page.mouse.move(emptyDrag.start.x, emptyDrag.start.y);
await page.mouse.down();
await page.mouse.move(emptyDrag.end.x, emptyDrag.end.y, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(250);
const draggedProjection = await readProjection(overviewPanel);
assert(distance(passiveEnd, draggedProjection) >= 6, "Dragging empty world space changes the view");
await page.screenshot({ path: `${outputDirectory}/overview-look.png`, animations: "disabled" });

await page.keyboard.press("0");
await page.waitForTimeout(250);
const resetProjection = await readProjection(overviewPanel);
assert(distance(initialProjection, resetProjection) <= 3.5, "0 resets user camera movement");
await page.waitForTimeout(10_050);
const settledProjection = await readProjection(overviewPanel);
assert(distance(resetProjection, settledProjection) <= 2.5, "The authored camera remains stable for ten seconds without input");

await page.setViewportSize({ width: 2544, height: 1416 });
await page.waitForTimeout(700);
const exactOverviewDensity = await page.locator('[data-panel-id="overview-attention"]').evaluate((panel) => {
  const panelBounds = panel.getBoundingClientRect();
  const title = panel.querySelector(".lr-project-bay__session-title-row strong");
  const scroll = panel.querySelector(".lr-project-bay__scroll");
  const scrollBounds = scroll?.getBoundingClientRect();
  const baseWidth = Number.parseFloat(getComputedStyle(panel).getPropertyValue("--panel-base-width"));
  const projectedScale = panelBounds.width / baseWidth;
  const completeRows = scrollBounds
    ? Array.from(panel.querySelectorAll(".lr-project-bay__session")).filter((row) => {
        const bounds = row.getBoundingClientRect();
        return bounds.top >= scrollBounds.top - 0.5 && bounds.bottom <= scrollBounds.bottom + 0.5;
      }).length
    : 0;
  return {
    baseWidth,
    effectiveTitleSize: title
      ? Number.parseFloat(getComputedStyle(title).fontSize) * projectedScale
      : 0,
    completeRows,
    scrollRatio: scrollBounds ? scrollBounds.height / panelBounds.height : 0,
  };
});
assert(Math.abs(exactOverviewDensity.baseWidth - 600) <= 0.5, "Sessions panel uses its authored high-density content resolution");
assert(exactOverviewDensity.effectiveTitleSize >= 13.5 && exactOverviewDensity.effectiveTitleSize <= 19, "Sessions task titles remain legible without looking zoomed at the reported window size");
assert(exactOverviewDensity.completeRows >= 5, "Sessions panel shows at least five complete task rows at the reported window size");
assert(exactOverviewDensity.scrollRatio >= 0.55, "Sessions list keeps most of its panel height available for tasks");

await page.getByRole("button", { name: /^Task/ }).click();
await page.waitForSelector('[data-panel-id="project-thread"][data-visible="true"]');
await page.waitForTimeout(1_600);
const projectPanel = page.locator('[data-panel-id="project-thread"]');
const projectProjection = await readProjection(projectPanel);
assert(projectProjection.projectionAligned, "Focused transcript remains aligned with its physical chassis");
const exactDetailDensity = await projectPanel.evaluate((panel) => {
  const panelBounds = panel.getBoundingClientRect();
  const headerBounds = panel.querySelector(".lr-session-instrument")?.getBoundingClientRect();
  const bodyBounds = panel.querySelector(".lr-focused-session__body")?.getBoundingClientRect();
  const viewport = panel.querySelector(".lr-transcript__viewport");
  const viewportBounds = viewport?.getBoundingClientRect();
  const bodyText = panel.querySelector(".lr-transcript-entry__body");
  const title = panel.querySelector(".lr-session-instrument h1");
  const content = panel.querySelector(".lr-transcript__content");
  const baseHeight = Number.parseFloat(getComputedStyle(panel).getPropertyValue("--panel-base-height"));
  const projectedScale = panelBounds.height / baseHeight;
  const lowerRows = Array.from(panel.querySelectorAll(
    ".lr-focused-session > .lr-session-shelf, " +
    ".lr-focused-session > .lr-surface-state--compact, " +
    ".lr-focused-session > .lr-steering-composer",
  ));
  const lowerHeight = lowerRows.reduce((height, row) => height + row.getBoundingClientRect().height, 0);
  const visibleEntries = viewportBounds
    ? Array.from(panel.querySelectorAll(".lr-transcript-entry")).filter((entry) => {
        const bounds = entry.getBoundingClientRect();
        return bounds.bottom > viewportBounds.top && bounds.top < viewportBounds.bottom;
      }).length
    : 0;
  return {
    visible: panel.getAttribute("data-visible"),
    opacity: getComputedStyle(panel).opacity,
    baseHeight,
    panelWidthRatio: panelBounds.width / window.innerWidth,
    panelHeightRatio: panelBounds.height / window.innerHeight,
    headerRatio: headerBounds ? headerBounds.height / panelBounds.height : 1,
    bodyHeight: bodyBounds?.height ?? 0,
    bodyRatio: bodyBounds ? bodyBounds.height / panelBounds.height : 0,
    viewportHeight: viewportBounds?.height ?? 0,
    lowerRatio: lowerHeight / panelBounds.height,
    visibleEntries,
    effectiveBodyFont: bodyText
      ? Number.parseFloat(getComputedStyle(bodyText).fontSize) * projectedScale
      : 0,
    effectiveTitleFont: title
      ? Number.parseFloat(getComputedStyle(title).fontSize) * projectedScale
      : 0,
    effectiveTranscriptPadding: content
      ? Number.parseFloat(getComputedStyle(content).paddingLeft) * projectedScale
      : 0,
  };
});
assert(exactDetailDensity.visible === "true" && exactDetailDensity.opacity === "1", "Detail HTML remains painted after the full camera transition at the reported window size");
assert(Math.abs(exactDetailDensity.baseHeight - 829) <= 0.5, "Detail panel uses its authored high-density content resolution");
assert(exactDetailDensity.panelWidthRatio >= 0.55 && exactDetailDensity.panelWidthRatio <= 0.7 && exactDetailDensity.panelHeightRatio >= 0.58 && exactDetailDensity.panelHeightRatio <= 0.72, "Detail panel keeps a useful world perimeter at the reported window size");
assert(exactDetailDensity.headerRatio <= 0.24, "Detail identity header does not dominate the task surface");
assert(exactDetailDensity.bodyHeight >= 320 && exactDetailDensity.bodyRatio >= 0.42 && exactDetailDensity.viewportHeight >= 320, "Detail body reserves a substantial usable transcript viewport");
assert(exactDetailDensity.lowerRatio <= 0.3, "Detail support rows cannot collapse the transcript");
assert(exactDetailDensity.visibleEntries >= 1, "At least one transcript entry is visible without scrolling");
assert(exactDetailDensity.effectiveBodyFont >= 14 && exactDetailDensity.effectiveBodyFont <= 19 && exactDetailDensity.effectiveTitleFont >= 24 && exactDetailDensity.effectiveTitleFont <= 34, "Detail typography remains readable without looking zoomed");
assert(exactDetailDensity.effectiveTranscriptPadding >= 28 && exactDetailDensity.effectiveTranscriptPadding <= 56, "Detail transcript keeps calm but space-efficient horizontal padding");
assert(await page.getByRole("heading", { name: "Polish the spatial control room" }).count() === 1, "Selected Codex transcript surface is visible");
assert(await page.getByText("Ambient Desktop turns remain view-only.", { exact: false }).count() > 0, "Ambient Desktop task is truthfully view-only");
assert(await page.getByRole("button", { name: /Allow apply_patch/ }).isEnabled(), "Complete ambient permission exposes an explicit allow action");
assert(await page.getByRole("button", { name: /Allow apply_patch/ }).count() === 1, "Root permission is rendered exactly once even when the session tree has forks");
assert(await page.getByText("Update the focused renderer shell in the current project.", { exact: true }).count() === 1, "Ambient permission renders its complete input summary beside the decision actions");
assert(await page.locator(".live-room__request-evidence").getByText("/Users/demo/Developer/control-room", { exact: true }).count() === 1, "Ambient Allow renders the exact working directory beside its input evidence");
assert(await page.getByRole("heading", { name: "Polish the spatial control room" }).evaluate((element) => element === document.activeElement), "Task focus moves DOM focus to the active panel heading");
await page.screenshot({ path: `${outputDirectory}/project.png`, animations: "disabled" });

await page.setViewportSize({ width: 1500, height: 940 });
await page.waitForTimeout(500);
const mediumDetailType = await readEffectivePanelType(projectPanel, {
  body: ".lr-transcript-entry__body",
  title: ".lr-session-instrument h1",
});
assert(mediumDetailType.body >= 13.5 && mediumDetailType.title >= 23, "Detail typography remains readable in a common medium spatial window");

await page.keyboard.press("Escape");
await page.waitForSelector('[data-panel-id="overview-attention"][data-visible="true"]');
await page.waitForTimeout(500);
const mediumOverviewType = await readEffectivePanelType(overviewPanel, {
  title: ".lr-project-bay__session-title-row strong",
}, "width");
assert(mediumOverviewType.title >= 13, "Sessions typography remains readable in a common medium spatial window");

await page.setViewportSize({ width: 1320, height: 701 });
await page.waitForTimeout(400);
await page.getByRole("button", { name: /^Task/ }).click();
await page.waitForSelector('[data-panel-id="project-thread"][data-visible="true"]');
await page.waitForTimeout(500);
const dockedBoundaryBody = await page.locator(".lr-focused-session__body").boundingBox();
assert(Boolean(dockedBoundaryBody && dockedBoundaryBody.height >= 160), "Docked detail keeps a usable body at its widest compact viewport");
await page.keyboard.press("Escape");
await page.waitForSelector('[data-panel-id="overview-attention"][data-visible="true"]');

await page.setViewportSize({ width: 1321, height: 701 });
await page.waitForTimeout(500);
const boundaryOverviewType = await readEffectivePanelType(overviewPanel, {
  title: ".lr-project-bay__session-title-row strong",
}, "width");
assert(boundaryOverviewType.title >= 13, `Sessions typography does not collapse immediately above the spatial breakpoint (${boundaryOverviewType.title.toFixed(2)}px)`);
await page.getByRole("button", { name: /^Task/ }).click();
await page.waitForSelector('[data-panel-id="project-thread"][data-visible="true"]');
await page.waitForTimeout(900);
const boundaryDetailType = await readEffectivePanelType(projectPanel, {
  body: ".lr-transcript-entry__body",
  title: ".lr-session-instrument h1",
});
assert(boundaryDetailType.body >= 13 && boundaryDetailType.title >= 23, `Detail typography does not collapse immediately above the spatial breakpoint (${boundaryDetailType.body.toFixed(2)}px body, ${boundaryDetailType.title.toFixed(2)}px title)`);
const spatialBoundaryBody = await page.locator(".lr-focused-session__body").boundingBox();
assert(Boolean(spatialBoundaryBody && dockedBoundaryBody && spatialBoundaryBody.height >= dockedBoundaryBody.height * 0.95), `Entering spatial mode does not shrink the primary detail body below its docked allocation (${spatialBoundaryBody?.height.toFixed(1) ?? "missing"}px spatial, ${dockedBoundaryBody?.height.toFixed(1) ?? "missing"}px docked)`);
await page.keyboard.press("Escape");
await page.waitForSelector('[data-panel-id="overview-attention"][data-visible="true"]');
await page.setViewportSize({ width: 1500, height: 940 });
await page.waitForTimeout(500);
await page.keyboard.press("j");
await page.waitForTimeout(120);
const selectedRailTask = page.locator(".lr-project-bay__session[aria-current='page']");
assert(await selectedRailTask.evaluate((element) => element === document.activeElement), "J and K navigation focuses the selected task control");
const selectedBounds = await selectedRailTask.boundingBox();
const railBounds = await page.locator(".lr-project-bay__scroll").boundingBox();
assert(Boolean(selectedBounds && railBounds && selectedBounds.y >= railBounds.y && selectedBounds.y + selectedBounds.height <= railBounds.y + railBounds.height), "Keyboard task navigation scrolls the selected rail row into view");
assert(await page.locator(".instrument-identity-card").count() === 1, "J and K task navigation reveals the selected physical instrument identity temporarily");
await page.keyboard.press("Enter");
await page.waitForSelector('[data-panel-id="project-thread"][data-visible="true"]');
assert(await page.locator("[data-panel-id='project-thread'] h1").first().evaluate((element) => element === document.activeElement), "Enter opens the keyboard-selected task and focuses its heading");

await page.keyboard.press("Meta+k");
await page.getByRole("combobox", { name: "Search commands" }).fill("Fork A: inspect spatial hierarchy");
await page.getByRole("option").click();
await page.getByRole("heading", { name: "Fork A: inspect spatial hierarchy" }).waitFor();
assert(await page.getByRole("button", { name: /Allow apply_patch/ }).count() === 0, "Tree-wide root permission is never exposed on a fork branch");
await page.keyboard.press("Meta+k");
await page.getByRole("combobox", { name: "Search commands" }).fill("Polish the spatial control room");
await page.getByRole("option").click();
await page.getByRole("heading", { name: "Polish the spatial control room" }).waitFor();

await page.getByRole("button", { name: /^Voice/ }).click();
await page.waitForSelector('[data-panel-id="voice-exchange"][data-visible="true"]');
await page.waitForTimeout(600);
assert(await page.getByText("Transcript evidence does not prove that voice is active", { exact: false }).count() === 1, "Voice surface states its evidence boundary");
const voicePanelBounds = await page.locator('[data-panel-id="voice-exchange"]').boundingBox();
const voiceIndicatorBounds = await page.locator(".lr-voice-evidence__heading > .lr-indicator").boundingBox();
assert(Boolean(
  voicePanelBounds && voiceIndicatorBounds &&
  voiceIndicatorBounds.x >= voicePanelBounds.x - 0.5 &&
  voiceIndicatorBounds.y >= voicePanelBounds.y - 0.5 &&
  voiceIndicatorBounds.x + voiceIndicatorBounds.width <= voicePanelBounds.x + voicePanelBounds.width + 0.5 &&
  voiceIndicatorBounds.y + voiceIndicatorBounds.height <= voicePanelBounds.y + voicePanelBounds.height + 0.5
), "Voice source indicator remains fully inside its projected physical panel");
const voiceIndicatorTextFits = await page.locator('[data-panel-id="voice-exchange"]').evaluate((panel) => {
  const panelBounds = panel.getBoundingClientRect();
  return Array.from(
    panel.querySelectorAll(".lr-voice-evidence__heading > .lr-indicator > span:not(.lr-indicator__mark)"),
  ).every((span) => {
    const bounds = span.getBoundingClientRect();
    return bounds.x >= panelBounds.x - 0.5 &&
      bounds.y >= panelBounds.y - 0.5 &&
      bounds.right <= panelBounds.right + 0.5 &&
      bounds.bottom <= panelBounds.bottom + 0.5 &&
      span.scrollWidth <= span.clientWidth + 1;
  });
});
assert(voiceIndicatorTextFits, "Every voice source indicator text span fits inside itself and the projected panel");
const mediumVoiceType = await readEffectivePanelType(page.locator('[data-panel-id="voice-exchange"]'), {
  user: '.lr-voice-evidence__message[data-speaker="user"] p',
  assistant: '.lr-voice-evidence__message:not([data-speaker="user"]) p',
  title: ".lr-voice-evidence__heading h2",
}, "width");
assert(mediumVoiceType.user >= 13 && mediumVoiceType.assistant >= 14 && mediumVoiceType.title >= 23, "Voice typography remains readable in a common medium spatial window");
await page.setViewportSize({ width: 2544, height: 1416 });
await page.waitForTimeout(700);
const exactVoiceType = await readEffectivePanelType(page.locator('[data-panel-id="voice-exchange"]'), {
  user: '.lr-voice-evidence__message[data-speaker="user"] p',
  assistant: '.lr-voice-evidence__message:not([data-speaker="user"]) p',
  title: ".lr-voice-evidence__heading h2",
}, "width");
assert(exactVoiceType.user <= 19.5 && exactVoiceType.assistant <= 24 && exactVoiceType.title <= 36, "Voice typography does not become oversized at the reported window size");
await page.setViewportSize({ width: 1321, height: 701 });
await page.waitForTimeout(500);
const boundaryVoiceType = await readEffectivePanelType(page.locator('[data-panel-id="voice-exchange"]'), {
  user: '.lr-voice-evidence__message[data-speaker="user"] p',
  assistant: '.lr-voice-evidence__message:not([data-speaker="user"]) p',
  title: ".lr-voice-evidence__heading h2",
}, "width");
assert(boundaryVoiceType.user >= 13 && boundaryVoiceType.assistant >= 14 && boundaryVoiceType.title >= 23, `Voice typography does not collapse immediately above the spatial breakpoint (${boundaryVoiceType.user.toFixed(2)}px user, ${boundaryVoiceType.assistant.toFixed(2)}px assistant, ${boundaryVoiceType.title.toFixed(2)}px title)`);
await page.setViewportSize({ width: 1500, height: 940 });
await page.waitForTimeout(500);
await page.screenshot({ path: `${outputDirectory}/voice.png`, animations: "disabled" });

await page.getByRole("button", { name: /Open Settings Doctor/ }).click();
await page.getByRole("dialog", { name: "Settings and Doctor" }).waitFor();
await page.waitForTimeout(250);
assert(await page.getByText("Monitoring is ready", { exact: false }).count() === 1, "Doctor reports fixture integration state");
await page.screenshot({ path: `${outputDirectory}/doctor.png`, animations: "disabled" });

await page.locator(".live-room__world-settings label").filter({ hasText: /^World time/ })
  .locator("select").selectOption("static");
await page.getByLabel("Held at").fill("23:30");
await page.locator('.control-room[data-appearance="night"]').waitFor();
await page.getByRole("button", { name: /^Close/ }).click();
await page.screenshot({ path: `${outputDirectory}/night.png`, animations: "disabled" });
assert(await page.locator('.control-room[data-appearance="night"]').count() === 1, "Held 23:30 world state resolves to night before capture");

await page.getByRole("button", { name: /Open Settings Doctor/ }).click();
await page.getByLabel("Held at").fill("12:00");
await page.locator('.control-room[data-appearance="day"]').waitFor();
await page.getByRole("button", { name: /^Close/ }).click();
await page.screenshot({ path: `${outputDirectory}/day.png`, animations: "disabled" });
assert(await page.locator('.control-room[data-appearance="day"]').count() === 1, "Held 12:00 world state resolves to day before capture");

await page.setViewportSize({ width: 1024, height: 680 });
await page.waitForTimeout(500);
const compactPanel = await page.locator('.spatial-panel--active[data-visible="true"]').boundingBox();
assert(Boolean(compactPanel && compactPanel.x >= 8 && compactPanel.y >= 70), "Compact layout docks the active spatial surface without clipping the toolbar");
await page.screenshot({ path: `${outputDirectory}/compact.png`, animations: "disabled" });

await page.setViewportSize({ width: 750, height: 700 });
await page.waitForTimeout(450);
const exact750Panel = await page.locator('.spatial-panel--active[data-visible="true"]').boundingBox();
const exact750Toolbar = await page.locator(".control-room__toolbar").boundingBox();
assert(Boolean(exact750Panel && exact750Toolbar && exact750Panel.x >= 8 && exact750Panel.y >= exact750Toolbar.y + exact750Toolbar.height + 8 && exact750Panel.x + exact750Panel.width <= 742), "750px layout keeps the active surface reachable below the toolbar");
await page.screenshot({ path: `${outputDirectory}/width-750.png`, animations: "disabled" });

await page.setViewportSize({ width: 750, height: 470 });
await page.waitForTimeout(450);
const minimumWindowPanel = await page.locator('.spatial-panel--active[data-visible="true"]').boundingBox();
const minimumWindowToolbar = await page.locator(".control-room__toolbar").boundingBox();
assert(Boolean(
  minimumWindowPanel && minimumWindowToolbar &&
  minimumWindowPanel.x >= 8 &&
  minimumWindowPanel.y >= minimumWindowToolbar.y + minimumWindowToolbar.height + 32 &&
  minimumWindowPanel.x + minimumWindowPanel.width <= 742 &&
  minimumWindowPanel.y + minimumWindowPanel.height <= 462
), "750x470 minimum Electron fixture keeps the docked panel reachable below toolbar guidance");
assert(await page.getByRole("button", { name: /^Arrange/ }).getAttribute("aria-disabled") === "true", "Docked compact mode disables spatial arrangement");
assert(await page.getByText("Docked layout fixes panels in place", { exact: false }).count() >= 1, "Docked compact mode explains why arrangement is unavailable");
await page.screenshot({ path: `${outputDirectory}/minimum-window.png`, animations: "disabled" });

await page.setViewportSize({ width: 750, height: 700 });
await page.waitForTimeout(250);

await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
await page.waitForTimeout(300);
const activeAt200 = await page.locator('.spatial-panel--active[data-visible="true"]').boundingBox();
assert(Boolean(activeAt200 && activeAt200.width > 0 && activeAt200.height > 0), "Active surface remains reachable at 200% text size");
await page.screenshot({ path: `${outputDirectory}/text-200.png`, animations: "disabled" });
await page.evaluate(() => { document.documentElement.style.fontSize = ""; });

await page.setViewportSize({ width: 2048, height: 576 });
await page.waitForTimeout(450);
const ultrawidePanel = await page.locator('.spatial-panel--active[data-visible="true"]').boundingBox();
const ultrawideToolbar = await page.locator(".control-room__toolbar").boundingBox();
const ultrawideHeading = await page.locator('.spatial-panel--active[data-visible="true"] h2').first().boundingBox();
assert(Boolean(
  ultrawidePanel && ultrawideToolbar && ultrawideHeading &&
  ultrawidePanel.x >= 204.8 && ultrawidePanel.x + ultrawidePanel.width <= 1843.2 &&
  ultrawidePanel.y >= ultrawideToolbar.y + ultrawideToolbar.height + 8 &&
  ultrawidePanel.y + ultrawidePanel.height <= 568 &&
  ultrawideHeading.y >= ultrawidePanel.y &&
  ultrawideHeading.y + ultrawideHeading.height <= ultrawidePanel.y + ultrawidePanel.height
), "Ultrawide layout preserves at least ten percent world perimeter on each side and keeps its heading visible");
await page.screenshot({ path: `${outputDirectory}/ultrawide.png`, animations: "disabled" });

await page.keyboard.press("Meta+k");
await page.getByRole("dialog", { name: "Search and commands" }).waitFor();
await page.getByRole("combobox", { name: "Search commands" }).fill("Bounded fixture project 10");
assert(await page.getByRole("option").count() === 1, "Command search reaches tasks outside the visible focus");
await page.keyboard.press("Escape");
await page.getByRole("dialog", { name: "Search and commands" }).waitFor({ state: "detached" });

const summary = await page.evaluate(() => ({
  title: document.title,
  focus: document.querySelector(".control-room")?.getAttribute("data-focus"),
  visiblePanels: Array.from(document.querySelectorAll('.spatial-panel[data-visible="true"]'))
    .map((element) => element.getAttribute("data-panel-id")),
  bodyOverflow: getComputedStyle(document.body).overflow,
  inactivePanelsInert: Array.from(document.querySelectorAll('.spatial-panel[data-active="false"]'))
    .every((element) => element.inert),
  toolbarMinimumTextPx: Math.min(...Array.from(document.querySelectorAll(".control-room__toolbar *"))
    .filter((element) => element.textContent?.trim())
    .map((element) => Number.parseFloat(getComputedStyle(element).fontSize))),
}));
assert(summary.inactivePanelsInert, "Inactive spatial surfaces are inert");
assert(summary.bodyOverflow === "hidden", "The app shell does not create body scrolling");

await browser.close();

process.stdout.write(`${JSON.stringify({
  baseUrl,
  assertions,
  density: {
    overview: exactOverviewDensity,
    detail: exactDetailDensity,
  },
  summary,
  consoleErrors,
  rendererErrors,
  pageErrors,
}, null, 2)}\n`);
if (consoleErrors.length || rendererErrors.length || pageErrors.length || assertions.some((item) => !item.ok)) {
  process.exitCode = 1;
}

async function readProjection(locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const projectedWidth = Number(element.getAttribute("data-projected-width"));
    const projectedHeight = Number(element.getAttribute("data-projected-height"));
    return {
      x: Number.parseFloat(style.getPropertyValue("--panel-x")),
      y: Number.parseFloat(style.getPropertyValue("--panel-y")),
      width: box.width,
      height: box.height,
      projectionAligned:
        Math.abs(box.width - projectedWidth) <= 3 &&
        Math.abs(box.height - projectedHeight) <= 3,
    };
  });
}

async function readEffectivePanelType(locator, selectors, axis = "height") {
  return locator.evaluate((panel, input) => {
    const bounds = panel.getBoundingClientRect();
    const style = getComputedStyle(panel);
    const base = Number.parseFloat(style.getPropertyValue(
      input.axis === "width" ? "--panel-base-width" : "--panel-base-height",
    ));
    const projected = input.axis === "width" ? bounds.width : bounds.height;
    const scale = projected / base;
    return Object.fromEntries(Object.entries(input.selectors).map(([key, selector]) => {
      const element = panel.querySelector(selector);
      return [key, element ? Number.parseFloat(getComputedStyle(element).fontSize) * scale : 0];
    }));
  }, { selectors, axis });
}

async function findEmptyCanvasDrag(page, canvasBox) {
  const pairs = [
    [0.62, 0.78, 0.74, 0.63],
    [0.58, 0.84, 0.7, 0.69],
    [0.7, 0.86, 0.82, 0.73],
    [0.54, 0.74, 0.66, 0.59],
  ];
  return page.evaluate(({ box, candidates }) => {
    const canvas = document.querySelector("canvas");
    if (!canvas) return null;
    for (const [startX, startY, endX, endY] of candidates) {
      const start = { x: box.x + box.width * startX, y: box.y + box.height * startY };
      const end = { x: box.x + box.width * endX, y: box.y + box.height * endY };
      let clear = true;
      for (let step = 0; step <= 12; step += 1) {
        const progress = step / 12;
        const x = start.x + (end.x - start.x) * progress;
        const y = start.y + (end.y - start.y) * progress;
        if (document.elementFromPoint(x, y) !== canvas) {
          clear = false;
          break;
        }
      }
      if (clear) return { start, end };
    }
    return null;
  }, { box: canvasBox, candidates: pairs });
}

async function readPanelPlacement(locator) {
  return locator.evaluate((element) => ({
    offsetX: Number(element.getAttribute("data-placement-x")),
    offsetY: Number(element.getAttribute("data-placement-y")),
    scale: Number(element.getAttribute("data-placement-scale")),
  }));
}

async function readStoredPlacement(page, focus) {
  return page.evaluate(({ key, targetFocus }) => {
    const raw = localStorage.getItem(key);
    if (!raw) return { offsetX: 0, offsetY: 0, scale: 1 };
    return JSON.parse(raw).layout.panelPlacements[targetFocus];
  }, { key: "codex-control-room:fixture-preferences", targetFocus: focus });
}

function samePlacement(left, right) {
  return Math.abs(left.offsetX - right.offsetX) <= 0.001 &&
    Math.abs(left.offsetY - right.offsetY) <= 0.001 &&
    Math.abs(left.scale - right.scale) <= 0.001;
}

function distance(left, right) {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function assert(ok, message) {
  assertions.push({ ok: Boolean(ok), message });
  if (!ok) throw new Error(message);
}
