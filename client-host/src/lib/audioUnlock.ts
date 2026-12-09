import { unlockAudio } from './tension';
import { ensureAudio } from './sounds';

// Вызывается из пользовательского жеста «Играть» — AudioContext обязан
// создаваться/резюмиться внутри жеста (autoplay policy ТВ-браузеров).
// GRO-20: музыка
export function onPlayPressed(): void {
  unlockAudio();
  ensureAudio();
}

// Разблокировка звука по первому жесту: pointerdown и keydown (пульт ТВ).
export function installAudioUnlock(): () => void {
  const unlock = () => {
    unlockAudio();
    ensureAudio();
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
}
