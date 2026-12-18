// The vocabularies: the ID3v1 genre table, labels for every key a reader reports, and
// where each flat field is read from, in order of preference, across every container.

// The ID3v1 genre table, which ID3v2's TCON and MP4's gnre still index into. The order
// is the standard's; the gap at 133 is deliberate.
export const GENRES: readonly string[] = ['Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal', 'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise', 'AlternRock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychadelic', 'Rave', 'Showtunes', 'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock', 'Folk', 'Folk-Rock', 'National Folk', 'Swing', 'Fast Fusion', 'Bebob', 'Latin', 'Revival', 'Celtic', 'Bluegrass', 'Avantgarde', 'Gothic Rock', 'Progressive Rock', 'Psychedelic Rock', 'Symphonic Rock', 'Slow Rock', 'Big Band', 'Chorus', 'Easy Listening', 'Acoustic', 'Humour', 'Speech', 'Chanson', 'Opera', 'Chamber Music', 'Sonata', 'Symphony', 'Booty Bass', 'Primus', 'Porn Groove', 'Satire', 'Slow Jam', 'Club', 'Tango', 'Samba', 'Folklore', 'Ballad', 'Power Ballad', 'Rhythmic Soul', 'Freestyle', 'Duet', 'Punk Rock', 'Drum Solo', 'A capella', 'Euro-House', 'Dance Hall', 'Goa', 'Drum & Bass', 'Club-House', 'Hardcore', 'Terror', 'Indie', 'BritPop', '', 'Polsk Punk', 'Beat', 'Christian Gangsta Rap', 'Heavy Metal', 'Black Metal', 'Crossover', 'Contemporary Christian', 'Christian Rock', 'Merengue', 'Salsa', 'Thrash Metal', 'Anime', 'JPop', 'Synthpop'];

