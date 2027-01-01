// @btkulka/macos-photos: macOS Photos, read-only. Node only; the app hands in the SQLite driver.

export {
  matchedCard,
  photosDatabasePath,
  photosLibraryPath,
  readPeople,
  type FaceCrop,
  type KeyFace,
  type MatchedCard,
  type PhotosPerson,
  type PhotosResult,
  type ReadPeopleOptions,
} from "./people.js";
export { PlistUid, parseBplist, unarchive, type PlistValue } from "./plist.js";
