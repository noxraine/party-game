// GRO-20: ТВ-сцена косметических социальных действий у бассейна.
// Вся хореография — чистая функция времени сцены (0..SOCIAL_SCENE_MS),
// поэтому dev-заморозка (?dev=social&scene=…&t=…) рендерит тот же кадр, что и живой показ.
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Player, SocialScene, SocialSceneKind } from '@party-game/shared';
import { SOCIAL_LEAD_MS, SOCIAL_SCENE_MS } from '@party-game/shared';
import { CharacterSprite, anchorOffset, type SpriteAnim } from './CharacterSprite';
import { fxSplashUrl, fxDropletsUrl } from './sprites';
import { sfxCheers, sfxPush, sfxSip, sfxSplash } from '../lib/sfx';

type Facing = 'right' | 'left';

interface Pose {
  x: number; // % ширины сцены
  feetY: number; // % высоты сцены, линия ног (якорь спрайта)
  anim: SpriteAnim;
  facing: Facing;
  rotate: number; // градусы, только в полёте
}

interface SplashFx {
  key: string;
  x: number; // % ширины
  t: number; // мс с начала всплеска
}

interface WhooshFx {
  key: string;
  x: number;
  dir: 1 | -1;
  t: number;
}

interface SceneFrame {
  poses: Map<string, Pose>;
  splashes: SplashFx[];
  whooshes: WhooshFx[];
  title: string;
  sub: string | null;
}

export interface PoolSceneProps {
  players: readonly Player[];
  scenes: readonly SocialScene[];
  // Серверные мс начала фазы: timerEndsAt - (SOCIAL_LEAD_MS + n·SOCIAL_SCENE_MS).
  phaseStartAt: number;
  offset: number;
  // Dev-превью: цикл сцен по кругу.
  loop?: boolean;
  // Dev-превью: заморозка сцены 0 на моменте t (мс от начала сцены).
  freezeMs?: number | null;
}

// Геометрия сцены (% высоты 1080p-кадра).
const DECK_TOP = 56;
const FEET_Y = 66;
const POOL = { left: 6, right: 94, top: 73, bottom: 94 };
// Px-геометрия бортика: общая для Backdrop и расчёта поверхности воды.
const POOL_BORDER = 5;
const POOL_TILE = 16; // при 1080p, масштабируется по высоте
const WATER_BORDER = 4;
const FALL_PEAK = 12;

const SOUND_EVENTS: Record<SocialSceneKind, ReadonlyArray<{ at: number; play: () => void }>> = {
  drink: [
    { at: 700, play: sfxCheers },
    { at: 1200, play: sfxSip },
  ],
  push: [
    { at: 600, play: sfxPush },
    { at: 1250, play: sfxSplash },
  ],
  mutual_push: [
    { at: 600, play: sfxPush },
    { at: 1350, play: sfxSplash },
    { at: 1470, play: sfxSplash },
  ],
};

function clamp01(u: number): number {
  return Math.min(1, Math.max(0, u));
}

function smooth(u: number): number {
  const c = clamp01(u);
  return c * c * (3 - 2 * c);
}

// reduced motion: без интерполяции — поза меняется скачком в конце отрезка.
function mv(a: number, b: number, u: number, reduced: boolean): number {
  if (reduced) return u >= 1 ? b : a;
  return a + (b - a) * smooth(u);
}

function arcFeet(from: number, to: number, u: number, reduced: boolean): number {
  if (reduced) return u >= 1 ? to : from;
  const c = clamp01(u);
  return from + (to - from) * c - FALL_PEAK * 4 * c * (1 - c);
}

function slotX(i: number, n: number): number {
  return n <= 1 ? 50 : 10 + (80 * i) / (n - 1);
}

function idlePose(x: number): Pose {
  return { x, feetY: FEET_Y, anim: 'idle', facing: x <= 50 ? 'right' : 'left', rotate: 0 };
}

function face(dir: number): Facing {
  return dir >= 0 ? 'right' : 'left';
}

