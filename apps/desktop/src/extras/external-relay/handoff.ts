import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdtemp, rmdir } from "node:fs/promises";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLineReader, encodeLine } from "../external-control/line-framing";

export interface RestartPermit {
  secret: string;
  deviceId: string;
  traceId: string;
  grantId: string;
  grantVersion: number;
  epoch: string;
  deadline: number;
  previousPid: number;
}
type Listener = (value: unknown) => void;
export interface PrivateChannel {
  send(value: unknown): void;
  close(): void;
}
function socketChannel(socket: Socket, onValue: Listener, onClose: () => void) {
  let authenticated = false;
  const reader = createLineReader({
    maxBytes: () => (authenticated ? 40 * 1024 * 1024 : 2048),
    onLine(line) {
      try {
        onValue(JSON.parse(line));
      } catch {
        socket.destroy();
      }
    },
    onOverflow: () => socket.destroy()
  });
  socket.on("data", (chunk: Buffer) => reader.push(chunk));
  socket.on("error", () => socket.destroy());
  socket.once("close", onClose);
  return {
    send(value: unknown) {
      if (socket.destroyed || socket.writableLength > 40 * 1024 * 1024) {
        socket.destroy();
        throw Error("channel_unavailable");
      }
      socket.write(encodeLine(value));
    },
    close: () => socket.destroy(),
    authenticated() {
      authenticated = true;
      socket.setTimeout(0);
    }
  };
}
function proof(permit: RestartPermit, role: string, nonce: string) {
  return createHmac("sha256", permit.secret)
    .update(
      JSON.stringify([
        role,
        permit.deviceId,
        permit.traceId,
        permit.grantId,
        permit.grantVersion,
        permit.epoch,
        permit.deadline,
        permit.previousPid,
        nonce
      ])
    )
    .digest("hex");
}
const noncePattern = /^[0-9a-f]{64}$/u;
function matches(actual: unknown, expected: string) {
  return (
    typeof actual === "string" &&
    noncePattern.test(actual) &&
    timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
  );
}
type PeerEvents = {
  attach(channel: PrivateChannel): void;
  receive: Listener;
  disconnected(): void;
};

/** Only an approved restart opens this one-shot listener. Both peers prove
 * knowledge of the profile-bound secret before exchanging any business data. */
export async function listenForSuccessor(
  permit: RestartPermit,
  events: PeerEvents
) {
  const directory =
    process.platform === "win32"
      ? undefined
      : await mkdtemp(join(tmpdir(), "dw-r-"));
  const endpoint = directory
    ? join(directory, "s")
    : "\\\\.\\pipe\\dw-r-" + randomBytes(20).toString("hex");
  let consumed = false;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.setTimeout(1500, () => socket.destroy());
    let attached = false;
    let challenge = "";
    const channel = socketChannel(
      socket,
      (raw) => {
        if (attached) return events.receive(raw);
        if (
          consumed ||
          Date.now() >= permit.deadline ||
          !raw ||
          typeof raw !== "object"
        )
          return socket.destroy();
        if (
          !challenge &&
          "nonce" in raw &&
          typeof raw.nonce === "string" &&
          noncePattern.test(raw.nonce)
        ) {
          challenge = randomBytes(32).toString("hex");
          channel.send({ challenge, proof: proof(permit, "child", raw.nonce) });
        } else if (
          challenge &&
          "proof" in raw &&
          matches(raw.proof, proof(permit, "main", challenge))
        ) {
          consumed = true;
          attached = true;
          channel.authenticated();
          sockets.delete(socket);
          server.close();
          for (const other of sockets) other.destroy();
          channel.send({ attached: true });
          events.attach(channel);
        } else socket.destroy();
      },
      () => {
        sockets.delete(socket);
        if (attached) events.disconnected();
      }
    );
  });
  server.maxConnections = 4;
  const clean = () => {
    if (directory) void rmdir(directory).catch(() => undefined);
  };
  server.on("close", clean);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(endpoint, resolve);
    });
    if (directory) await chmod(endpoint, 0o600);
    return {
      endpoint,
      close() {
        server.close();
        for (const socket of sockets) socket.destroy();
      }
    };
  } catch (error) {
    server.close();
    clean();
    throw error;
  }
}

export async function adoptConnector(
  permit: RestartPermit,
  endpoint: string,
  events: PeerEvents
): Promise<void> {
  if (Date.now() >= permit.deadline || permit.previousPid === process.pid)
    throw Error("expired_handoff");
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection(endpoint);
    const nonce = randomBytes(32).toString("hex");
    let proved = false,
      attached = false;
    // A busy Windows named pipe can still be connecting when the handshake expires.
    const timeout = setTimeout(
      () => {
        socket.destroy();
        reject(Error("handoff_unavailable"));
      },
      Math.min(2000, permit.deadline - Date.now())
    );
    const channel = socketChannel(
      socket,
      (raw) => {
        if (attached) return events.receive(raw);
        if (Date.now() >= permit.deadline || !raw || typeof raw !== "object")
          return socket.destroy();
        if (
          !proved &&
          "proof" in raw &&
          matches(raw.proof, proof(permit, "child", nonce)) &&
          "challenge" in raw &&
          typeof raw.challenge === "string" &&
          noncePattern.test(raw.challenge)
        ) {
          proved = true;
          channel.send({ proof: proof(permit, "main", raw.challenge) });
        } else if (proved && "attached" in raw && raw.attached === true) {
          clearTimeout(timeout);
          attached = true;
          channel.authenticated();
          events.attach(channel);
          resolve();
        } else socket.destroy();
      },
      () => {
        clearTimeout(timeout);
        if (attached) events.disconnected();
        else reject(Error("handoff_unavailable"));
      }
    );
    socket.once("connect", () => channel.send({ nonce }));
  });
}
