import { _electron as electron } from "playwright";

const executablePath = process.env.CONTROL_ROOM_ELECTRON_EXECUTABLE;
const installHooks = process.env.CONTROL_ROOM_INSTALL_HOOKS === "1";
const inspectDetail = process.env.CONTROL_ROOM_ELECTRON_DETAIL === "1";
const userDataDirectory = process.env.CONTROL_ROOM_ELECTRON_USER_DATA_DIR;
const windowWidth = Number(process.env.CONTROL_ROOM_ELECTRON_WIDTH ?? (inspectDetail ? 2544 : 0));
const windowHeight = Number(process.env.CONTROL_ROOM_ELECTRON_HEIGHT ?? (inspectDetail ? 1416 : 0));
const screenshotPath = process.env.CONTROL_ROOM_ELECTRON_SCREENSHOT;
const errors = [];
const launchArgs = userDataDirectory ? [`--user-data-dir=${userDataDirectory}`] : [];

if (inspectDetail && !userDataDirectory) {
  throw new Error("Detail smoke requires an explicitly disposable CONTROL_ROOM_ELECTRON_USER_DATA_DIR.");
}
if (
  !Number.isInteger(windowWidth) ||
  !Number.isInteger(windowHeight) ||
  windowWidth < 0 ||
  windowHeight < 0 ||
  (windowWidth === 0) !== (windowHeight === 0)
) {
  throw new Error("Electron smoke window dimensions must be paired non-negative integers.");
}

const application = await electron.launch({
  ...(executablePath ? { executablePath, args: launchArgs } : { args: [".", ...launchArgs] }),
  timeout: 30_000,
});

try {
  const page = await application.firstWindow({ timeout: 30_000 });
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`page: ${error.message}`));

  if (windowWidth > 0 && windowHeight > 0) {
    await application.evaluate(({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]?.setSize(size.width, size.height, false);
    }, { width: windowWidth, height: windowHeight });
  }

  await page.locator(".control-room").waitFor({ state: "visible", timeout: 30_000 });
  const startedAt = performance.now();
  const result = await page.evaluate(async ({ shouldInstallHooks }) => {
    const bridge = window.controlRoom;
    if (!bridge) throw new Error("The context-isolated Control Room bridge is unavailable.");

    const snapshot = await bridge.refresh();
    const doctorBefore = bridge.runDoctor ? await bridge.runDoctor() : null;
    let repairChanged = false;
    let doctorAfter = doctorBefore;
    if (shouldInstallHooks) {
      if (!bridge.repairCodexHooks || !doctorBefore) {
        throw new Error("This build does not expose the supported hook repair operation.");
      }
      const repaired = await bridge.repairCodexHooks(doctorBefore.localConfig.revision);
      if (!repaired.ok) throw new Error(repaired.error);
      repairChanged = repaired.changed;
      doctorAfter = await bridge.runDoctor();
    }

    return {
      adapterState: snapshot.adapterState,
      loadedThreads: snapshot.scope.loadedThreads,
      truncated: snapshot.scope.truncated,
      runtimeVersion: snapshot.runtime?.version ?? null,
      runtimeSource: snapshot.runtime?.executableSource ?? null,
      desktopProcessState: snapshot.desktopProcess?.state ?? null,
      desktopRunning: snapshot.desktopProcess?.running ?? null,
      doctorBefore: doctorBefore
        ? {
            overall: doctorBefore.overall,
            localConfig: doctorBefore.localConfig.state,
            runtime: doctorBefore.runtime.state,
            allScopesTrusted: doctorBefore.runtime.allScopesTrusted,
            trustedEvents: doctorBefore.runtime.trustedEvents.length,
            untrustedEvents: doctorBefore.runtime.untrustedEvents.length,
            runtimeErrors: doctorBefore.runtime.errors.length,
            relay: doctorBefore.relay.state,
          }
        : null,
      repairChanged,
      doctorAfter: doctorAfter
        ? {
            overall: doctorAfter.overall,
            localConfig: doctorAfter.localConfig.state,
            runtime: doctorAfter.runtime.state,
            allScopesTrusted: doctorAfter.runtime.allScopesTrusted,
            trustedEvents: doctorAfter.runtime.trustedEvents.length,
            untrustedEvents: doctorAfter.runtime.untrustedEvents.length,
            runtimeErrors: doctorAfter.runtime.errors.length,
            relay: doctorAfter.relay.state,
          }
        : null,
    };
  }, { shouldInstallHooks: installHooks });
  const refreshAndDoctorMs = Math.round(performance.now() - startedAt);

  let detail = null;
  if (inspectDetail) {
    await page.locator(".lr-project-bay__session").first().waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: /^Task/ }).click();
    await page.locator('.control-room[data-focus="project"]').waitFor({ timeout: 10_000 });
    await page.waitForTimeout(1_600);
    detail = await page.locator('[data-panel-id="project-thread"]').evaluate((panel) => {
      const bodyBounds = panel.querySelector(".lr-focused-session__body")?.getBoundingClientRect();
      return {
        visible: panel.getAttribute("data-visible"),
        opacity: getComputedStyle(panel).opacity,
        hasHeading: Boolean(panel.querySelector("h1")?.textContent?.trim()),
        baseHeight: Number.parseFloat(getComputedStyle(panel).getPropertyValue("--panel-base-height")),
        expectedBaseHeight: Math.min(1400, window.innerWidth * 0.78) * (829 / 1400),
        bodyHeight: bodyBounds?.height ?? 0,
      };
    });
    if (
      detail.visible !== "true" ||
      detail.opacity !== "1" ||
      !detail.hasHeading ||
      Math.abs(detail.baseHeight - detail.expectedBaseHeight) > 0.5 ||
      detail.bodyHeight < 320
    ) {
      throw new Error(`Settled packaged detail surface is invalid: ${JSON.stringify(detail)}`);
    }
  }

  if (screenshotPath) {
    await page.screenshot({ path: screenshotPath, fullPage: false });
  }
  if (result.adapterState !== "connected") {
    throw new Error(`Real Codex discovery is ${result.adapterState}.`);
  }
  if (result.loadedThreads < 1) {
    throw new Error("Real Codex discovery returned no tasks.");
  }
  if (!result.runtimeVersion || !result.runtimeSource) {
    throw new Error(
      `The installed Codex runtime was not identified: ${JSON.stringify({
        adapterState: result.adapterState,
        runtimeVersion: result.runtimeVersion,
        runtimeSource: result.runtimeSource,
        doctorRuntime: result.doctorAfter?.runtime ?? null,
      })}`,
    );
  }
  if (result.doctorAfter?.relay !== "listening") {
    throw new Error("The user-only hook relay is not listening.");
  }
  if (errors.length) throw new Error(errors.join("\n"));

  process.stdout.write(`${JSON.stringify({
    ...result,
    detail,
    refreshAndDoctorMs,
    rendererErrors: errors.length,
  }, null, 2)}\n`);
} finally {
  await application.close();
}
