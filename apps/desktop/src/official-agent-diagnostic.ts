/** Network responses and lower-level errors may echo URLs or credentials. */
export function redactOfficialAgentDiagnostic(
  raw: string,
  secrets: readonly string[] = []
): string {
  let safe = raw;
  const values = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    try {
      const url = new URL(secret);
      if (!/^(?:https?|wss?|socks[45]?h?):$/iu.test(url.protocol))
        throw new Error("Not a network URL");
      for (const value of [
        url.username,
        url.password,
        ...url.searchParams.values()
      ]) {
        if (!value) continue;
        values.add(value);
        values.add(encodeURIComponent(value));
        values.add(decodeURIComponent(value));
      }
      if (url.username || url.password) {
        values.add(
          Buffer.from(
            `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`
          ).toString("base64")
        );
      }
    } catch {
      // Most secrets (including tickets) are not URLs.
      values.add(secret);
      try {
        values.add(decodeURIComponent(secret));
        values.add(encodeURIComponent(secret));
      } catch {
        // Keep the original even if it is not URL-encoded.
      }
    }
  }
  safe = safe
    .replace(/\b(?:https?|wss?|socks[45]?h?):\/\/[^\s"'<>]+/giu, (value) => {
      try {
        const url = new URL(value);
        return `${url.protocol}//${url.host}`;
      } catch {
        return "[redacted URL]";
      }
    })
    .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/giu, "[redacted authorization]")
    .replace(/\bdwgt_v\d+\.[\w.-]+/giu, "[redacted token]")
    .replace(
      /\b(token|password|api[_-]?key|secret|authorization)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;"']+)/giu,
      "$1=[redacted]"
    );
  for (const value of [...values].sort((a, b) => b.length - a.length)) {
    if (value) safe = safe.split(value).join("[redacted]");
  }
  return safe.replace(/[\r\n\t]+/gu, " ").slice(0, 1200);
}
