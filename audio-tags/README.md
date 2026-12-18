# @btkulka/audio-tags

Tags inside audio files, read and written by hand, plus what the headers say about the file. It replaces the two hand-written parsers in nhi-dashboard (`src/tags.js`, and the probes in `src/media.js`) and candybar-manager (`audioSniff.ts`, `djTags.ts`, `aiffRepair.ts`, `audioIntegrityCheck.ts`, `lib/audioExts.mjs`, `lib/walkAudioFiles.mjs`, `sniffFormat` in `lib/sourcing/downloads.mjs`).

- **Read** every tag container: ID3v2.2/2.3/2.4 (unsynchronisation, extended headers, 2.4 data-length frames), ID3v1/1.1, APEv2, RIFF `LIST INFO`, `bext` (with v2 loudness), `acid`, the AIFF `NAME`/`AUTH`/`ANNO`/`(c) `/`COMT` chunks and `ID3 ` chunk, FLAC and Ogg Vorbis/Opus comments with pictures, and the M4A `ilst` (freeform `----` atoms included). It reports every entry and distils one set of fields: title, artist, BPM, key, remixer, ISRC, writers, producers, label, date, track, comment, explicit…
- **Write** a tagged WAV, AIFF, MP3 or FLAC. The audio is copied byte for byte, and frames this package doesn't write (Serato beatgrids, replay gain, PRIV) are carried over. The file goes to a temporary name beside the destination, is flushed and size-checked, then renamed into place. It works as a copy or in place.
- **Format from bytes** (`sniffFormat`), **duration and format** from the headers (WAV/RF64, AIFF/AIFC, FLAC, MP3 with Xing/Info or CBR, MP4), **image size** (PNG, JPEG, GIF, WebP).
- **AIFF health**: the AIFC compressionType repair and the byte-swapped PCM check.
- **Files**: `AUDIO_EXTS` and a recursive `walkAudioFiles`.

Node only (`node:fs`), no runtime dependencies, ESM and CommonJS.

```json
"dependencies": { "@btkulka/audio-tags": "file:../packages/audio-tags" }
```

## API

```ts
import { readTags, writeTags, writeTaggedCopy, probeAudioFile, sniffFormat } from "@btkulka/audio-tags";

const t = readTags("D:/Masters/Say Less.wav");
// { format: "wav", containers: ["riff-info", "id3v2.3"],
//   entries: [{ key: "id3:TBPM", label: "BPM", value: "128" }, …],
//   fields: { title, artist, bpm: 128, key: "8A", remixer, isrc, … },
//   picture: { mime, bytes, width, height, type } | null }

await writeTags("D:/Masters/Say Less.wav", { key: "8A", bpm: 128, remixer: "NHI" });          // in place, safely
await writeTaggedCopy(src, dest, fields, { mime: "image/jpeg", data, width, height });     // a copy with a cover
probeAudioFile(file);  // { format: "wav", sample_rate: 48000, bit_depth: 24, channels: 2, duration_seconds: 151.2 }
sniffFormat(firstBytes); // { ext: "aiff", lossless: true }
```

**Reading**
- `readTags(file): ReadTagsResult`, and `readTagsFromBuffer(buf)` for bytes already in memory. The format comes from the bytes, not the extension. It never throws for a file it doesn't understand; it throws only when the file can't be opened.
- `readPicture(file)`: the first embedded picture with its bytes.
- `fieldsFrom(entries)`: the distiller on its own. `SOURCES` lists where each field is read from, in order. Key and BPM fall back to the TXXX `INITIALKEY`/`BPM`/`REMIXER` frames an old ffmpeg write left, and BPM last of all to the ACID tempo.
- Lower level: `parseId3v2`, `parseId3v1`, `rawFrames`, `id3v2Length`, `id3Text`, `parseInfo`, `parseBext`, `parseAcid`, `parseVorbisComments`, `parseFlacPicture`.
- `readDjTags(musicMetadataResult)`: key, BPM and remixer from a music-metadata result, with the legacy TXXX fallback. It is typed structurally, so this package doesn't depend on music-metadata. `djTagsFromFields(fields)` gives the same three from `readTags`.

