import { loadSessionCode, registerStandardCommands, RemoteDevice } from '@rideshotgun/remote';
import { currentBundle, watchForNewBuild } from './auto-reload.js';
import { relayTransport } from './relay.js';

/**
 * Rejoins the remote session started on the probe page, if there is one, so the helper stays
 * connected when the car moves between pages. Returns `undefined` when no session was started.
 */
export function resumeRemoteSession(): RemoteDevice | undefined {
  const code = loadSessionCode();
  if (code === undefined) {
    return undefined;
  }
  const label = currentBundle();
  const transport = relayTransport();
  const device = new RemoteDevice(
    label === undefined ? { code, transport } : { code, transport, label },
  );
  // The person in the car turned this on, so the helper gets a full console.
  registerStandardCommands(device, { allowEval: true });
  device.start();
  watchForNewBuild();
  return device;
}
