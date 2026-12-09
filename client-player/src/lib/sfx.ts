// ZzFX-подобный мини-синтезатор для пульта (GRO-20): только короткие UI-звуки,
// без аудиофайлов и зависимостей. AudioContext создаётся/резюмится в первом
// касании (pointerdown) — до этого тишина.
export const SFX_ENABLED = true;

const MASTER_GAIN = 0.2;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

export function installSfxUnlock(): () => void {
  const unlock = () => {
    if (!SFX_ENABLED) return;
    if (!ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      ctx = new Ctor();
    }
    if (ctx.state === 'suspended') void ctx.resume();
  };
  window.addEventListener('pointerdown', unlock);
  return () => window.removeEventListener('pointerdown', unlock);
}

interface Tone {
  type?: OscillatorType;
  freq: number;
  slideTo?: number;
  attack?: number;
  sustain?: number;
  release?: number;
  gain?: number;
  delay?: number;
  lowpass?: number;
}

function play(tones: Tone[]): void {
  if (!SFX_ENABLED || !ctx || ctx.state !== 'running') return;
  if (!master) {
    master = ctx.createGain();
    master.gain.value = MASTER_GAIN;
    master.connect(ctx.destination);
  }
  for (const t of tones) {
    const t0 = ctx.currentTime + (t.delay ?? 0);
    const attack = t.attack ?? 0.005;
    const sustain = t.sustain ?? 0.01;
    const release = t.release ?? 0.1;
    const dur = attack + sustain + release;
    const peak = t.gain ?? 0.4;

    const osc = ctx.createOscillator();
    osc.type = t.type ?? 'sine';
    osc.frequency.setValueAtTime(t.freq, t0);
    if (t.slideTo !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, t.slideTo), t0 + dur);
    }
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    env.gain.setValueAtTime(peak, t0 + attack + sustain);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    if (t.lowpass !== undefined) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = t.lowpass;
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }
    env.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }
}

// Мягкий тик нажатия кнопки/отправки.
export function sfxTap(): void {
  play([{ type: 'triangle', freq: 900, slideTo: 700, attack: 0.003, sustain: 0.005, release: 0.05, gain: 0.35, lowpass: 2400 }]);
}

// Успешная отправка/подтверждение: два тёплых восходящих тона.
export function sfxConfirm(): void {
  play([
    { freq: 660, attack: 0.005, sustain: 0.015, release: 0.1, gain: 0.4 },
    { freq: 880, delay: 0.07, attack: 0.005, sustain: 0.015, release: 0.12, gain: 0.4 },
  ]);
}

// Мягкий «бу» на ошибку ack.
export function sfxError(): void {
  play([{ freq: 220, slideTo: 140, attack: 0.01, sustain: 0.03, release: 0.18, gain: 0.45, lowpass: 900 }]);
}
