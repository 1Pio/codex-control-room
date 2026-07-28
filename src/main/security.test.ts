import { describe, expect, it } from "vitest";

import {
  rendererSenderIsTrusted,
  sanitizeGitOrigin,
  trustedLoopbackRendererUrl,
} from "./security";

describe("renderer trust boundary", () => {
  it("accepts loopback development URLs only outside packaged builds", () => {
    expect(trustedLoopbackRendererUrl("http://127.0.0.1:5173/", false)).toBe(
      "http://127.0.0.1:5173/",
    );
    expect(trustedLoopbackRendererUrl("https://example.com", false)).toBeNull();
    expect(trustedLoopbackRendererUrl("http://localhost:5173", true)).toBeNull();
  });

  it("rejects child frames and mismatched renderer origins", () => {
    expect(rendererSenderIsTrusted({
      senderUrl: "http://127.0.0.1:5173/",
      isMainFrame: true,
      developmentUrl: "http://127.0.0.1:5173/",
      packagedRendererUrl: "file:///app/index.html",
      isPackaged: false,
    })).toBe(true);
    expect(rendererSenderIsTrusted({
      senderUrl: "http://127.0.0.1:5173/frame",
      isMainFrame: false,
      developmentUrl: "http://127.0.0.1:5173/",
      packagedRendererUrl: "file:///app/index.html",
      isPackaged: false,
    })).toBe(false);
    expect(rendererSenderIsTrusted({
      senderUrl: "http://localhost:5173/",
      isMainFrame: true,
      developmentUrl: "http://127.0.0.1:5173/",
      packagedRendererUrl: "file:///app/index.html",
      isPackaged: false,
    })).toBe(false);
  });
});

describe("Git origin sanitization", () => {
  it("strips user info, query strings, and fragments", () => {
    expect(sanitizeGitOrigin("https://user:secret@example.com/team/repo.git?token=x#ref"))
      .toBe("https://example.com/team/repo.git");
    expect(sanitizeGitOrigin("git@github.com:team/repo.git"))
      .toBe("github.com:team/repo.git");
    expect(sanitizeGitOrigin("file:///private/repo")).toBeNull();
  });
});
