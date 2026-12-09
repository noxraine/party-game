import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  SPRITE_MANIFEST,
  atlasUrl,
  fxSplashUrl,
  type CubeAnim,
  type PlayerColorName,
  type PushCodeFx,
} from './sprites';
import { subscribeSpriteTick } from './spriteTicker';

export type SpriteAnim = CubeAnim | 'fxSplash';

export interface CharacterSpriteProps {
  color?: PlayerColorName | string;
  anim: SpriteAnim;
  size?: number;
  facing?: 'right' | 'left';
  playing?: boolean;
  onEnd?: () => void;
  className?: string;
  style?: CSSProperties;
}

interface Sheet {
  url: string;
  cols: number;
  rows: number;
  indices: number[];
  fps: number;
  loop: boolean;
  hold: boolean;
  codeFx?: PushCodeFx;
}

function resolveColor(color: string): PlayerColorName {
  const lower = color.toLowerCase();
  const found = SPRITE_MANIFEST.colors.find(
    (c) => c.name === lower || c.hex.toLowerCase() === lower,
  );
  return found ? found.name : 'pink';
}

// Смещение точки якоря (ноги) внутри ячейки: чтобы поставить ноги в (X, Y),
// левый верхний угол спрайта = (X - anchorOffset(size).x, Y - anchorOffset(size).y).
export function anchorOffset(size: number = SPRITE_MANIFEST.cell.h): { x: number; y: number } {
  return { x: SPRITE_MANIFEST.anchor.x * size, y: SPRITE_MANIFEST.anchor.y * size };
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useLayoutEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

export function CharacterSprite({
  color,
  anim,
  size = 256,
  facing = 'right',
  playing = true,
  onEnd,
  className,
  style,
}: CharacterSpriteProps) {
  const divRef = useRef<HTMLDivElement>(null);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  const reducedMotion = useReducedMotion();

  const sheet = useMemo<Sheet>(() => {
    if (anim === 'fxSplash') {
      const def = SPRITE_MANIFEST.anims.fxSplash;
      const fx = SPRITE_MANIFEST.fx.splash;
      return {
        url: fxSplashUrl,
        cols: fx.cols,
        rows: fx.rows,
        indices: def.frames,
        fps: def.fps,
        loop: def.loop,
        hold: false,
      };
    }
    const def = SPRITE_MANIFEST.anims[anim];
    return {
      url: atlasUrl(resolveColor(color ?? 'pink')),
      cols: SPRITE_MANIFEST.cols,
      rows: SPRITE_MANIFEST.rows,
      indices: def.frames.map((name) => SPRITE_MANIFEST.frames[name]),
      fps: def.fps,
      loop: def.loop,
      hold: Boolean(def.hold),
      codeFx: def.codeFx,
    };
  }, [anim, color]);

  const resetKey = `${anim}|${color ?? ''}`;
  const runRef = useRef({ key: '', elapsed: 0, frame: -1, pos: '', ended: false, fxActive: false });

  useLayoutEffect(() => {
    const el = divRef.current;
    if (!el) return;
    const run = runRef.current;
    if (run.key !== resetKey) {
      run.key = resetKey;
      run.elapsed = 0;
      run.frame = -1;
      run.pos = '';
      run.ended = false;
      run.fxActive = false;
    }
    const { indices, fps, loop, hold, codeFx, cols } = sheet;
    const count = indices.length;

    const setFrame = (i: number) => {
      const cell = indices[i];
      const pos = `-${(cell % cols) * size}px -${Math.floor(cell / cols) * size}px`;
      if (run.frame === i && run.pos === pos) return;
      run.frame = i;
      run.pos = pos;
      el.style.backgroundPosition = pos;
    };
    const applyTransform = () => {
      const mirror = facing === 'left' ? 'scaleX(-1)' : '';
      const fx =
        run.fxActive && codeFx
          ? `translateX(${codeFx.shiftX * size}px) scaleY(${codeFx.squashY})`
          : '';
      el.style.transform = [mirror, fx].filter(Boolean).join(' ') || 'none';
    };
    const finish = () => {
      if (run.ended) return;
      run.ended = true;
      onEndRef.current?.();
    };

    applyTransform();

    if (reducedMotion) {
      run.fxActive = false;
      applyTransform();
      if (loop || hold) {
        setFrame(0);
      } else {
        setFrame(count - 1);
        finish();
      }
      return;
    }

    if (run.ended) {
      setFrame(count - 1);
      return;
    }
    if (!playing) {
      if (run.frame === -1) setFrame(0);
      return;
    }

    if (hold || fps <= 0 || count === 1) {
      setFrame(0);
      if (!codeFx) return;
      run.fxActive = true;
      applyTransform();
      let unsub = () => {};
      let start: number | null = null;
      unsub = subscribeSpriteTick((now) => {
        if (start === null) start = now - run.elapsed;
        run.elapsed = now - start;
        if (run.elapsed >= codeFx.durationMs) {
          run.fxActive = false;
          applyTransform();
          finish();
          unsub();
        }
      });
      return unsub;
    }

    if (run.frame === -1) setFrame(0);
    let unsub = () => {};
    let start: number | null = null;
    unsub = subscribeSpriteTick((now) => {
      if (start === null) start = now - run.elapsed;
      run.elapsed = now - start;
      const f = (run.elapsed * fps) / 1000;
      if (loop) {
        setFrame(Math.floor(f) % count);
      } else if (f >= count) {
        setFrame(count - 1);
        finish();
        unsub();
      } else {
        setFrame(Math.floor(f));
      }
    });
    return unsub;
  }, [sheet, resetKey, size, facing, playing, reducedMotion]);

  return (
    <div
      ref={divRef}
      aria-hidden="true"
      className={className}
      style={{
        ...style,
        width: size,
        height: size,
        backgroundImage: `url(${sheet.url})`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: `${sheet.cols * size}px ${sheet.rows * size}px`,
        transformOrigin: `${SPRITE_MANIFEST.anchor.x * 100}% ${SPRITE_MANIFEST.anchor.y * 100}%`,
      }}
    />
  );
}

export function FxSplash(props: Omit<CharacterSpriteProps, 'anim' | 'color'>) {
  return <CharacterSprite {...props} anim="fxSplash" />;
}
