import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

export const callbackUrl = "https://antigravity.google/oauth-callback";
export function googleLoginLink(redirect = callbackUrl) {
  const args = new URLSearchParams({
    response_type: "code",
    redirect_uri: redirect,
    state: "synthetic-state"
  });
  return `https://accounts.google.com/o/oauth2/auth?${args}`;
}

export function fakeLoginProcess() {
  return Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: () => true
  });
}
