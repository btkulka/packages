# @btkulka/fs-kit

Files that survive a crash, and the small helpers around them, for Ben's Node apps. Node only, with no runtime dependencies. It covers:

- Atomic writes: a temp file beside the target, fsync, then a rename that is retried while Windows says the file is busy.
- Small files cached by modified time.
- JSON on top of both. A damaged file is moved aside and reported instead of being read as empty.
- A line splitter for process output.
- A concurrency pool.
- A folder into a .zip, with a count of files as they go in (the system's zip, or tar.exe on Windows).

It is lifted from Benhäus (`src/main/fileCache.ts`, `logLines.ts`, two copies of `mapLimit`) and reddit-search-lists-app (`src/lib/pool.js`).

```json
"dependencies": { "@btkulka/fs-kit": "file:../packages/fs-kit" }
```

```ts
import { readJsonFile, writeJsonFile, onDamagedFile } from "@btkulka/fs-kit";

const globals = normalize(readJsonFile(GLOBALS_FILE, {}));   // missing or damaged: {}; damaged is kept aside
writeJsonFile(GLOBALS_FILE, globals);                        // folder made, indent 2, temp + fsync + rename
onDamagedFile((d) => notify(`${d.path} was damaged; kept as ${d.movedTo}`));
```

## API

```ts
// atomic writes
writeAtomic(path, data: string | Uint8Array, o?: { tmp?; mkdir?: false; mode?; timeoutMs?: 2000 } | tmpPath): void
renameRetry(from, to, o?: { timeoutMs?: 2000 }): void      // EPERM/EBUSY/EACCES retried, 10 ms doubling to 250 ms
isBusy(err): boolean; BUSY_CODES; pauseSync(ms); tempPathFor(path)

// cached text
readText(path): string                                     // from memory unless mtime, size or inode moved; throws like readFileSync
writeText(path, text, o?: WriteAtomicOptions): void        // atomic, and caches what it wrote
forgetText(path?): void

// JSON
readJsonFile<T>(path): T | undefined
readJsonFile<T>(path, fallback: T): T                      // missing or damaged: fallback
writeJsonFile(path, value, o?: { indent?: 2; newline?: false; mkdir?: true; ... }): string

// damaged files
setAside(path, error): DamagedFile                         // to <path>.corrupt-<time>, copied if it can't move, throws if neither
onDamagedFile(fn: (d: DamagedFile) => void): () => void    // anything found before the first listener goes to it
reportDamaged(d); setFsKitLogger(fn)                       // log lines default to console.warn
interface DamagedFile { path; movedTo?; error; at }

// process output
lineSplitter(o?: { maxLine?: 4096 }): { push(chunk): string[]; end(): string[] }; MAX_LINE

// concurrency
mapLimit(items, limit, fn(item, index), o?: { onResult?; onError?; shouldStop?; signal? }): Promise<R[]>
createPool(limit): { run(fn): Promise<T>; active; pending }

// zip
zipFolder(dir, zipPath, o?: { onProgress?(files); signal?; store?: STORED_EXTENSIONS }): Promise<{ path; bytes; files }>
zipCommand(zipPath, name, store?, platform?): { cmd; args }   // pure; zippedFile(line, platform?): string | null
```

- **`readJsonFile` never reads a damaged file as empty.** A file that is there but won't parse is moved aside, and so is an empty one. The read then returns the fallback, so the next write starts fresh while the old bytes stay on disk. A busy file is read again for up to a second. Any other read error (a lock, a permission) throws, so a change made on top of the read can't wipe the file.
- **One cache and one set of listeners per module copy.** An app that loads the package both as ESM and as CommonJS gets two of each. Use one form.
- **`mapLimit` stops starting work after the first throw** unless you pass `onError`. The Benhäus copies kept pulling items after a failure. Items it never started, and items that threw while `onError` handled them, are `undefined` in the result. `shouldStop` and `signal` stop new starts and resolve with what finished.
- **`zipFolder` puts the folder in under its own name**, so the archive opens to one folder. Photos, video, audio and archives are stored as they are and the rest is deflated. It refuses a `zipPath` that is already there, because zip would add to the old archive. A failure or a stop removes the half-written archive. It uses Info-ZIP's `zip` on macOS and Linux and `tar.exe -a` on Windows 10 and later, by its System32 path, because Git's GNU tar comes first on PATH where Git's tools are and can't write a zip. On Windows `.DS_Store` is excluded, folders aren't counted (bsdtar lists them without a slash), and everything is deflated (`store` is ignored). Both write Zip64 when an archive needs it.
- **`lineSplitter` follows terminal rules.** A line that ends mid-read waits for the rest. A `\r` without a `\n` starts the line over, so only the last redraw of a progress bar is kept. Lines past `maxLine` end in `… (N more chars)`. Use one splitter per stream.

## Moving apps onto it

| Was | Now | Differences |
|---|---|---|
| benhaus `main/fileCache.ts` (`readText`, `writeText`, `writeAtomic`, `renameRetry`, `readJsonFile`, `setAside`, `onDamagedFile`, `reportDamaged`, `DamagedFile`) | the same names | `writeAtomic`'s third argument may still be the temp path. Log lines say `[fs-kit]`, not `[files]`. `setFsKitLogger` redirects them. |
| `writeText(p, JSON.stringify(v, null, 2))` | `writeJsonFile(p, v)` | Also makes the folder. Pass `{ mkdir: false }` to keep the old behaviour. |
| benhaus `main/logLines.ts` | `lineSplitter`, `MAX_LINE` | Takes `{ maxLine }`. |
| benhaus `mcp/shared.ts` `mapLimit`, `repoSync.ts` `mapLimit` | `mapLimit` | Stops starting new items after a throw. The callback also gets the index. |
| reddit `lib/pool.js` `pool`, `mapPool` | `createPool`, `mapLimit` (same options) | Same behaviour, except no new starts after an unhandled throw. `JobRunner` isn't carried: nothing used it. |
| reddit `storage/*.js` `try { JSON.parse(readFileSync) } catch { default }` / `mkdirSync` + `writeFileSync` | `readJsonFile(file, default)` / `writeJsonFile(file, value)` | A damaged file is kept aside, not silently replaced by defaults on the next write. Writes are atomic. `lists.js` reads a folder of files; give each file the same pair. |

## Tests

`npm test`: 30 tests on `node:test` in a temp folder. They port Benhäus's fileCache and logLines tests. The busy rename is simulated through `renameRetry`'s `rename` option, which stands in for `fs.renameSync`.
