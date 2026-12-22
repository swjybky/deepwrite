import { RankSourceError, type RankFetch } from "./platform";

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_LENGTH = 8 * 1024 * 1024;

/** Reads public pages of one site; anything but a 200 counts as unreachable. */
export function createPageReader(
  fetch: RankFetch,
  site: { name: string; headers: Record<string, string> }
): (url: string) => Promise<string> {
  return async (url) => {
    let response: Response;
    let text: string;
    try {
      response = await fetch(url, {
        headers: site.headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
      text = response.status === 200 ? await response.text() : "";
    } catch (error) {
      throw new RankSourceError("network", `无法连接${site.name}。`, {
        cause: error
      });
    }
    if (response.status !== 200)
      throw new RankSourceError(
        "network",
        `${site.name}返回了 ${response.status}。`,
        { status: response.status }
      );
    if (text.length > MAX_RESPONSE_LENGTH)
      throw new RankSourceError("format", `${site.name}返回过大。`);
    return text;
  };
}
