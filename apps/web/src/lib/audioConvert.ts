/**
 * Convert browser recordings (often WebM/Opus) to mono 16-bit PCM WAV so the
 * keyless free transcription provider can read them. 16 kHz is used for short
 * recordings; longer ones step down to 8 kHz so a lecture up to about 15 minutes
 * fits under the provider's 15 MB inline audio limit.
 */
export const MAX_WAV_BYTES = 14.5 * 1024 * 1024;
export const MAX_WAV_MINUTES = 15;

export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeString = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index] ?? 0));
    const value = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, value, true);
    offset += 2;
  }
  return buffer;
}

/** Downsample mono audio with linear interpolation. */
export function resampleMono(input: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (inputRate === outputRate) return input;
  const ratio = inputRate / outputRate;
  const length = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const right = Math.min(input.length - 1, left + 1);
    const weight = position - left;
    output[index] = (input[left] ?? 0) * (1 - weight) + (input[right] ?? 0) * weight;
  }
  return output;
}

export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0] ?? new Float32Array(0);
  const length = channels.reduce((max, channel) => Math.max(max, channel.length), 0);
  const mixed = new Float32Array(length);
  for (const channel of channels) {
    for (let index = 0; index < channel.length; index += 1) mixed[index] = (mixed[index] ?? 0) + (channel[index] ?? 0) / channels.length;
  }
  return mixed;
}

export interface WavConversionResult {
  blob: Blob;
  filename: string;
  converted: boolean;
  sampleRate: number | null;
  durationSec: number;
}

function baseName(filename: string): string {
  const name = (filename || "lecture-recording").replace(/\.[a-z0-9]{2,5}$/i, "").trim() || "lecture-recording";
  return name.slice(0, 120);
}

function isWav(blob: Blob, filename: string): boolean {
  return /audio\/(x-)?wav/i.test(blob.type) || /\.wav$/i.test(filename);
}

function isMp3(blob: Blob, filename: string): boolean {
  return /audio\/(mpeg|mp3)/i.test(blob.type) || /\.mp3$/i.test(filename);
}

/** Convert a recorded or uploaded blob to a WAV that fits the free provider's inline limit. */
export async function convertAudioForProvider(blob: Blob, filename: string): Promise<WavConversionResult> {
  if (isWav(blob, filename)) {
    if (blob.size > MAX_WAV_BYTES) {
      throw new Error("That WAV file is larger than 15 MB. The free provider accepts WAV up to about 15 minutes. Split it into shorter parts, or upload an MP3.");
    }
    return { blob, filename: `${baseName(filename)}.wav`, converted: false, sampleRate: null, durationSec: 0 };
  }
  if (isMp3(blob, filename) && blob.size <= MAX_WAV_BYTES) {
    return { blob, filename, converted: false, sampleRate: null, durationSec: 0 };
  }

  const AudioCtor = typeof window !== "undefined" ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
  if (!AudioCtor) throw new Error("This browser cannot convert the recording to WAV. Upload an MP3 or WAV file instead.");
  const buffer = await blob.arrayBuffer();
  const context = new AudioCtor();
  let decoded: AudioBuffer;
  try {
    decoded = await context.decodeAudioData(buffer.slice(0));
  } catch {
    throw new Error("The recording could not be converted to WAV in this browser. Try uploading an MP3 or WAV file, or record again.");
  } finally {
    void context.close().catch(() => {});
  }
  const durationSec = decoded.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0 || decoded.length === 0) {
    throw new Error("The recording was empty or too short to convert. Record for a few seconds and try again.");
  }
  if (durationSec > MAX_WAV_MINUTES * 60 + 30) {
    throw new Error(`This recording is about ${Math.round(durationSec / 60)} minutes. The free provider accepts WAV up to 15 MB, which is about ${MAX_WAV_MINUTES} minutes. Split it into shorter parts, or upload an MP3.`);
  }
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) channels.push(decoded.getChannelData(channel));
  const mono = mixToMono(channels);
  const inputRate = decoded.sampleRate;
  const targetRate = durationSec <= 420 ? 16000 : 8000;
  const resampled = resampleMono(mono, inputRate, targetRate);
  const wavBuffer = encodeWav(resampled, targetRate);
  if (wavBuffer.byteLength > MAX_WAV_BYTES) {
    throw new Error(`This recording is too long for the free provider's 15 MB audio limit (about ${MAX_WAV_MINUTES} minutes as WAV). Split it into shorter parts, or upload an MP3.`);
  }
  return {
    blob: new Blob([wavBuffer], { type: "audio/wav" }),
    filename: `${baseName(filename)}.wav`,
    converted: true,
    sampleRate: targetRate,
    durationSec,
  };
}