export const ID3_LABELS: Record<string, string> = {
  TIT1: 'Grouping', TIT2: 'Title', TIT3: 'Subtitle', TPE1: 'Artist', TPE2: 'Album artist', TPE3: 'Conductor', TPE4: 'Remixer',
  TALB: 'Album', TCON: 'Genre', TBPM: 'BPM', TKEY: 'Key', TSRC: 'ISRC', TCOM: 'Composer', TEXT: 'Lyricist', TPUB: 'Publisher',
  TYER: 'Year', TDAT: 'Date (DDMM)', TIME: 'Time', TDRC: 'Recording date', TDRL: 'Release date', TDOR: 'Original release date', TORY: 'Original year',
  TRCK: 'Track', TPOS: 'Disc', TCOP: 'Copyright', TPRO: 'Produced notice', TENC: 'Encoded by', TSSE: 'Encoder settings', TLEN: 'Length (ms)',
  TLAN: 'Language', TMED: 'Media', TMOO: 'Mood', TOPE: 'Original artist', TOAL: 'Original album', TOFN: 'Original filename', TOLY: 'Original lyricist',
  TOWN: 'Owner', TRSN: 'Station', TRSO: 'Station owner', TSOA: 'Album sort', TSOP: 'Artist sort', TSOT: 'Title sort', TSO2: 'Album artist sort',
  TSOC: 'Composer sort', TSST: 'Set subtitle', TDEN: 'Encoding time', TDTG: 'Tagging time', TFLT: 'File type', TRDA: 'Recording dates', TSIZ: 'Size',
  TDLY: 'Playlist delay', TCMP: 'Compilation', COMM: 'Comment', USLT: 'Lyrics', APIC: 'Picture', TXXX: 'User text', WXXX: 'User URL',
  WOAF: 'File URL', WOAR: 'Artist URL', WOAS: 'Source URL', WPUB: 'Publisher URL', WCOM: 'Commercial URL', WCOP: 'Copyright URL', WORS: 'Station URL',
  WPAY: 'Payment URL', IPLS: 'Involved people', TIPL: 'Involved people', TMCL: 'Musician credits', UFID: 'Unique file id', PRIV: 'Private',
  GEOB: 'Object', POPM: 'Rating', PCNT: 'Play count', MCDI: 'CD identifier', RVA2: 'Volume adjustment', RVAD: 'Volume adjustment', SYLT: 'Synced lyrics',
  ETCO: 'Event timing', MLLT: 'MPEG lookup', SYTC: 'Synced tempo', AENC: 'Encryption', LINK: 'Link', POSS: 'Position sync', USER: 'Terms of use',
  OWNE: 'Ownership', COMR: 'Commercial', ENCR: 'Encryption method', GRID: 'Group id', SEEK: 'Seek', SIGN: 'Signature', ASPI: 'Seek index',
};
// ID3v2.2 used three-letter ids. These are the ones that have a 2.3 name.
export const V22: Record<string, string> = {
  TT1: 'TIT1', TT2: 'TIT2', TT3: 'TIT3', TP1: 'TPE1', TP2: 'TPE2', TP3: 'TPE3', TP4: 'TPE4', TAL: 'TALB', TCO: 'TCON', TBP: 'TBPM', TKE: 'TKEY',
  TRC: 'TSRC', TCM: 'TCOM', TXT: 'TEXT', TPB: 'TPUB', TYE: 'TYER', TDA: 'TDAT', TIM: 'TIME', TRK: 'TRCK', TPA: 'TPOS', TCR: 'TCOP', TEN: 'TENC',
  TSS: 'TSSE', TLE: 'TLEN', TLA: 'TLAN', TMT: 'TMED', TOA: 'TOPE', TOT: 'TOAL', TOF: 'TOFN', TOL: 'TOLY', TOR: 'TORY', TSA: 'TSOA', TSP: 'TSOP',
  TST: 'TSOT', TCP: 'TCMP', COM: 'COMM', ULT: 'USLT', PIC: 'APIC', TXX: 'TXXX', WXX: 'WXXX', WAF: 'WOAF', WAR: 'WOAR', WAS: 'WOAS', WPB: 'WPUB',
  WCM: 'WCOM', WCP: 'WCOP', IPL: 'IPLS', UFI: 'UFID', GEO: 'GEOB', POP: 'POPM', CNT: 'PCNT', MCI: 'MCDI', RVA: 'RVAD', SLT: 'SYLT', ETC: 'ETCO',
};
export const PIC_TYPES: readonly string[] = ['Other', 'Icon', 'Other icon', 'Front cover', 'Back cover', 'Leaflet', 'Media', 'Lead artist', 'Artist', 'Conductor', 'Band', 'Composer', 'Lyricist', 'Recording location', 'During recording', 'During performance', 'Screen capture', 'Fish', 'Illustration', 'Band logo', 'Publisher logo'];

export const INFO_LABELS: Record<string, string> = {
  INAM: 'Title', IART: 'Artist', IPRD: 'Album', IGNR: 'Genre', ICRD: 'Date', ICMT: 'Comment', ICOP: 'Copyright', ISFT: 'Software', IENG: 'Engineer',
  ITRK: 'Track', IKEY: 'Keywords', ISBJ: 'Subject', ISRC: 'Source', ITCH: 'Technician', IMED: 'Medium', ICMS: 'Commissioned', IARL: 'Archival location',
  IPRT: 'Part', ILNG: 'Language', ISRF: 'Source form', IDIT: 'Digitised', ICNT: 'Country', IBPM: 'BPM', IAAR: 'Album artist', ICMP: 'Composer', ILYR: 'Lyrics',
};
export const RIFF_NOTED: Record<string, string> = { iXML: 'iXML', axml: 'EBU axml', _PMX: 'XMP', 'cue ': 'Cue points', smpl: 'Sampler', cart: 'CART', inst: 'Instrument', plst: 'Playlist', labl: 'Labels' };

