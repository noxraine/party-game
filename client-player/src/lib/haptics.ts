export function haptic(pattern: number | number[] = 25): void {
  if ('vibrate' in navigator) navigator.vibrate(pattern);
}
