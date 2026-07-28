import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CommandPalette } from "./CommandPalette";
import { StatusGlyph } from "./StatusGlyph";
import { ThreadPlane } from "./ThreadPlane";
import { ThreadSlip } from "./ThreadSlip";
import { VoicePlane } from "./VoicePlane";

const freshness = {
  state: "persisted" as const,
  label: "Persisted Codex state",
  observedAt: 1_782_864_000_000,
  explanation: "Loaded from the Codex thread store.",
};

describe("control room components", () => {
  it("renders status meaning as text as well as shape", () => {
    const markup = renderToStaticMarkup(<StatusGlyph kind="needs-you" />);

    expect(markup).toContain("Needs you");
    expect(markup).toContain('data-status="needs-you"');
  });

  it("keeps thread attention reason and source freshness visible", () => {
    const markup = renderToStaticMarkup(
      <ThreadSlip
        thread={{
          id: "thread-1",
          title: "Confirm rollout boundary",
          projectId: "project-1",
          updatedAt: freshness.observedAt,
          authority: "persisted",
          activity: "unavailable",
          attention: "needs-you",
          reason: "Asked which account to use",
          freshness,
        }}
        now={freshness.observedAt + 60_000}
      />,
    );

    expect(markup).toContain("Asked which account to use");
    expect(markup).toContain("Needs you");
    expect(markup).toContain("Unavailable");
    expect(markup).toContain("Persisted Codex state");
    expect(markup).toContain("updated 1m ago");
  });

  it("uses a DOM message log and preserves transcript text", () => {
    const markup = renderToStaticMarkup(
      <ThreadPlane
        title="Prepare client handoff"
        projectName="Client work"
        authority="adapter-live"
        freshness={{
          ...freshness,
          state: "live",
          label: "Live adapter state",
        }}
        messages={[
          { id: "user-1", role: "user", text: "Use the direct format." },
          {
            id: "assistant-1",
            role: "assistant",
            text: "I will keep each block compact.",
            scrollAnchor: true,
          },
        ]}
      />,
    );

    expect(markup).toContain('role="log"');
    expect(markup).toContain("Use the direct format.");
    expect(markup).toContain("I will keep each block compact.");
    expect(markup).toContain("Jump to latest");
  });

  it("shows voice evidence without adding voice controls", () => {
    const markup = renderToStaticMarkup(
      <VoicePlane
        available
        projectName="Living Agentic System"
        threadTitle="Plan 4"
        latestUser={{ id: "u1", role: "user", text: "Show the current boundary." }}
        latestAssistant={{
          id: "a1",
          role: "assistant",
          text: "The provider remains authoritative.",
        }}
        freshness={freshness}
      />,
    );

    expect(markup).toContain("Living Agentic System / Plan 4");
    expect(markup).toContain("The provider remains authoritative.");
    expect(markup).not.toContain("<button");
    expect(markup).not.toMatch(/microphone|mute|stop voice/i);
  });

  it("labels bounded voice excerpts instead of silently clipping long turns", () => {
    const markup = renderToStaticMarkup(
      <VoicePlane
        available
        projectName="control-room"
        threadTitle="Long voice exchange"
        latestAssistant={{
          id: "a-long",
          role: "assistant",
          text: "A deliberately long response. ".repeat(80),
        }}
        freshness={freshness}
        onOpenInCodex={() => undefined}
      />,
    );

    expect(markup).toContain("Excerpt shown");
    expect(markup).toContain("Continue in Codex");
    expect(markup).not.toContain("A deliberately long response. ".repeat(40));
  });

  it("exposes command search as a keyboard-operated combobox", () => {
    const markup = renderToStaticMarkup(
      <CommandPalette
        open
        query="open"
        activeCommandId="open"
        commands={[
          {
            id: "open",
            label: "Open selected task",
            shortcut: ["O"],
          },
        ]}
        onQueryChange={() => undefined}
        onActiveCommandChange={() => undefined}
        onExecute={() => undefined}
        onClose={() => undefined}
      />,
    );

    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('role="combobox"');
    expect(markup).toContain('role="listbox"');
    expect(markup).toContain("Open selected task");
  });
});
