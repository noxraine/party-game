import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { Room } from '@party-game/shared';
import { haptic } from '../lib/haptics';
import { useRemainingMs } from '../lib/time';
import { TactileButton } from './TactileButton';

const CANVAS_SIZE = 400;
const EXPORT_SIZE = 200;
const BRUSH_SIZE = 6;

interface Point {
  x: number;
  y: number;
}

export function DrawingCanvas({
  canvasRef,
  locked,
}: {
  canvasRef: RefObject<HTMLCanvasElement>;
  locked: boolean;
}) {
  const drawing = useRef(false);
  const last = useRef<Point | null>(null);
  const lastMid = useRef<Point | null>(null);
  const lastTouch = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = BRUSH_SIZE;
  }, [canvasRef]);

  const pointFrom = (clientX: number, clientY: number): Point | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * CANVAS_SIZE,
      y: ((clientY - rect.top) / rect.height) * CANVAS_SIZE,
    };
  };

  const startStroke = (point: Point | null) => {
    if (locked || !point) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    drawing.current = true;
    last.current = point;
    lastMid.current = point;
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
  };

  const moveStroke = (point: Point | null) => {
    if (!drawing.current || locked || !point || !last.current || !lastMid.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const mid = {
      x: (last.current.x + point.x) / 2,
      y: (last.current.y + point.y) / 2,
    };
    ctx.beginPath();
    ctx.moveTo(lastMid.current.x, lastMid.current.y);
    ctx.quadraticCurveTo(last.current.x, last.current.y, mid.x, mid.y);
    ctx.stroke();
    last.current = point;
    lastMid.current = mid;
  };

  const endStroke = () => {
    drawing.current = false;
    last.current = null;
    lastMid.current = null;
  };

  // touch-action: none не даёт браузеру скроллить при рисовании; synthetic
  // mouse-события после touch игнорируем, чтобы не рисовать второй раз.
  const mouseAllowed = () => Date.now() - lastTouch.current > 700;

  return (
    <canvas
      ref={canvasRef}
      width={CANVAS_SIZE}
      height={CANVAS_SIZE}
      className={`aspect-square w-full touch-none rounded-2xl border-3 border-black bg-white shadow-chunky ${
        locked ? 'opacity-80' : ''
      }`}
      aria-label="Холст для рисования"
      onTouchStart={(e) => {
        lastTouch.current = Date.now();
        const t = e.touches[0];
        startStroke(pointFrom(t.clientX, t.clientY));
      }}
      onTouchMove={(e) => {
        lastTouch.current = Date.now();
        const t = e.touches[0];
        moveStroke(pointFrom(t.clientX, t.clientY));
      }}
      onTouchEnd={() => {
        lastTouch.current = Date.now();
        endStroke();
      }}
      onTouchCancel={endStroke}
      onMouseDown={(e) => {
        if (mouseAllowed()) startStroke(pointFrom(e.clientX, e.clientY));
      }}
      onMouseMove={(e) => {
        if (mouseAllowed()) moveStroke(pointFrom(e.clientX, e.clientY));
      }}
      onMouseUp={() => {
        if (mouseAllowed()) endStroke();
      }}
      onMouseLeave={endStroke}
    />
  );
}

export function clearCanvas(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
}

export function exportDrawing(canvas: HTMLCanvasElement): string {
  const off = document.createElement('canvas');
  off.width = EXPORT_SIZE;
  off.height = EXPORT_SIZE;
  const ctx = off.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, EXPORT_SIZE, EXPORT_SIZE);
  ctx.drawImage(canvas, 0, 0, EXPORT_SIZE, EXPORT_SIZE);
  return off.toDataURL('image/png', 0.7);
}

export function FakeArtistDrawScreen({
  room,
  offset,
  onSubmit,
}: {
  room: Room;
  offset: number;
  onSubmit: (image: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const submittedRef = useRef(false);
  const [locked, setLocked] = useState(false);
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  const word = room.game.fakeArtist?.word ?? null;

  const submit = () => {
    if (submittedRef.current || !canvasRef.current) return;
    submittedRef.current = true;
    setLocked(true);
    onSubmit(exportDrawing(canvasRef.current));
  };

  useEffect(() => {
    if (remaining <= 0 && !submittedRef.current) submit();
  }, [remaining]);

  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Фальшивый художник 🎨
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-4 text-center">
        <p
          className={`font-display text-4xl font-black ${
            seconds <= 10 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
        {word ? (
          <p className="mt-1 font-display text-2xl font-black">
            Рисуй: <span className="text-grass-light">{word}</span>
          </p>
        ) : (
          <p className="mt-1 font-display text-xl font-black text-sunset-light">
            Ты Фальшивый художник! Блефуй! 🎭
          </p>
        )}
      </div>
      <DrawingCanvas canvasRef={canvasRef} locked={locked} />
      <div className="flex w-full gap-3">
        <TactileButton
          variant="sunset"
          className="flex-1"
          disabled={locked}
          onClick={() => {
            if (canvasRef.current) {
              clearCanvas(canvasRef.current);
              haptic(15);
            }
          }}
        >
          Очистить 🧽
        </TactileButton>
        <TactileButton variant="grass" className="flex-1" disabled={locked} onClick={submit}>
          Готово ✅
        </TactileButton>
      </div>
      <p className="text-center text-sm font-semibold text-cream/50">
        Не нажмёшь «Готово» — рисунок отправится сам по таймеру ⏳
      </p>
    </>
  );
}

export function FakeArtistDrawWaiting({ room }: { room: Room }) {
  const fa = room.game.fakeArtist;
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          🖼️
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">
          Рисунок принят!
        </h1>
        <p className="mt-2 font-semibold text-cream/80">
          Он появится в галерее на телевизоре анонимно 🤫
        </p>
      </div>
      <p className="text-center text-lg font-semibold text-cream/80">
        Другие игроки ещё рисуют
        <span className="dot">.</span>
        <span className="dot">.</span>
        <span className="dot">.</span>
      </p>
      {fa && (
        <p className="font-display text-xl font-bold text-grass-light">
          🖌️ {fa.drawingsCount} из {fa.totalPlayers} нарисовали
        </p>
      )}
    </>
  );
}