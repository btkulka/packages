// @btkulka/fs-kit: files that survive a crash, and the small helpers around them. Atomic writes (temp file, fsync,
// rename retried while Windows says the file is busy), small files cached by mtime, JSON read and written on top of
// both with a damaged file moved aside and reported, a log line splitter for process output, and a concurrency pool.
// Node only. Source imports use .js extensions; no import.meta or top-level await (the CommonJS build needs neither).

export { BUSY_CODES, isBusy, pauseSync, renameRetry, tempPathFor, writeAtomic, type RenameRetryOptions, type WriteAtomicOptions } from "./atomic.js";
export { forgetText, readText, writeText } from "./cache.js";
export { onDamagedFile, reportDamaged, setAside, setFsKitLogger, type DamagedFile } from "./damaged.js";
export { readJsonFile, writeJsonFile, type WriteJsonOptions } from "./json.js";
export { jsonStore, type JsonStore, type JsonStoreOptions } from "./store.js";
export { lineSplitter, MAX_LINE, type LineSplitter, type LineSplitterOptions } from "./lines.js";
export { createPool, mapLimit, type MapLimitOptions, type Pool } from "./pool.js";
export { STORED_EXTENSIONS, zipCommand, zipFolder, zippedFile, type ZipFolderOptions, type ZipFolderResult } from "./zip.js";
