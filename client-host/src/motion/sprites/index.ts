// Типизированный доступ к flipbook-атласам куба (задача sprites-export-v1).
// Атласы и manifest.json генерирует assets/art/motion/tools/export_sprites.py — не править вручную.
// Кадры смотрят вправо; разворот влево — scaleX(-1) вокруг anchor (см. docs/art/motion/sprites-v1.md).
import manifestJson from './manifest.json';
import pinkUrl from './cube-pink.webp';
import yellowUrl from './cube-yellow.webp';
import tealUrl from './cube-teal.webp';
import tomatoUrl from './cube-tomato.webp';
import limeUrl from './cube-lime.webp';
import periwinkleUrl from './cube-periwinkle.webp';
import orangeUrl from './cube-orange.webp';
import violetUrl from './cube-violet.webp';
import greenUrl from './cube-green.webp';
import snowUrl from './cube-snow.webp';
import fxSplashUrl from './fx-splash.webp';
import fxDropletsUrl from './fx-droplets.webp';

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

export type CubeAnim =
  | 'idle'
  | 'walk'
  | 'joy'
  | 'push'
  | 'fall'
  | 'waterChest'
  | 'climb'
  | 'glassHold'
  | 'sip'
  | 'receiveSurprised'
  | 'receiveHappy';

export interface PushCodeFx {
  shiftX: number;
  squashY: number;
  durationMs: number;
}

export interface CubeAnimDef {
  frames: string[];
  fps: number;
  loop: boolean;
  hold?: boolean;
  codeFx?: PushCodeFx;
}

export interface FxSplashAnimDef {
  file: string;
  frames: number[];
  fps: number;
  loop: boolean;
}

export interface SpriteColor {
  id: number;
  name: PlayerColorName;
  hex: string;
  file: string;
}

export interface SpriteManifest {
  version: number;
  source: string;
  cell: { w: number; h: number };
  cols: number;
  rows: number;
  anchor: { x: number; y: number };
  facing: { source: string; mirror: string };
  colors: SpriteColor[];
  frames: Record<string, number>;
  anims: Record<CubeAnim, CubeAnimDef> & { fxSplash: FxSplashAnimDef };
  fx: {
    splash: { file: string; cell: { w: number; h: number }; cols: number; rows: number };
    droplets: { file: string; w: number; h: number };
  };
  phone: { idle: { filePattern: string; frame: string; w: number; h: number } };
}

export const SPRITE_MANIFEST = manifestJson as SpriteManifest;

const ATLAS_URLS: Record<PlayerColorName, string> = {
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

export function atlasUrl(color: PlayerColorName): string {
  return ATLAS_URLS[color];
}

export { fxSplashUrl, fxDropletsUrl };
