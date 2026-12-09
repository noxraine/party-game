import type { CSSProperties } from 'react';
import { idleUrl, type PlayerColorName } from './sprites';

export function CubeAvatar({
  color,
  size = 128,
  className,
  style,
}: {
  color: PlayerColorName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <img
      src={idleUrl(color)}
      width={size}
      height={size}
      alt=""
      draggable={false}
      className={className}
      style={style}
    />
  );
}
