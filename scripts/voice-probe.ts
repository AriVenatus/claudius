// Offline check of the voice stack (no Discord, no network, no audio output):
// davey loads, Opus encode/decode round-trips in memory, and raw PCM becomes Opus packets for an AudioPlayer.
import { Readable } from 'node:stream';
import { createAudioResource, StreamType, generateDependencyReport } from '@discordjs/voice';
import prism from 'prism-media';

const RATE = 48000, FRAME = 960; // 20 ms
const pcm = Buffer.alloc(RATE * 2 * 2); // 1 s stereo s16le, 440 Hz tone
for (let i = 0; i < RATE; i++) {
  const s = Math.round(Math.sin((2 * Math.PI * 440 * i) / RATE) * 8000);
  pcm.writeInt16LE(s, i * 4);
  pcm.writeInt16LE(s, i * 4 + 2);
}
const enc = new prism.opus.Encoder({ rate: RATE, channels: 2, frameSize: FRAME });
const dec = new prism.opus.Decoder({ rate: RATE, channels: 2, frameSize: FRAME });
const packets: Buffer[] = [];
enc.on('data', (p: Buffer) => packets.push(p));
enc.end(pcm);
await new Promise((r) => enc.on('end', r));
let decoded = 0;
dec.on('data', (b: Buffer) => (decoded += b.length));
for (const p of packets) dec.write(p);
dec.end();
await new Promise((r) => dec.on('end', r));

const res = createAudioResource(Readable.from([pcm]), { inputType: StreamType.Raw });
await new Promise((r) => setTimeout(r, 300));
let out = 0;
for (let p; (p = res.read()); ) out++;
console.log(JSON.stringify({ opusPackets: packets.length, decodedBytes: decoded, pcmBytes: pcm.length, playerPackets: out, ffmpeg: /FFmpeg\n- not found/.test(generateDependencyReport()) ? 'none' : 'found' }));
if (packets.length < 45 || decoded < pcm.length * 0.9 || out < 10) process.exit(1);
