// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Zero-dependency generator for tests/fixtures/assets/blip.wav.
//
// Emits a minimal VALID uncompressed PCM WAV (RIFF/WAVE) — a short mono tone,
// a few hundred bytes — so the audio-entity e2e/tests have a real, decodable
// audio file checked in (mirrors make-test-glb.mjs). Run:
//   node tooling/make-test-audio.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLE_RATE = 8000; // Hz
const SECONDS = 0.15;
const FREQ = 440; // A4
const numSamples = Math.floor(SAMPLE_RATE * SECONDS);

// 8-bit unsigned PCM, mono.
const dataBytes = numSamples;
const header = 44;
const buf = Buffer.alloc(header + dataBytes);

// RIFF chunk descriptor.
buf.write('RIFF', 0, 'ascii');
buf.writeUInt32LE(36 + dataBytes, 4); // ChunkSize
buf.write('WAVE', 8, 'ascii');
// fmt subchunk.
buf.write('fmt ', 12, 'ascii');
buf.writeUInt32LE(16, 16); // Subchunk1Size (PCM)
buf.writeUInt16LE(1, 20); // AudioFormat = PCM
buf.writeUInt16LE(1, 22); // NumChannels = mono
buf.writeUInt32LE(SAMPLE_RATE, 24); // SampleRate
buf.writeUInt32LE(SAMPLE_RATE, 28); // ByteRate = SampleRate * channels * bytesPerSample
buf.writeUInt16LE(1, 32); // BlockAlign = channels * bytesPerSample
buf.writeUInt16LE(8, 34); // BitsPerSample
// data subchunk.
buf.write('data', 36, 'ascii');
buf.writeUInt32LE(dataBytes, 40);

for (let i = 0; i < numSamples; i++) {
  const t = i / SAMPLE_RATE;
  // 8-bit unsigned: centre 128, amplitude 100.
  const sample = Math.round(128 + 100 * Math.sin(2 * Math.PI * FREQ * t));
  buf.writeUInt8(Math.max(0, Math.min(255, sample)), header + i);
}

const here = dirname(fileURLToPath(import.meta.url));
const outPath = join(here, '..', 'tests', 'fixtures', 'assets', 'blip.wav');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, buf);
console.log(`Wrote ${outPath} (${buf.length} bytes)`);
