// Телефонный набор: idle-1 куба в цвете игрока для выбора цвета (sprites-export-v1).
// Файлы генерирует assets/art/motion/tools/export_sprites.py — не править вручную.
import pinkUrl from './cube-pink-idle.webp';
import yellowUrl from './cube-yellow-idle.webp';
import tealUrl from './cube-teal-idle.webp';
import tomatoUrl from './cube-tomato-idle.webp';
import limeUrl from './cube-lime-idle.webp';
import periwinkleUrl from './cube-periwinkle-idle.webp';
import orangeUrl from './cube-orange-idle.webp';
import violetUrl from './cube-violet-idle.webp';
import greenUrl from './cube-green-idle.webp';
import snowUrl from './cube-snow-idle.webp';

export type PlayerColorName =
  | 'pink'
  | 'yellow'
  | 'teal'
  | 'tomato'
  | 'lime'
  | 'periwinkle'
  | 'orange'
  | 'violet'
  | 'green'
  | 'snow';

const IDLE_URLS: Record<PlayerColorName, string> = {
  pink: pinkUrl,
  yellow: yellowUrl,
  teal: tealUrl,
  tomato: tomatoUrl,
  lime: limeUrl,
  periwinkle: periwinkleUrl,
  orange: orangeUrl,
  violet: violetUrl,
  green: greenUrl,
  snow: snowUrl,
};

export function idleUrl(color: PlayerColorName): string {
  return IDLE_URLS[color];
}
