import type { Source } from './types';

// Stand-in stems for the mock pipeline: a few seconds of generated audio per
// source, so Listen plays something real and the waveforms come from actual
// samples. A plucked riff for guitar, a low line for bass, pads, a drum
// pattern, and a hummed line for vocals. Deterministic from a seed.

export const SAMPLE_RATE = 22_050;
export const PREVIEW_SEC = 12;
/** Bars in a waveform, as on the processing and picker boards. */
export const WAVE_BARS = 90;

const BPM = 96;
const BEAT = 60 / BPM;
/** Gap between the guitar's plucks. Semiquavers at this tempo. */
export const NOTE_SPACING_SEC = BEAT * 0.5;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** Karplus-Strong pluck, added into `out` at `at` seconds. */
function pluck(out: Float32Array, at: number, midi: number, gain: number, rand: () => number, decay = 0.996) {
  const start = Math.floor(at * SAMPLE_RATE);
  const period = Math.max(2, Math.round(SAMPLE_RATE / hz(midi)));
  const len = Math.min(out.length - start, Math.floor(SAMPLE_RATE * 1.2));
  if (len <= 0) return;
  const buf = new Float32Array(len);
  for (let i = 0; i < period && i < len; i++) buf[i] = rand() * 2 - 1;
  for (let i = period; i < len; i++) buf[i] = decay * 0.5 * (buf[i - period] + buf[i - period + 1]);
  for (let i = 0; i < len; i++) out[start + i] += buf[i] * gain;
}

/** A sine-ish tone with an attack and exponential decay. */
function tone(out: Float32Array, at: number, dur: number, midi: number, gain: number, opts: { harmonics?: number[]; decay?: number; attack?: number; vibrato?: number } = {}) {
  const { harmonics = [1], decay = 3, attack = 0.01, vibrato = 0 } = opts;
  const start = Math.floor(at * SAMPLE_RATE);
  const len = Math.min(out.length - start, Math.floor(dur * SAMPLE_RATE));
  const f = hz(midi);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const env = Math.min(1, t / attack) * Math.exp(-decay * t);
    phase += (2 * Math.PI * f * (1 + vibrato * Math.sin(2 * Math.PI * 5.5 * t))) / SAMPLE_RATE;
    let v = 0;
    harmonics.forEach((h, k) => (v += h * Math.sin(phase * (k + 1))));
    out[start + i] += v * env * gain;
  }
}

function noiseHit(out: Float32Array, at: number, dur: number, gain: number, rand: () => number, decay: number) {
  const start = Math.floor(at * SAMPLE_RATE);
  const len = Math.min(out.length - start, Math.floor(dur * SAMPLE_RATE));
  for (let i = 0; i < len; i++) out[start + i] += (rand() * 2 - 1) * Math.exp((-decay * i) / SAMPLE_RATE) * gain;
}

function kick(out: Float32Array, at: number, gain: number) {
  const start = Math.floor(at * SAMPLE_RATE);
  const len = Math.min(out.length - start, Math.floor(0.25 * SAMPLE_RATE));
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    phase += (2 * Math.PI * (50 + 90 * Math.exp(-30 * t))) / SAMPLE_RATE;
    out[start + i] += Math.sin(phase) * Math.exp(-12 * t) * gain;
  }
}

// A minor pentatonic riff, in MIDI notes; null is a rest. Exported because the
// mock's tab places these same notes at these same moments (./mockTab.ts), and
// a fretboard that disagrees with the speakers is worse than no fretboard.
export const GUITAR_RIFF = [69, 72, 74, 76, 74, 72, 69, null, 67, 69, 72, 69, 74, 76, 79, 76];
const RIFF = GUITAR_RIFF;
const BASS = [45, 45, 48, 50, 45, 43, 45, 40];
const CHORDS = [
  [57, 60, 64],
  [55, 59, 62],
  [53, 57, 60],
  [52, 55, 59],
];
const MELODY = [76, 74, 72, 74, 76, 76, 76, null, 74, 74, 74, null, 76, 79, 79, null];

/** One stem's samples. `gain` scales it; a near-silent stem has a tiny one. */
export function synthStem(source: Source, seed: number, gain = 1): Float32Array {
  const out = new Float32Array(SAMPLE_RATE * PREVIEW_SEC);
  const rand = rng(seed * 7919 + source.length * 104729);
  const bars = PREVIEW_SEC / (BEAT * 4);
  switch (source) {
    case 'guitar':
      for (let i = 0; i * BEAT * 0.5 < PREVIEW_SEC; i++) {
        const n = RIFF[(i + seed) % RIFF.length];
        // Rests and a few dropped notes, so the waveform has some shape.
        if (n !== null && rand() > 0.12) pluck(out, i * BEAT * 0.5, n, 0.9, rand);
      }
      break;
    case 'bass':
      for (let i = 0; i * BEAT < PREVIEW_SEC; i++) {
        tone(out, i * BEAT, BEAT * 0.95, BASS[(i + seed) % BASS.length] - 12, 0.2, { harmonics: [1, 0.5, 0.25], decay: 2.5 });
      }
      break;
    case 'other':
      for (let b = 0; b < bars; b++) {
        for (const n of CHORDS[b % CHORDS.length]) tone(out, b * BEAT * 4, BEAT * 4, n, 0.07, { attack: 0.4, decay: 0.3, harmonics: [1, 0.3] });
      }
      break;
    case 'piano':
      for (let b = 0; b < bars * 2; b++) {
        for (const n of CHORDS[Math.floor(b / 2) % CHORDS.length]) tone(out, b * BEAT * 2, BEAT * 2, n + 12, 0.12, { decay: 2, harmonics: [1, 0.4, 0.2] });
      }
      break;
    case 'drums':
      for (let i = 0; i * BEAT * 0.5 < PREVIEW_SEC; i++) {
        const at = i * BEAT * 0.5;
        if (i % 4 === 0) kick(out, at, 0.8);
        if (i % 4 === 2) noiseHit(out, at, 0.18, 0.45, rand, 25);
        noiseHit(out, at, 0.05, 0.12, rand, 90);
      }
      break;
    case 'vocals':
      for (let i = 0; i * BEAT < PREVIEW_SEC; i++) {
        const n = MELODY[(i + seed) % MELODY.length];
        if (n !== null) tone(out, i * BEAT, BEAT * 0.9, n - 12, 0.3, { attack: 0.06, decay: 0.8, harmonics: [1, 0.35, 0.15], vibrato: 0.006 });
      }
      break;
  }
  if (gain !== 1) for (let i = 0; i < out.length; i++) out[i] *= gain;
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i]));
  return out;
}

/** RMS of each of `bars` equal slices. */
export function envelope(samples: Float32Array, bars = WAVE_BARS): number[] {
  const size = Math.floor(samples.length / bars);
  return Array.from({ length: bars }, (_, b) => {
    let sum = 0;
    for (let i = b * size; i < (b + 1) * size; i++) sum += samples[i] * samples[i];
    return Math.sqrt(sum / size);
  });
}

export function rmsDb(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / samples.length);
  return rms > 0 ? 20 * Math.log10(rms) : -120;
}

/** Scales envelopes so the loudest bar of any of them is 1, keeping quiet parts quiet. */
export function normalise(envelopes: number[][]): number[][] {
  const max = Math.max(1e-9, ...envelopes.flat());
  return envelopes.map((e) => e.map((v) => Math.round((v / max) * 1000) / 1000));
}

/** 16-bit mono PCM WAV. */
export function encodeWav(samples: Float32Array, sampleRate = SAMPLE_RATE): ArrayBuffer {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.round(samples[i] * 32767), true);
  return buf;
}
