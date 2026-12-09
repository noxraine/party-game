// ZzFX-подобный мини-синтезатор (GRO-20): без аудиофайлов и зависимостей.
// Общий AudioContext берём из sounds.ts (не создаём второй), уважаем mute
// из tension.ts. Мастер-гейн ≤ 0.25, мягкий летний характер — не аркадный.
import { getAudioContext } from './sounds';
import { isMuted } from './tension';

export const SFX_ENABLED = true;

const MASTER_GAIN = 0.22;

interface Tone {
  // Тип осциллятора; 'noise' — фильтрованный белый шум.
  type?: OscillatorType | 'noise';
  freq?: number;
  // Конечная частота для slide (экспоненциально к концу звучания).
  slideTo?: number;
  attack?: number;
  sustain?: number;
  release?: number;
  gain?: number;
  delay?: number;
  lowpass?: number;
  // Конечная частота lowpass (падающий/растущий фильтр).
  lowpassTo?: number;
}

let noiseBuffer: AudioBuffer | null = null;

function getNoise(ctx: AudioContext): AudioBuffer {
  if (!noiseBuffer || noiseBuffer.sampleRate !== ctx.sampleRate) {
    const len = Math.floor(ctx.sampleRate * 0.6);
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

function voice(ctx: AudioContext, master: GainNode, t: Tone): void {
  const t0 = ctx.currentTime + (t.delay ?? 0);
  const attack = t.attack ?? 0.008;
  const sustain = t.sustain ?? 0.02;
  const release = t.release ?? 0.18;
  const dur = attack + sustain + release;
  const peak = t.gain ?? 0.5;

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  env.gain.setValueAtTime(peak, t0 + attack + sustain);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  let node: AudioNode;
  const stopAt = t0 + dur + 0.02;
  if (t.type === 'noise') {
    const src = ctx.createBufferSource();
    src.buffer = getNoise(ctx);
    src.loop = true;
    src.start(t0);
    src.stop(stopAt);
    node = src;
  } else {
    const osc = ctx.createOscillator();
    osc.type = (t.type as OscillatorType) ?? 'sine';
    const f0 = t.freq ?? 440;
    osc.frequency.setValueAtTime(f0, t0);
    if (t.slideTo !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, t.slideTo), t0 + dur);
    }
    osc.start(t0);
    osc.stop(stopAt);
    node = osc;
  }

  if (t.lowpass !== undefined) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(t.lowpass, t0);
    if (t.lowpassTo !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(1, t.lowpassTo), t0 + dur);
    }
    node.connect(filter);
    filter.connect(env);
  } else {
    node.connect(env);
  }
  env.connect(master);
}

let master: GainNode | null = null;

function play(tones: Tone[]): void {
  if (!SFX_ENABLED || isMuted()) return;
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;
  if (!master) {
    master = ctx.createGain();
    master.gain.value = MASTER_GAIN;
    master.connect(ctx.destination);
  }
  for (const t of tones) voice(ctx, master, t);
}

// Мягкий клик/тик навигации и нажатий.
export function sfxButton(): void {
  play([{ type: 'triangle', freq: 520, slideTo: 380, attack: 0.004, sustain: 0.005, release: 0.05, gain: 0.35, lowpass: 2200 }]);
}

// Пузырьковый «поп» при входе игрока.
export function sfxJoinPop(): void {
  play([{ type: 'sine', freq: 380, slideTo: 760, attack: 0.006, sustain: 0.02, release: 0.12, gain: 0.5, lowpass: 2600 }]);
}

// Тик отсчёта 3-2-1.
export function sfxCountdownTick(): void {
  play([{ type: 'triangle', freq: 660, attack: 0.004, sustain: 0.02, release: 0.09, gain: 0.4, lowpass: 2400 }]);
}

// Старт игры.
export function sfxCountdownGo(): void {
  play([
    { type: 'sine', freq: 523.25, attack: 0.006, sustain: 0.04, release: 0.18, gain: 0.5 },
    { type: 'sine', freq: 783.99, delay: 0.08, attack: 0.006, sustain: 0.05, release: 0.24, gain: 0.5 },
  ]);
}

// Глухой «бум» с шумом, без перегруза.
export function sfxPotExplode(): void {
  play([
    { type: 'sine', freq: 120, slideTo: 42, attack: 0.006, sustain: 0.05, release: 0.4, gain: 0.7, lowpass: 400 },
    { type: 'noise', attack: 0.005, sustain: 0.04, release: 0.35, gain: 0.4, lowpass: 900, lowpassTo: 200 },
  ]);
}

// Всплеск: фильтрованный шум с падающим фильтром + пара капель.
export function sfxSplash(): void {
  play([
    { type: 'noise', attack: 0.006, sustain: 0.03, release: 0.32, gain: 0.45, lowpass: 3200, lowpassTo: 500 },
    { type: 'sine', freq: 900, slideTo: 1500, delay: 0.12, attack: 0.004, sustain: 0.01, release: 0.09, gain: 0.3 },
    { type: 'sine', freq: 1100, slideTo: 1800, delay: 0.22, attack: 0.004, sustain: 0.01, release: 0.08, gain: 0.25 },
  ]);
}

// Короткий «глоток»/буль.
export function sfxSip(): void {
  play([{ type: 'sine', freq: 300, slideTo: 620, attack: 0.006, sustain: 0.02, release: 0.1, gain: 0.45, lowpass: 1800 }]);
}

// Тёплый аккорд-арпеджио (3 ноты) на итоги раунда.
export function sfxRoundEnd(): void {
  play([
    { type: 'sine', freq: 523.25, attack: 0.01, sustain: 0.05, release: 0.3, gain: 0.4 },
    { type: 'sine', freq: 659.25, delay: 0.1, attack: 0.01, sustain: 0.05, release: 0.3, gain: 0.4 },
    { type: 'sine', freq: 783.99, delay: 0.2, attack: 0.01, sustain: 0.06, release: 0.4, gain: 0.42 },
  ]);
}

// Короткий «вжух».
export function sfxPush(): void {
  play([{ type: 'noise', attack: 0.006, sustain: 0.02, release: 0.2, gain: 0.35, lowpass: 600, lowpassTo: 2600 }]);
}

// Дзынь бокалов.
export function sfxCheers(): void {
  play([
    { type: 'triangle', freq: 1318.5, attack: 0.003, sustain: 0.02, release: 0.28, gain: 0.32, lowpass: 5000 },
    { type: 'triangle', freq: 1760, delay: 0.05, attack: 0.003, sustain: 0.02, release: 0.3, gain: 0.28, lowpass: 5000 },
  ]);
}