**Writing**
- `planTaggedCopy(file, fields, picture?, { clearBlank?, vendor? }): TagPlan` returns `{ ok: true, format, parts, length }` or `{ ok: false, reason }`. A plan is a list of buffers and byte ranges of the original, so its length is known before anything is written and the audio is streamed, never held in memory.
- `writePlan(plan, src, dest)`: temp file, fsync, size check, rename. `streamPlan(plan, src, writable)` is for an HTTP download.
- `writeTaggedCopy(src, dest, fields, picture?, opts?)` refuses `dest === src`. `writeTags(file, fields, picture?, opts?)` tags in place through the same temp-and-rename.
- What gets written: ID3v2.3 (UTF-16 when Latin-1 can't hold the text, `TXXX:INITIALKEY` beside `TKEY`, `TPE4` remixer, `IPLS` producer, an `APIC`), and also a `LIST INFO` for WAV, the AIFF text chunks for AIFF, and an ID3v1.1 tail for MP3. FLAC gets a Vorbis comment, the original vendor kept, a `PICTURE`, and 4 KB of padding.
- A blank or missing field writes nothing, and an old frame of that kind is carried over. Pass `clearBlank: true` to have a field that is present but blank (`null`, `""`) remove the old frames instead.
- `canTag(formatOrMime)`, and the builders `buildId3v2`, `buildId3v1`, `infoChunk`, `vorbisComment`, `flacBlock`, `flacPictureBlock`, `chunk`.

**Headers**
- `probeAudioFile(file)` reads the first MB and seeks where that isn't enough: past a big ID3 tag (a 1 MB cover) to the first MPEG frame, or to a `moov` at the end of an MP4. It also leaves an ID3v1 tail out of an MP3's CBR duration.
- `probeWav`, `probeAiff`, `probeFlac`, `probeMp3(buf, audioBytes, start?)`, `probeMp4`, `probeAudio(head, fileBytes)` work on a header window. `extendedFloat`, `imageSize(buf)`.

**Sniffing**
- `sniffFormat(buf)` returns `{ ext: wav|aiff|aifc|flac|ogg|mp3|m4a|zip|rar|null, lossless }`. `sniffAudio(buf)` does the same but gives `ext: null` for archives. `sniffFile(path)` reads the first 4 KB and sniffs them.
- `extFromUrlOrType(url, contentType)` reads the extension from the URL path, ignoring the query string, and falls back to the Content-Type.

**AIFF**
- `diagnoseAiffHeader(file)` returns `{ kind: ok | not-aiff | no-comm | invalid-compression-type | bad-header, compressionTypeOffset?, currentCompressionType? }`.
- `repairAiffHeader(file)` returns `{ repaired, offset?, was? }`. It sets an invalid AIFC compressionType to `NONE` in a copy and renames that over the original. It throws when the file isn't repairable.
- `checkAiffIntegrity(file)` returns `{ status: ok | byte_swapped | unknown }`. It measures the lag-1 coherence of each channel in 16 KB of PCM about a second in, and honours `sowt` (little-endian) and the other integer PCM types. Float or µ-law audio comes back `unknown`.

**Files**
- `AUDIO_EXTS` (`.aif .aiff .wav .mp3 .m4a .flac`), `isAudioPath(p)`.
- `walkAudioFiles(root, { extensions?, onError? })` returns absolute paths. It skips dot-entries and reports folders it can't read (to stderr by default) instead of swallowing the error.

## Where the two apps disagreed

| Piece | nhi-dashboard | candybar-manager | Here |
|---|---|---|---|
| Format detection | by extension (`mimeOf`), except a sniff for an ID3-prefixed FLAC | by bytes (`sniffAudio`, `sniffFormat`) | by bytes everywhere; RF64 is a WAV; an ID3 tag in front of `fLaC` is a FLAC, not an MP3 |
| Two `sniffFormat`s | n/a | `audioSniff.ts` had no zip/rar; `downloads.mjs` did | `sniffFormat` has them, `sniffAudio` leaves them out |
| Key, BPM, remixer | read TKEY/TBPM/TPE4, TXXX fallbacks, Vorbis, MP4 freeform | music-metadata's `common` plus a legacy TXXX fallback | both; `readTags` reads them from every container |
| Writes | copy via `${dest}.part` and rename | AIFF repair overwrote 4 bytes in place | temp file with a random name, fsync, size check, rename, always |
| AIFF integrity | n/a | compared interleaved neighbours (L against R), skipped "1 s" of mono | per-channel coherence, skip counts channels, non-PCM compression is `unknown` |
| MP3 duration | head window only (no frame found behind a tag over 1 MB) | n/a | seeks past the tag; ID3v1 tail excluded |
| MP4 duration | head window only (no duration when `moov` is at the end) | n/a | seeks to `moov` |

## Not done

- Writing M4A `ilst` and Ogg comments. Neither app did it. An M4A write has to rewrite `moov` and shift the `stco`/`co64` chunk offsets, and isn't worth it until an app needs it.
- RF64 WAVs (over 4 GB) are read but can't be tagged.