export const VC_LABELS: Record<string, string> = {
  TITLE: 'Title', VERSION: 'Version', ARTIST: 'Artist', ALBUMARTIST: 'Album artist', 'ALBUM ARTIST': 'Album artist', ALBUM: 'Album', GENRE: 'Genre', BPM: 'BPM',
  INITIALKEY: 'Initial key', KEY: 'Key', ISRC: 'ISRC', COMPOSER: 'Composer', PRODUCER: 'Producer', PUBLISHER: 'Publisher', LABEL: 'Label',
  ORGANIZATION: 'Organization', REMIXER: 'Remixer', DATE: 'Date', YEAR: 'Year', TRACKNUMBER: 'Track number', TRACKTOTAL: 'Track total', TOTALTRACKS: 'Track total',
  DISCNUMBER: 'Disc number', COMMENT: 'Comment', DESCRIPTION: 'Description', COPYRIGHT: 'Copyright', LICENSE: 'License', CONTACT: 'Contact', URL: 'URL',
  ENCODER: 'Encoder', LYRICS: 'Lyrics', UNSYNCEDLYRICS: 'Lyrics', PERFORMER: 'Performer', LOCATION: 'Location', ITUNESADVISORY: 'Advisory',
  ORIGINALARTIST: 'Original artist', VENDOR: 'Vendor', REPLAYGAIN_TRACK_GAIN: 'ReplayGain track', REPLAYGAIN_TRACK_PEAK: 'ReplayGain peak',
};
export const MP4_LABELS: Record<string, string> = {
  '©nam': 'Title', '©ART': 'Artist', aART: 'Album artist', '©alb': 'Album', '©gen': 'Genre', gnre: 'Genre', tmpo: 'BPM', '©day': 'Date',
  '©wrt': 'Composer', '©cmt': 'Comment', trkn: 'Track', disk: 'Disc', covr: 'Cover', '©too': 'Encoder', cprt: 'Copyright', '©lyr': 'Lyrics',
  rtng: 'Advisory', '©grp': 'Grouping', desc: 'Description', ldes: 'Long description', '©prd': 'Producer', cpil: 'Compilation', pgap: 'Gapless',
  soal: 'Album sort', soar: 'Artist sort', sonm: 'Title sort', purd: 'Purchase date', '©enc': 'Encoded by', keyw: 'Keywords', catg: 'Category', '©st3': 'Subtitle',
};

