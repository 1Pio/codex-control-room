import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CommandPalette } from "./CommandPalette";
import { FocusedSessionSurface } from "./FocusedSessionSurface";
import { ProjectBayRail } from "./ProjectBayRail";
import { RecentVoiceEvidenceLayer } from "./RecentVoiceEvidenceLayer";
import { SettingsDoctorPanel } from "./SettingsDoctorPanel";
import { SteeringComposer } from "./SteeringComposer";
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

  it("keeps view-only steering truthful and removes the input affordance", () => {
    const markup = renderToStaticMarkup(
      <SteeringComposer
        capability="view-only"
        targetLabel="Prepare client handoff"
        reason="This desktop-owned task can only be steered in Codex."
        handoffLabel="Open in Codex"
        onHandoff={() => undefined}
      />,
    );

    expect(markup).toContain("View-only session");
    expect(markup).toContain("Open in Codex");
    expect(markup).not.toContain("<textarea");
    expect(markup).not.toContain("Send</button>");
  });

  it("guards takeover behind the explicit Desktop-closed and task-stopped confirmation", () => {
    const markup = renderToStaticMarkup(
      <SteeringComposer
        capability="takeover"
        targetLabel="Review the source boundary"
        value="Continue from the verified checkpoint."
        desktopClosedAndTaskStopped={false}
        onDesktopClosedAndTaskStoppedChange={() => undefined}
        onValueChange={() => undefined}
        onTakeoverAndContinue={() => undefined}
      />,
    );

    expect(markup).toContain("Desktop is closed and this task is stopped");
    expect(markup).toContain("A resumable task ID does not prove that taking control is safe.");
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Take over and continue<\/button>/);
  });

  it("renders one semantic transcript log with an explicit activity timeline", () => {
    const markup = renderToStaticMarkup(
      <FocusedSessionSurface
        instrument={{
          projectName: "Control Room",
          sessionTitle: "Review the source boundary",
          source: {
            authority: "persisted",
            label: "Persisted Codex state",
          },
        }}
        timeline={[{
          id: "turn-1",
          label: "Turn 1",
          state: "complete",
          stateLabel: "Completed",
          messageId: "assistant-1",
        }]}
        entries={[
          {
            id: "user-1",
            kind: "message",
            role: "user",
            authorLabel: "You",
            content: "Keep provider state authoritative.",
            scrollAnchor: true,
          },
          {
            id: "assistant-1",
            kind: "message",
            role: "assistant",
            authorLabel: "Codex",
            content: "The transcript remains read-only evidence.",
          },
        ]}
      />,
    );

    expect(markup).toContain('role="log"');
    expect(markup).toContain('aria-label="Session activity timeline"');
    expect(markup).toContain("Completed");
    expect(markup).toContain("The transcript remains read-only evidence.");
  });

  it("labels project, voice, and doctor states with text instead of decorative motion", () => {
    const projectMarkup = renderToStaticMarkup(
      <ProjectBayRail
        projects={[{
          id: "project-1",
          name: "Control Room",
          sessions: [{
            id: "session-1",
            title: "Inspect session graph",
            state: "unavailable",
            stateLabel: "Live state unavailable",
            reason: "Persisted session only",
          }],
        }]}
        onSelectSession={() => undefined}
      />,
    );
    const voiceMarkup = renderToStaticMarkup(
      <RecentVoiceEvidenceLayer
        state="available"
        source={{ authority: "rollout-evidence", label: "Recent rollout transcript" }}
        latestAssistant={{
          id: "voice-a",
          speaker: "assistant",
          speakerLabel: "Codex",
          text: "A completed transcript excerpt.",
        }}
      />,
    );
    const doctorMarkup = renderToStaticMarkup(
      <SettingsDoctorPanel
        state="partial"
        statement="Two checks completed; one source is unavailable."
        checks={[{
          id: "codex-source",
          label: "Codex source",
          state: "unknown",
          stateLabel: "Unknown",
          summary: "No current provider response was observed.",
        }]}
      />,
    );

    expect(projectMarkup).toContain("Live state unavailable");
    expect(voiceMarkup).toContain("does not prove that voice is active");
    expect(voiceMarkup).not.toMatch(/waveform|microphone|mute/i);
    expect(doctorMarkup).toContain("Two checks completed; one source is unavailable.");
    expect(doctorMarkup).toContain("Unknown");
  });
});
