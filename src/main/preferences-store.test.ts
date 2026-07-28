import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PreferencesStore } from "./preferences-store";

describe("PreferencesStore", () => {
  it("serializes concurrent patches without losing either change", async () => {
    const directory = await mkdtemp(join(tmpdir(), "control-room-preferences-"));
    const store = new PreferencesStore(directory);

    await Promise.all([
      store.update({ selectedThreadId: "11111111-1111-4111-8111-111111111111" }),
      store.update({ voiceRolloutFollowerEnabled: false }),
    ]);

    await expect(store.get()).resolves.toMatchObject({
      layout: { selectedThreadId: "11111111-1111-4111-8111-111111111111" },
      voiceRolloutFollowerEnabled: false,
    });
  });
});
