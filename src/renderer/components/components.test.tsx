import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CommandPalette } from "./CommandPalette";
import { FocusedSessionSurface } from "./FocusedSessionSurface";
import { ProjectBayRail } from "./ProjectBayRail";
import { RecentVoiceEvidenceLayer } from "./RecentVoiceEvidenceLayer";
import { SettingsDoctorPanel } from "./SettingsDoctorPanel";
import { SteeringComposer } from "./SteeringComposer";

describe("control room components", () => {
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
