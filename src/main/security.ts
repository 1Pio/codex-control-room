export function trustedLoopbackRendererUrl(
  value: string | undefined,
  isPackaged: boolean,
): string | null {
  if (isPackaged || !value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost")
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function rendererSenderIsTrusted(options: {
  senderUrl: string;
  isMainFrame: boolean;
  developmentUrl: string | null;
  packagedRendererUrl: string;
  isPackaged: boolean;
}): boolean {
  if (!options.isMainFrame) return false;
  if (options.developmentUrl && !options.isPackaged) {
    try {
      return new URL(options.senderUrl).origin === new URL(options.developmentUrl).origin;
    } catch {
      return false;
    }
  }
  return options.isPackaged &&
    (options.senderUrl === options.packagedRendererUrl ||
      options.senderUrl.startsWith(`${options.packagedRendererUrl}#`));
}

export function sanitizeGitOrigin(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const remote = value.trim();
  try {
    const url = new URL(remote);
    if (url.protocol === "file:") return null;
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    const scpRemote = remote.match(/^(?:[^@\s]+@)?([^:\s]+):([^?#\s]+)$/);
    return scpRemote ? `${scpRemote[1]}:${scpRemote[2]}` : null;
  }
}
