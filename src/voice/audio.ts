import { Transform } from 'node:stream';

/** Discord voice audio: 48 kHz, signed 16-bit little endian. Received audio is stereo, Azure sends mono. */
export const RATE = 48000;

/** Length in seconds of 48 kHz stereo s16le PCM. */
export const seconds = (pcm48stereo: Buffer) => pcm48stereo.length / (RATE * 4);

/** 48 kHz stereo -> 16 kHz mono WAV in memory, the size Whisper works at (a third of the upload). */
export function toWav16kMono(pcm48stereo: Buffer): Buffer {
  const frames = Math.floor(pcm48stereo.length / 4 / 3);
  const out = Buffer.alloc(44 + frames * 2);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let k = 0; k < 3; k++) {
      const o = (i * 3 + k) * 4;
      sum += pcm48stereo.readInt16LE(o) + pcm48stereo.readInt16LE(o + 2);
    }
    out.writeInt16LE(Math.round(sum / 6), 44 + i * 2);
  }
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + frames * 2, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16); // fmt chunk size
  out.writeUInt16LE(1, 20); // PCM
  out.writeUInt16LE(1, 22); // mono
  out.writeUInt32LE(16000, 24);
  out.writeUInt32LE(32000, 28); // byte rate
  out.writeUInt16LE(2, 32); // block align
  out.writeUInt16LE(16, 34); // bits
  out.write('data', 36);
  out.writeUInt32LE(frames * 2, 40);
  return out;
}

/** 48 kHz mono -> stereo, which the Discord player expects for raw PCM. */
export function monoToStereo(pcm: Buffer): Buffer {
  const n = Math.floor(pcm.length / 2);
  const out = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    const s = pcm.readInt16LE(i * 2);
    out.writeInt16LE(s, i * 4);
    out.writeInt16LE(s, i * 4 + 2);
  }
  return out;
}

/** monoToStereo for a stream: audio can play while Azure is still sending it. Keeps an odd trailing byte for the next chunk. */
export function monoToStereoStream(): Transform {
  let carry: Buffer = Buffer.alloc(0);
  return new Transform({
    transform(chunk: Buffer, _enc, done) {
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      const even = buf.length - (buf.length % 2);
      carry = buf.subarray(even);
      done(null, monoToStereo(buf.subarray(0, even)));
    },
  });
}
