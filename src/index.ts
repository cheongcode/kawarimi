export { guard, KillSwitch, type GuardOptions, type LogEntry } from './guard.js';
export { hideCsv, type CsvCheck, type CsvOptions, type HiddenCsv } from './table.js';
export { Vault, explain, safeRestore, type Finding, StreamRestorer, GuardError, type VaultOptions, type Found, type Finder } from './vault.js';
export { detect, isNric, isUen, type Kind, type Span } from './detect.js';
export type { Secret, Secrets, SecretUse } from './secrets.js';