// Where each flat field is read from, in order of preference, across every container.
// A source ending in ':*' matches any key with that prefix (a COMM with a description).
export const SOURCES: Record<string, readonly string[]> = {
  title: ['id3:TIT2', 'vc:TITLE', 'mp4:©nam', 'info:INAM', 'aiff:NAME', 'id3v1:title', 'bext:description'],
  version: ['id3:TIT3', 'vc:VERSION', 'vc:SUBTITLE', 'id3:TXXX:VERSION', 'id3:TXXX:MIXNAME', 'mp4:©st3', 'mp4:----:com.apple.iTunes:SUBTITLE'],
  artist: ['id3:TPE1', 'vc:ARTIST', 'mp4:©ART', 'info:IART', 'aiff:AUTH', 'id3v1:artist'],
  album_artist: ['id3:TPE2', 'vc:ALBUMARTIST', 'vc:ALBUM ARTIST', 'mp4:aART', 'info:IAAR'],
  album: ['id3:TALB', 'vc:ALBUM', 'mp4:©alb', 'info:IPRD', 'id3v1:album'],
  remixer: ['id3:TPE4', 'vc:REMIXER', 'vc:MIXARTIST', 'id3:TXXX:REMIXER', 'mp4:----:com.apple.iTunes:REMIXER'],
  original_artist: ['id3:TOPE', 'vc:ORIGINALARTIST', 'vc:ORIGINAL ARTIST'],
  genre: ['id3:TCON', 'vc:GENRE', 'mp4:©gen', 'mp4:gnre', 'info:IGNR', 'id3v1:genre'],
  bpm: ['id3:TBPM', 'vc:BPM', 'mp4:tmpo', 'id3:TXXX:BPM', 'vc:TEMPO', 'info:IBPM', 'acid:tempo'],
  key: ['id3:TKEY', 'vc:INITIALKEY', 'vc:KEY', 'id3:TXXX:INITIALKEY', 'id3:TXXX:INITIAL KEY', 'id3:TXXX:KEY', 'mp4:----:com.apple.iTunes:initialkey', 'mp4:----:com.apple.iTunes:INITIALKEY', 'mp4:----:com.apple.iTunes:KEY'],
  isrc: ['id3:TSRC', 'vc:ISRC', 'id3:TXXX:ISRC', 'mp4:----:com.apple.iTunes:ISRC'],
  writers: ['id3:TCOM', 'vc:COMPOSER', 'mp4:©wrt', 'id3:TXXX:COMPOSER', 'info:ICMP', 'id3:TEXT', 'vc:LYRICIST'],
  producers: ['id3:TIPL:producer', 'id3:IPLS:producer', 'vc:PRODUCER', 'id3:TXXX:PRODUCER', 'mp4:©prd', 'mp4:----:com.apple.iTunes:PRODUCER'],
  publisher: ['id3:TPUB', 'vc:PUBLISHER', 'vc:LABEL', 'vc:ORGANIZATION', 'id3:TXXX:LABEL', 'id3:TXXX:PUBLISHER', 'mp4:----:com.apple.iTunes:LABEL', 'mp4:----:com.apple.iTunes:PUBLISHER'],
  date: ['id3:TDRC', 'id3:TDRL', 'vc:DATE', 'mp4:©day', 'info:ICRD', 'id3:TYER', 'vc:YEAR', 'id3v1:year', 'bext:origination_date'],
  track_number: ['id3:TRCK', 'vc:TRACKNUMBER', 'mp4:trkn', 'info:ITRK', 'id3v1:track'],
  track_total: ['vc:TRACKTOTAL', 'vc:TOTALTRACKS'],
  comment: ['id3:COMM', 'id3:COMM:*', 'vc:COMMENT', 'vc:DESCRIPTION', 'mp4:©cmt', 'info:ICMT', 'aiff:ANNO', 'id3v1:comment'],
  copyright: ['id3:TCOP', 'vc:COPYRIGHT', 'mp4:cprt', 'info:ICOP', 'aiff:(c) '],
  url: ['id3:WOAF', 'id3:WXXX', 'id3:WXXX:*', 'vc:URL', 'vc:WWW', 'vc:WEBSITE', 'vc:CONTACT'],
  artist_url: ['id3:WOAR', 'vc:CONTACT'],
  explicit: ['id3:TXXX:ITUNESADVISORY', 'vc:ITUNESADVISORY', 'mp4:rtng'],
  lyrics: ['id3:USLT', 'id3:USLT:*', 'vc:LYRICS', 'vc:UNSYNCEDLYRICS', 'mp4:©lyr', 'info:ILYR'],
  encoder: ['id3:TSSE', 'id3:TENC', 'vc:ENCODER', 'mp4:©too', 'info:ISFT', 'vc:VENDOR'],
};

/** ID3v1 genre name from "(17)", "17" or "(17)Rock". Anything else is returned as it is. */
export function genreName(v: unknown): string {
  const s = String(v).trim();
  const m = s.match(/^\((\d+)\)(.*)$/) || s.match(/^(\d+)$/);
  if (!m) return s;
  const rest = (m[2] || "").trim();
  return rest || GENRES[Number(m[1])] || s;
}

export const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const AIFF_TEXT: Record<string, string> = { NAME: "Title", AUTH: "Artist", ANNO: "Comment", "(c) ": "Copyright" };
