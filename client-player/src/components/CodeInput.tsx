import { useRef } from 'react';
import { ROOM_CODE_LENGTH } from '@party-game/shared';
import { haptic } from '../lib/haptics';

export function CodeInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const chars = value.padEnd(ROOM_CODE_LENGTH, ' ').split('');

  const setDigit = (index: number, digit: string) => {
    const next = [...chars];
    next[index] = digit || ' ';
    onChange(next.join(''));
  };

  const focus = (index: number) => refs.current[index]?.focus();

  return (
    <div className="flex justify-center gap-3" onPaste={(e) => {
      const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, ROOM_CODE_LENGTH);
      if (!pasted) return;
      e.preventDefault();
      onChange(pasted.padEnd(ROOM_CODE_LENGTH, ' '));
      focus(Math.min(pasted.length, ROOM_CODE_LENGTH - 1));
      haptic(15);
    }}>
      {chars.map((char, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          className="h-16 w-14 rounded-xl border-3 border-black bg-wood-dark text-center font-display text-3xl font-black text-sunset outline-none focus:border-sunset"
          value={char === ' ' ? '' : char}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Цифра кода ${i + 1}`}
          onChange={(e) => {
            const digit = e.target.value.replace(/\D/g, '').slice(-1);
            setDigit(i, digit);
            if (digit) {
              haptic(8);
              if (i < ROOM_CODE_LENGTH - 1) focus(i + 1);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && char === ' ' && i > 0) {
              e.preventDefault();
              setDigit(i - 1, '');
              focus(i - 1);
            }
            if (e.key === 'ArrowLeft' && i > 0) focus(i - 1);
            if (e.key === 'ArrowRight' && i < ROOM_CODE_LENGTH - 1) focus(i + 1);
          }}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  );
}
