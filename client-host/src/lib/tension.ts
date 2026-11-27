let ctx: AudioContext | null = null;
let muted = localStorage.getItem('dvorik:muted') === '1';
let activeStop: (() => void) | null = null;

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  localStorage.setItem('dvorik:muted', value ? '1' : '0');
  if (muted && activeStop) activeStop();
}

export function unlockAudio(): void {
  if (!ctx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx = new Ctor();
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

export function startTension(durationMs: number): () => void {
  if (!ctx || muted || ctx.state !== 'running' || durationMs <= 0) return () => {};
  const audio = ctx;
  const t0 = audio.currentTime + 0.05;
  const dur = durationMs / 1000;

  const master = audio.createGain();
  master.gain.value = 0.9;
  master.connect(audio.destination);

  const drone = audio.createOscillator();
  drone.type = 'sawtooth';
  drone.frequency.setValueAtTime(48, t0);
  drone.frequency.linearRampToValueAtTime(96, t0 + dur);
  const filter = audio.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 260;
  const droneGain = audio.createGain();
  droneGain.gain.setValueAtTime(0.0001, t0);
  droneGain.gain.linearRampToValueAtTime(0.05, t0 + dur);
  drone.connect(filter);
  filter.connect(droneGain);
  droneGain.connect(master);
  drone.start(t0);
  drone.stop(t0 + dur + 0.1);

  let t = 0;
  while (t < dur - 0.2) {
    const progress = t / dur;
    const at = t0 + t;
    const thump = audio.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(85 + 30 * progress, at);
    thump.frequency.exponentialRampToValueAtTime(40, at + 0.14);
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.22 + 0.25 * progress, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
    thump.connect(gain);
    gain.connect(master);
    thump.start(at);
    thump.stop(at + 0.2);
    t += 0.95 - 0.68 * progress;
  }

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (activeStop === stop) activeStop = null;
    master.gain.setTargetAtTime(0, audio.currentTime, 0.05);
    setTimeout(() => master.disconnect(), 400);
  };
  activeStop = stop;
  return stop;
}