function choreograph(
  scene: SocialScene,
  xA: number,
  xB: number,
  t: number,
  reduced: boolean,
  gap: number,
  waterFeetY: number,
  nameA: string,
  nameB: string,
): SceneFrame {
  const poses = new Map<string, Pose>();
  const splashes: SplashFx[] = [];
  const whooshes: WhooshFx[] = [];
  const dir = xB >= xA ? 1 : -1;
  const stopX = xB - dir * gap;
  let title = '';
  let sub: string | null = null;

  if (scene.kind === 'drink') {
    title = 'Угощение! 🍹';
    sub = `${nameA} → ${nameB}`;
    let ax: number;
    if (t < 700) ax = mv(xA, stopX, t / 700, reduced);
    else if (t < 2200) ax = stopX;
    else if (t < 2900) ax = mv(stopX, xA, (t - 2200) / 700, reduced);
    else ax = xA;
    const aAnim: SpriteAnim =
      t < 450 ? 'walk' : t < 1800 ? 'glassHold' : t < 2200 ? 'joy' : t < 2900 ? 'walk' : 'idle';
    poses.set(scene.actorId, {
      x: ax,
      feetY: FEET_Y,
      anim: aAnim,
      facing: face(t < 2200 ? dir : -dir),
      rotate: 0,
    });
    const bAnim: SpriteAnim =
      t < 700
        ? 'idle'
        : t < 1200
          ? 'receiveHappy'
          : t < 1800
            ? 'sip'
            : t < 2200
              ? 'receiveHappy'
              : 'idle';
    poses.set(scene.targetId, { x: xB, feetY: FEET_Y, anim: bAnim, facing: face(-dir), rotate: 0 });
    return { poses, splashes, whooshes, title, sub };
  }

  if (scene.kind === 'push') {
    title = 'В бассейн! 💦';
    sub = `${nameA} → ${nameB}`;
    let ax: number;
    if (t < 600) ax = mv(xA, stopX, t / 600, reduced);
    else if (t < 1600) ax = stopX;
    else if (t < 2400) ax = mv(stopX, xA, (t - 1600) / 800, reduced);
    else ax = xA;
    const aAnim: SpriteAnim =
      t < 600 ? 'walk' : t < 900 ? 'push' : t < 1500 ? 'joy' : t < 2400 ? 'walk' : 'idle';
    poses.set(scene.actorId, {
      x: ax,
      feetY: FEET_Y,
      anim: aAnim,
      facing: face(t < 1600 ? dir : -dir),
      rotate: 0,
    });

    let bPose: Pose;
    if (t < 600) {
      bPose = { x: xB, feetY: FEET_Y, anim: 'idle', facing: face(-dir), rotate: 0 };
    } else if (t < 820) {
      bPose = { x: xB, feetY: FEET_Y, anim: 'receiveSurprised', facing: face(-dir), rotate: 0 };
    } else if (t < 1250) {
      const u = (t - 820) / 430;
      bPose = {
        x: xB,
        feetY: arcFeet(FEET_Y, waterFeetY, u, reduced),
        anim: 'fall',
        facing: face(-dir),
        rotate: reduced ? 0 : -dir * 45 * Math.sin(Math.PI * clamp01(u)),
      };
    } else if (t < 2050) {
      bPose = { x: xB, feetY: waterFeetY, anim: 'waterChest', facing: face(-dir), rotate: 0 };
    } else if (t < 2550) {
      bPose = {
        x: xB,
        feetY: mv(waterFeetY, FEET_Y, (t - 2050) / 500, reduced),
        anim: 'climb',
        facing: face(-dir),
        rotate: 0,
      };
    } else {
      bPose = { x: xB, feetY: FEET_Y, anim: 'idle', facing: face(-dir), rotate: 0 };
    }
    poses.set(scene.targetId, bPose);

    if (t >= 600 && t < 900 && !reduced) {
      whooshes.push({ key: 'w-a', x: stopX, dir: dir as 1 | -1, t: t - 600 });
    }
    if (t >= 1250 && t < 1900) splashes.push({ key: 's-a', x: xB, t: t - 1250 });
    return { poses, splashes, whooshes, title, sub };
  }

  // mutual_push: оба идут навстречу, толкают друг друга и падают рядом.
  title = 'Взаимный толчок! 💦';
  sub = `${nameA} ↔ ${nameB}`;
  const mid = (xA + xB) / 2;
  const stopA = mid - dir * gap * 0.5;
  const stopB = mid + dir * gap * 0.5;
  const landA = mid - dir * gap * 1.2;
  const landB = mid + dir * gap * 1.2;

  const mutualPose = (
    slot: number,
    stop: number,
    land: number,
    pushDir: number,
  ): Pose => {
    if (t < 600) {
      return { x: mv(slot, stop, t / 600, reduced), feetY: FEET_Y, anim: 'walk', facing: face(pushDir), rotate: 0 };
    }
    if (t < 820) {
      return { x: stop, feetY: FEET_Y, anim: 'push', facing: face(pushDir), rotate: 0 };
    }
    if (t < 1350) {
      const u = (t - 820) / 530;
      return {
        x: mv(stop, land, u, reduced),
        feetY: arcFeet(FEET_Y, waterFeetY, u, reduced),
        anim: 'fall',
        facing: face(pushDir),
        rotate: reduced ? 0 : -pushDir * 45 * Math.sin(Math.PI * clamp01(u)),
      };
    }
    if (t < 2150) {
      return { x: land, feetY: waterFeetY, anim: 'waterChest', facing: face(pushDir), rotate: 0 };
    }
    if (t < 2600) {
      return {
        x: land,
        feetY: mv(waterFeetY, FEET_Y, (t - 2150) / 450, reduced),
        anim: 'climb',
        facing: face(pushDir),
        rotate: 0,
      };
    }
    if (t < 2950) {
      return { x: mv(land, slot, (t - 2600) / 350, reduced), feetY: FEET_Y, anim: 'walk', facing: face(slot >= land ? 1 : -1), rotate: 0 };
    }
    return idlePose(slot);
  };

  poses.set(scene.actorId, mutualPose(xA, stopA, landA, dir));
  poses.set(scene.targetId, mutualPose(xB, stopB, landB, -dir));
  if (t >= 600 && t < 900 && !reduced) {
    whooshes.push({ key: 'w-a', x: stopA, dir: dir as 1 | -1, t: t - 600 });
    whooshes.push({ key: 'w-b', x: stopB, dir: -dir as 1 | -1, t: t - 600 });
  }
  if (t >= 1350 && t < 2000) splashes.push({ key: 's-a', x: landA, t: t - 1350 });
  if (t >= 1470 && t < 2120) splashes.push({ key: 's-b', x: landB, t: t - 1470 });
  return { poses, splashes, whooshes, title, sub };
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

function useStageSize(): { w: number; h: number } {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return size;
}

// Закат → ночь: градиент растянут только на видимое небо (0..DECK_TOP),
// тёплая полоса у горизонта над забором, выше фиолет, вверху ночь со звёздами.
const SKY =
  'linear-gradient(to bottom, #0A0920 0%, #1E1650 30%, #5B2F8F 55%, #C2417D 78%, #FF7A59 100%)';

const STARS: ReadonlyArray<{ left: string; top: string; s: number }> = [
  { left: '6%', top: '6%', s: 6 },
  { left: '14%', top: '18%', s: 4 },
  { left: '24%', top: '9%', s: 5 },
  { left: '33%', top: '22%', s: 4 },
  { left: '44%', top: '7%', s: 6 },
  { left: '55%', top: '16%', s: 4 },
  { left: '63%', top: '5%', s: 5 },
  { left: '72%', top: '24%', s: 4 },
  { left: '88%', top: '30%', s: 5 },
  { left: '93%', top: '8%', s: 4 },
];

const CRATERS: ReadonlyArray<{ left: string; top: string; size: string }> = [
  { left: '18%', top: '22%', size: '18%' },
  { left: '52%', top: '14%', size: '12%' },
  { left: '70%', top: '34%', size: '15%' },
  { left: '30%', top: '48%', size: '13%' },
  { left: '58%', top: '56%', size: '17%' },
  { left: '14%', top: '64%', size: '11%' },
  { left: '42%', top: '74%', size: '12%' },
  { left: '74%', top: '66%', size: '10%' },
  { left: '62%', top: '30%', size: '9%' },
];

function Backdrop({ h }: { h: number }) {
  const px = (at1080: number) => Math.max(1, Math.round((at1080 * h) / 1080));
  const pickets = Array.from({ length: 26 }, (_, i) => i);
  const deckSeams = [60.5, 65, 69.5];
  const tileSeams = Array.from({ length: 15 }, (_, i) => POOL.left + 2 + i * 6);
  return (
    <div className="absolute inset-0" aria-hidden>
      <div className="absolute inset-x-0 top-0" style={{ height: `${DECK_TOP}%`, background: SKY }} />
      {STARS.map((s, i) => (
        <span
          key={i}
          className="absolute rounded-full"
          style={{ left: s.left, top: s.top, width: s.s, height: s.s, background: '#F4F4F0' }}
        />
      ))}
      {/* Луна A: плоский диск, 9 кратеров без обводки. */}
      <div
        className="absolute overflow-hidden rounded-full"
        style={{
          top: '5%',
          right: '6%',
          width: px(140),
          height: px(140),
          background: '#FFC900',
          border: '6px solid #000',
          boxShadow: '10px 10px 0 0 #000',
        }}
      >
        {CRATERS.map((c, i) => (
          <span
            key={i}
            className="absolute rounded-full"
            style={{ left: c.left, top: c.top, width: c.size, height: c.size, background: '#E6BE2A' }}
          />
        ))}
      </div>
      {/* Дальний забор и кусты — плоские силуэты на горизонте. */}
      <div className="absolute inset-x-0" style={{ top: `${DECK_TOP - 7}%`, height: '7%' }}>
        {pickets.map((i) => (
          <span
            key={i}
            className="absolute bottom-0"
            style={{
              left: `${(i * 100) / 26 + 0.4}%`,
              width: '2.6%',
              height: '100%',
              background: '#17163F',
              border: '3px solid #000',
              borderRadius: '6px 6px 0 0',
            }}
          />
        ))}
      </div>
      {[8, 30, 58, 82].map((x, i) => (
        <span
          key={i}
          className="absolute rounded-full"
          style={{
            left: `${x}%`,
            top: `${DECK_TOP - 5.5}%`,
            width: '12%',
            height: '6.5%',
            background: '#1E1C42',
            border: '4px solid #000',
          }}
        />
      ))}
      {/* Светлый деревянный деккинг: доски с чёрными швами. */}
      <div
        className="absolute inset-x-0 bottom-0"
        style={{ top: `${DECK_TOP}%`, background: '#E3C08A', borderTop: '6px solid #000' }}
      >
        {deckSeams.map((y) => (
          <span
            key={y}
            className="absolute inset-x-0"
            style={{ top: `${((y - DECK_TOP) / (100 - DECK_TOP)) * 100}%`, height: 3, background: '#000' }}
          />
        ))}
        {[12, 38, 64, 90].map((x, i) => (
          <span
            key={x}
            className="absolute"
            style={{
              left: `${x}%`,
              top: `${i % 2 === 0 ? 0 : 11}%`,
              width: 3,
              height: '10%',
              background: '#000',
            }}
          />
        ))}
      </div>
      {/* Бассейн: плиточный бортик + плоская бирюзовая вода с бликами. */}
      <div
        className="absolute"
        style={{
          left: `${POOL.left}%`,
          width: `${POOL.right - POOL.left}%`,
          top: `${POOL.top}%`,
          height: `${POOL.bottom - POOL.top}%`,
          background: '#F4F4F0',
          border: `${POOL_BORDER}px solid #000`,
          borderRadius: 12,
          boxShadow: '10px 10px 0 0 #000',
          padding: px(POOL_TILE),
          boxSizing: 'border-box',
        }}
      >
        {tileSeams.map((x) => (
          <span
            key={x}
            className="absolute"
            style={{
              left: `${((x - POOL.left) / (POOL.right - POOL.left)) * 100}%`,
              top: 0,
              width: 3,
              height: px(16),
              background: '#000',
            }}
          />
        ))}
        <div
          className="relative h-full w-full overflow-hidden"
          style={{ background: '#14B8B8', border: `${WATER_BORDER}px solid #000`, borderRadius: 8 }}
        />
      </div>
    </div>
  );
}

// Всплеск: в живом показе — flipbook anim="fxSplash", в заморозке — кадр по времени.
function Splash({
  xPct,
  waterY,
  size,
  t,
  freeze,
}: {
  xPct: number;
  waterY: number;
  size: number;
  t: number;
  freeze: boolean;
}) {
  const style: CSSProperties = {
    position: 'absolute',
    left: `calc(${xPct}% - ${size / 2}px)`,
    top: waterY - size * 0.82,
    width: size,
    height: size,
  };
  if (freeze) {
    const frame = Math.min(3, Math.floor(t / (1000 / 12)));
    return (
      <div
        aria-hidden
        style={{
          ...style,
          backgroundImage: `url(${fxSplashUrl})`,
          backgroundRepeat: 'no-repeat',
          backgroundSize: `${4 * size}px ${size}px`,
          backgroundPosition: `-${frame * size}px 0`,
        }}
      />
    );
  }
  return <CharacterSprite anim="fxSplash" size={size} style={style} />;
}

// Разлёт капель: детерминированные траектории от времени (работает и в заморозке).
function Droplets({ xPct, waterY, size, t }: { xPct: number; waterY: number; size: number; t: number }) {
  const ts = t / 1000;
  const scale = size / 200;
  const drops = Array.from({ length: 8 }, (_, k) => {
    const angle = ((-90 + (k - 3.5) * 24) * Math.PI) / 180;
    const speed = (240 + (k % 3) * 90) * scale;
    const dx = Math.cos(angle) * speed * ts;
    const dy = Math.sin(angle) * speed * ts + 0.5 * 900 * scale * ts * ts;
    const ds = Math.round((12 + (k % 4) * 6) * scale);
    return { k, dx, dy, ds };
  });
  return (
    <>
      {drops.map((d) => (
        <span
          key={d.k}
          aria-hidden
          className="absolute"
          style={{
            left: `calc(${xPct}% + ${Math.round(d.dx - d.ds / 2)}px)`,
            top: Math.round(waterY + d.dy - d.ds),
            width: d.ds,
            height: d.ds,
            backgroundImage: `url(${fxDropletsUrl})`,
            backgroundRepeat: 'no-repeat',
            backgroundSize: `${4 * d.ds}px ${2 * d.ds}px`,
            backgroundPosition: `-${(d.k % 4) * d.ds}px -${(d.k % 2) * d.ds}px`,
          }}
        />
      ))}
    </>
  );
}

function Whoosh({ xPct, feetYPx, size, dir, t }: { xPct: number; feetYPx: number; size: number; dir: 1 | -1; t: number }) {
  const slide = (t / 300) * size * 0.12;
  return (
    <>
      {[0, 1, 2].map((k) => (
        <span
          key={k}
          aria-hidden
          className="absolute"
          style={{
            left: `calc(${xPct}% - ${dir * (size * 0.42 + k * size * 0.16 + slide)}px - ${size * 0.1}px)`,
            top: feetYPx - size * (0.32 + k * 0.14),
            width: size * (0.2 - k * 0.04),
            height: Math.max(4, size * 0.035),
            background: '#F4F4F0',
            border: '3px solid #000',
            borderRadius: 6,
          }}
        />
      ))}
    </>
  );
}

export default function PoolScene({
  players,
  scenes,
  phaseStartAt,
  offset,
  loop = false,
  freezeMs = null,
}: PoolSceneProps) {
  const freeze = freezeMs !== null;
  const { w, h } = useStageSize();
  const reduced = useReducedMotion();
  const [now, setNow] = useState(() => Date.now() + offset);

  // Тик сцены ~30 fps; кадры спрайтов анимируются своим тикером независимо.
  useEffect(() => {
    if (freeze) return;
    let raf = 0;
    let lastRender = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const next = Date.now() + offset;
      if (next - lastRender < 33) return;
      lastRender = next;
      setNow(next);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [freeze, offset]);

  const total = SOCIAL_LEAD_MS + scenes.length * SOCIAL_SCENE_MS;
  let local = freeze ? SOCIAL_LEAD_MS + freezeMs : now - phaseStartAt;
  if (loop && total > 0) local = ((local % total) + total) % total;
  const sceneIdx = freeze ? 0 : Math.floor((local - SOCIAL_LEAD_MS) / SOCIAL_SCENE_MS);
  const scene = sceneIdx >= 0 && sceneIdx < scenes.length ? scenes[sceneIdx] : null;
  const t = freeze ? freezeMs : local - SOCIAL_LEAD_MS - sceneIdx * SOCIAL_SCENE_MS;

  const size = Math.max(64, Math.round((200 * h) / 1080));
  const spritePctX = (size / Math.max(1, w)) * 100;
  const gap = Math.max(4, spritePctX * 0.55);
  // Реальная поверхность воды из геометрии бортика Backdrop (border + плитка + обводка воды).
  const px = (at1080: number) => Math.max(1, Math.round((at1080 * h) / 1080));
  const waterInset = POOL_BORDER + px(POOL_TILE) + WATER_BORDER;
  const waterTop = (POOL.top / 100) * h + waterInset;
  const waterBottom = (POOL.bottom / 100) * h - waterInset;
  const surfaceY = waterTop - WATER_BORDER; // верх чёрной линии поверхности
  const surfacePct = (surfaceY / Math.max(1, h)) * 100;
  const waterY = waterTop; // всплеск и капли — на поверхности воды
  const waterFeetY = (((waterTop + waterBottom) / 2) / Math.max(1, h)) * 100; // якорь на середине воды
  const anchor = anchorOffset(size);

  const slots = new Map<string, number>();
  players.forEach((p, i) => slots.set(p.id, slotX(i, players.length)));

  let frame: SceneFrame | null = null;
  if (scene) {
    const xA = slots.get(scene.actorId);
    const xB = slots.get(scene.targetId);
    const nameA = players.find((p) => p.id === scene.actorId)?.name;
    const nameB = players.find((p) => p.id === scene.targetId)?.name;
    if (xA !== undefined && xB !== undefined && nameA !== undefined && nameB !== undefined) {
      frame = choreograph(scene, xA, xB, t, reduced, gap, waterFeetY, nameA, nameB);
    }
  }

  // Звуки: срабатывают один раз при пересечении отметки времени сцены.
  const soundRef = useRef<{ sceneId: string | null; lastT: number }>({ sceneId: null, lastT: 0 });
  useEffect(() => {
    if (freeze) return;
    if (!scene) {
      soundRef.current = { sceneId: null, lastT: 0 };
      return;
    }
    if (soundRef.current.sceneId !== scene.id) {
      soundRef.current = { sceneId: scene.id, lastT: t };
    }
    const prev = soundRef.current.lastT;
    for (const ev of SOUND_EVENTS[scene.kind]) {
      if (ev.at > prev && ev.at <= t) ev.play();
    }
    soundRef.current.lastT = t;
  }, [freeze, scene, t]);

  const title = frame
    ? frame.title
    : sceneIdx < 0
      ? 'Вечеринка у бассейна 🍹'
      : 'Все на местах 🌙';
  const sub = frame ? frame.sub : sceneIdx < 0 ? 'Сейчас покажем действия с телефонов…' : null;

  return (
    <div className="fixed inset-0 overflow-hidden font-body" style={{ background: '#0A0920' }}>
      <Backdrop h={h} />

      {/* Именные плашки фиксированных слотов. */}
      {players.map((p, i) => (
        <div
          key={`plate-${p.id}`}
          className="absolute -translate-x-1/2 truncate bg-white px-[0.4vw] text-center font-extrabold text-black"
          style={{
            left: `${slotX(i, players.length)}%`,
            top: `calc(${FEET_Y}% + ${Math.round(h * 0.006)}px)`,
            maxWidth: '9vw',
            border: '3px solid #000',
            borderRadius: 8,
            fontSize: Math.max(14, Math.round((36 * h) / 1080)),
            lineHeight: 1.25,
            zIndex: 5,
          }}
        >
          {p.name}
        </div>
      ))}

      {/* Персонажи: ноги по якорю, в воде — клиппинг по поверхности. */}
      {players.map((p, i) => {
        const pose = frame?.poses.get(p.id) ?? idlePose(slotX(i, players.length));
        const left = (pose.x / 100) * w - size / 2;
        const top = (pose.feetY / 100) * h - anchor.y;
        const submerged = pose.feetY > surfacePct + 0.2;
        const clipH = surfaceY - top;
        return (
          <div
            key={p.id}
            className="absolute"
            style={{
              left,
              top,
              width: size,
              height: submerged ? Math.max(0, clipH) : size,
              overflow: submerged ? 'hidden' : 'visible',
              transform: pose.rotate !== 0 ? `rotate(${pose.rotate}deg)` : undefined,
              transformOrigin: `${anchor.x}px ${anchor.y}px`,
              zIndex: 10,
            }}
          >
            <CharacterSprite
              color={p.color}
              anim={pose.anim}
              size={size}
              facing={pose.facing}
              playing={!freeze}
            />
          </div>
        );
      })}

      {/* Вода поверх персонажей: плоская полоса с чёрной линией поверхности и бликами,
          чтобы нижняя часть утопленного спрайта была скрыта водой. */}
      <div
        aria-hidden
        className="absolute overflow-hidden"
        style={{
          left: `calc(${POOL.left}% + ${waterInset}px)`,
          width: `calc(${POOL.right - POOL.left}% - ${2 * waterInset}px)`,
          top: surfaceY,
          height: waterBottom - surfaceY,
          background: '#14B8B8',
          borderTop: `${WATER_BORDER}px solid #000`,
          borderRadius: '0 0 4px 4px',
          boxSizing: 'border-box',
          zIndex: 15,
        }}
      >
        {[
          { left: '12%', top: '22%', width: '10%', delay: '0s' },
          { left: '46%', top: '52%', width: '13%', delay: '-1.4s' },
          { left: '74%', top: '28%', width: '9%', delay: '-2.6s' },
        ].map((wave, i) => (
          <span
            key={i}
            className="pool-wave absolute"
            style={{
              left: wave.left,
              top: wave.top,
              width: wave.width,
              height: px(14),
              background: '#F4F4F0',
              border: '3px solid #000',
              borderRadius: 8,
              animationDelay: wave.delay,
            }}
          />
        ))}
      </div>

      {/* FX поверх персонажей. */}
      <div className="absolute inset-0" style={{ zIndex: 20 }} aria-hidden>
        {frame?.whooshes.map((fx) => (
          <Whoosh key={fx.key} xPct={fx.x} feetYPx={(FEET_Y / 100) * h} size={size} dir={fx.dir} t={fx.t} />
        ))}
        {frame?.splashes.map((fx) => (
          <div key={fx.key}>
            <Splash xPct={fx.x} waterY={waterY} size={Math.round(size * 1.3)} t={fx.t} freeze={freeze} />
            {!reduced && fx.t < 650 && <Droplets xPct={fx.x} waterY={waterY} size={size} t={fx.t} />}
          </div>
        ))}
      </div>

      {/* Подпись сцены. */}
      <div
        className="absolute left-1/2 -translate-x-1/2 text-center"
        style={{ top: '3.5%', zIndex: 30, maxWidth: '80vw' }}
      >
        <div
          className="font-display font-black text-black"
          style={{
            background: '#FF90E8',
            border: '4px solid #000',
            borderRadius: 12,
            boxShadow: '8px 8px 0 0 #000',
            padding: `${Math.round(h * 0.012)}px ${Math.round(w * 0.02)}px`,
            fontSize: Math.max(28, Math.round((52 * h) / 1080)),
            lineHeight: 1.15,
          }}
        >
          {title}
          {sub && (
            <div
              className="font-body font-extrabold"
              style={{ fontSize: Math.max(18, Math.round((32 * h) / 1080)), marginTop: Math.round(h * 0.004) }}
            >
              {sub}
            </div>
          )}
        </div>
      </div>

      {scene && (
        <div
          className="absolute font-display font-black text-black"
          style={{
            left: '2%',
            top: '3.5%',
            zIndex: 30,
            background: '#FFC900',
            border: '3px solid #000',
            borderRadius: 10,
            boxShadow: '6px 6px 0 0 #000',
            padding: `${Math.round(h * 0.008)}px ${Math.round(w * 0.01)}px`,
            fontSize: Math.max(18, Math.round((30 * h) / 1080)),
          }}
        >
          Сцена {sceneIdx + 1}/{scenes.length}
        </div>
      )}
    </div>
  );
}
