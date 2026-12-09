import type { ButtonHTMLAttributes } from 'react';
import { haptic } from '../lib/haptics';
import { sfxTap } from '../lib/sfx';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'sunset' | 'grass';
};

const VARIANTS = { sunset: 'btn-sunset', grass: 'btn-grass' } as const;

export function TactileButton({ variant = 'sunset', onClick, ...rest }: Props) {
  return (
    <button
      {...rest}
      className={`${VARIANTS[variant]} w-full px-6 py-4 text-xl ${rest.className ?? ''}`}
      onClick={(event) => {
        haptic(30);
        sfxTap();
        onClick?.(event);
      }}
    />
  );
}
