// A plucked-string note through Web Audio, for the warm-up dots. Does nothing
// where there is no audio (tests, old browsers).

let ctx: AudioContext | null = null;

export function pluck(midi: number) {
  try {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return;
    ctx ??= new C();
    if (ctx.state === 'suspended') void ctx.resume();
    const ac = ctx;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const sr = ac.sampleRate;
    const len = Math.floor(sr * 1.6);
    const period = Math.max(2, Math.round(sr / freq));
    const buf = ac.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    let prev = 0;
    for (let i = 0; i < period; i++) {
      const r = Math.random() * 2 - 1;
      d[i] = (r + prev) / 2;
      prev = r;
    }
    for (let i = period; i < len; i++) d[i] = 0.996 * 0.5 * (d[i - period] + d[i - period + 1]);
    const src = ac.createBufferSource();
    const g = ac.createGain();
    const t0 = ac.currentTime;
    src.buffer = buf;
    g.gain.setValueAtTime(0.32, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 1.5);
    src.connect(g);
    g.connect(ac.destination);
    src.start(t0);
    src.stop(t0 + 1.6);
  } catch {
    // No sound is fine.
  }
}
