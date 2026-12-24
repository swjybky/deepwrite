import type {
  LoadedSyncDevice,
  SyncMetadata,
  SyncRemotePort,
  SyncServiceOptions
} from "@deepwrite/contracts";
import { hasBrokenAgentIndex } from "./agent-index";

/** Reads every device's record and remembers which ones could not be read, so one of them never stops the rest. */
export async function readSyncDevices(
  options: SyncServiceOptions,
  remote: SyncRemotePort,
  metadata: SyncMetadata,
  spaceId: string
): Promise<{
  devices: LoadedSyncDevice[];
  /** Some other device's teams and presets are unknown and the user has not dismissed it. */
  agentsUnavailable: boolean;
}> {
  const loaded = await remote.devices(spaceId, metadata.devices);
  const broken = new Map(
    (remote.unreadableDevices?.() ?? []).map(({ id, name }) => [id, name])
  );
  // This device's own record can be rebuilt from what it remembers publishing.
  const devices = loaded.filter(
    (entry) =>
      entry.commit.deviceId !== metadata.deviceId ||
      !(broken.has(metadata.deviceId) || hasBrokenAgentIndex(entry))
  );
  broken.delete(metadata.deviceId);
  const { ignoredDevices } = await options.local.state();
  let agentsUnavailable = false;
  for (const entry of devices) {
    if (!hasBrokenAgentIndex(entry)) continue;
    const { deviceId, deviceName } = entry.commit;
    broken.set(deviceId, deviceName);
    agentsUnavailable ||= !ignoredDevices.includes(deviceId);
  }
  await options.local.update({
    unreadableDevices: [...broken].map(([id, name]) => ({ id, name })),
    // A device that recovered may ask again if it breaks once more.
    ignoredDevices: ignoredDevices.filter((id) => broken.has(id))
  });
  return { devices, agentsUnavailable };
}
