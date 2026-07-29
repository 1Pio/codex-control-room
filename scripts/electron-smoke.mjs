import { _electron as electron } from "playwright";

const executablePath = process.env.CONTROL_ROOM_ELECTRON_EXECUTABLE;
const installHooks = process.env.CONTROL_ROOM_INSTALL_HOOKS === "1";
const screenshotPath = process.env.CONTROL_ROOM_ELECTRON_SCREENSHOT;
const errors = [];

const application = await electron.launch({
  ...(executablePath ? { executablePath, args: [] } : { args: ["."] }),
  timeout: 30_000,
});

try {
  const page = await application.firstWindow({ timeout: 30_000 });
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`page: ${error.message}`));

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
    refreshAndDoctorMs: Math.round(performance.now() - startedAt),
    rendererErrors: errors.length,
  }, null, 2)}\n`);
} finally {
  await application.close();
}
