// @btkulka/syncthing-kit: Syncthing on Ben's machines. Find it, install it (winget, Homebrew), make its config,
// start it detached; a REST client for its config (options, GUI, folders, devices, pending offers, connections,
// ignores, status); and the setup steps on top: lock it to one address (the tailnet IP), a GUI password, a versioned
// folder, a peer added at its address with folders shared. Node only. data-sync assumes all this is done.
// Source imports use .js extensions; no import.meta or top-level await (the CommonJS build needs neither).

export {
  findSyncthing,
  generateSyncthingConfig,
  installSyncthing,
  knownSyncthingPaths,
  parseSyncthingConfig,
  readSyncthingAccess,
  startSyncthing,
  syncthingConfigPath,
  type InstallOptions,
  type PlatformOptions,
  type StartOptions,
  type SyncthingAccess,
} from "./install.js";
export {
  createSyncthingClient,
  SyncthingError,
  type CallOptions,
  type PendingDevices,
  type PendingFolders,
  type SyncthingClient,
  type SyncthingClientOptions,
  type SyncthingConnections,
  type SyncthingDevice,
  type SyncthingFolder,
  type SyncthingFolderStatus,
  type SyncthingGui,
  type SyncthingOptions,
  type SyncthingStatus,
} from "./client.js";
export {
  DEFAULT_IGNORES,
  deviceAddresses,
  ensureFolder,
  ensureSyncthing,
  guardGui,
  isLockedTo,
  lockedOptions,
  lockToAddress,
  pairDevice,
  sharedWith,
  SYNC_PORT,
  type EnsureFolderOptions,
  type EnsureSyncthingOptions,
  type GuardGuiResult,
  type PairDeviceOptions,
  type PairDeviceResult,
  type SyncthingSetup,
} from "./setup.js";
export { defaultRunner, type Runner, type RunResult } from "./run.js";
