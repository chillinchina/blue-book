/** Wrap raw 16-bit mono PCM in a WAV header so browsers can play it. */
export function pcmToWav(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Break text into chunks no longer than max characters, preferring sentence and word breaks. */
export function splitText(text: string, max: number): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf(". ", max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(" ", max);
    let end = cut > 0 ? cut + 1 : max;
    if (end > max) end = max;
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

function readWav(buffer: Buffer): { format: Buffer; data: Buffer } | null {
  if (buffer.length < 44 || buffer.subarray(0, 4).toString("ascii") !== "RIFF" || buffer.subarray(8, 12).toString("ascii") !== "WAVE") return null;
  let offset = 12;
  let format: Buffer | null = null;
  let data: Buffer | null = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.subarray(offset, offset + 4).toString("ascii");
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = Math.min(buffer.length, start + size);
    if (id === "fmt ") format = buffer.subarray(start, Math.min(end, start + 16));
    if (id === "data") data = buffer.subarray(start, end);
    offset = start + size + (size % 2); // chunks are word-aligned
  }
  if (!format || format.length < 16 || !data) return null;
  return { format, data };
}

/** Join WAV files that share the same format into one WAV file. Throws if a chunk is not WAV or the formats differ. */
export function concatWav(files: Buffer[]): Buffer {
  if (files.length === 0) return Buffer.alloc(0);
  if (files.length === 1) return files[0];
  const parsed = files.map(readWav);
  if (parsed.some((entry) => entry === null)) throw new Error("every chunk must be a valid WAV file");
  const wavs = parsed as { format: Buffer; data: Buffer }[];
  const format = wavs[0].format;
  if (!wavs.every((wav) => wav.format.equals(format))) throw new Error("chunks use different WAV formats");
  const audio = Buffer.concat(wavs.map((wav) => wav.data));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + audio.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  format.copy(header, 20, 0, 16);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(audio.length, 40);
  return Buffer.concat([header, audio]);
}
