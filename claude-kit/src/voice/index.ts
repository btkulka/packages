import type { HostVoice } from "../host/host.js";
import { piper, type PiperOptions } from "./piper.js";
import { whisperCpp, type WhisperOptions } from "./whisper.js";

// @btkulka/claude-kit/voice: a ChatHost's voice, on this machine and free.
// whisperCpp() hears (whisper.cpp), piper() speaks (Piper), and localVoice()
// is both, as far as they're set up (scripts/voice-setup.mjs puts them in
// voiceDir()). Without a speak, the screens read replies with the browser's
// voices.
//
//   new ChatHost({ …, voice: localVoice({ whisper: { prompt: "Benhäus, NHI, Claude Code" } }) })

export { voiceDir } from "./files.js";
export { whisperCpp, bestModel, cleanTranscript, type WhisperOptions } from "./whisper.js";
export { piper, piperVoice, piperLine, type PiperOptions } from "./piper.js";

/**
 * whisper.cpp to hear and Piper to speak, each only if it's set up on this machine (or `false` to leave it out):
 * without Piper the screens read replies with the browser's voices; without whisper there's no mic. A mic
 * opening warms both; the host ending stops both.
 */
export function localVoice(o: { whisper?: WhisperOptions | false; piper?: PiperOptions | false } = {}): HostVoice {
  const hear = o.whisper === false ? undefined : whisperCpp(o.whisper);
  const say = o.piper === false ? undefined : piper(o.piper);
  const ears = hear?.ready() ? hear : undefined;
  const mouth = say?.ready() ? say : undefined;
  return {
    ...(ears ? { transcribe: ears.transcribe } : {}),
    ...(mouth ? { speak: mouth.speak } : {}),
    warm: async () => {
      await Promise.all([ears?.warm(), mouth?.warm()]);
    },
    dispose: () => {
      hear?.dispose();
      say?.dispose();
    },
  };
}
