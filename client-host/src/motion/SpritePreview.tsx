import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { CharacterSprite, FxSplash, type SpriteAnim } from './CharacterSprite';
import { SPRITE_MANIFEST } from './sprites';

const ANIMS: SpriteAnim[] = [
  'idle',
  'walk',
  'joy',
  'push',
  'fall',
  'waterChest',
  'climb',
  'glassHold',
  'sip',
  'receiveSurprised',
  'receiveHappy',
  'fxSplash',
];

const BTN_STYLE: CSSProperties = {
  border: '3px solid #000',
  borderRadius: 10,
  boxShadow: '4px 4px 0 0 #000',
  background: '#FFC900',
  color: '#000',
  padding: '10px 22px',
  fontSize: 22,
  fontWeight: 800,
  cursor: 'pointer',
};

export default function SpritePreview() {
  const [animIdx, setAnimIdx] = useState(0);
  const [facing, setFacing] = useState<'right' | 'left'>('right');
  const [take, setTake] = useState(0);
  const anim = ANIMS[animIdx];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setAnimIdx((i) => (i + ANIMS.length - 1) % ANIMS.length);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setAnimIdx((i) => (i + 1) % ANIMS.length);
      } else if (e.key === 'Enter') {
        if ((e.target as HTMLElement | null)?.tagName === 'BUTTON') return;
        setTake((t) => t + 1);
      } else if (e.code === 'KeyF') {
        setFacing((f) => (f === 'right' ? 'left' : 'right'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      className="font-body"
      style={{
        minHeight: '100vh',
        background: '#1E1C42',
        color: '#F4F4F0',
        padding: '32px 48px',
        boxSizing: 'border-box',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 32, flexWrap: 'wrap' }}>
        <h1 className="font-display" style={{ fontSize: 72, margin: 0, fontWeight: 900 }}>
          {anim}
        </h1>
        <span style={{ fontSize: 24, fontWeight: 600 }}>
          {animIdx + 1}/{ANIMS.length} · facing: {facing}
        </span>
      </div>
      <p style={{ fontSize: 22, margin: '8px 0 24px' }}>
        ←/→ — анимация · Enter — проиграть заново · F — зеркало
      </p>
      <div style={{ display: 'flex', gap: 16, marginBottom: 32, flexWrap: 'wrap' }}>
        <button
          type="button"
          style={BTN_STYLE}
          onClick={() => setAnimIdx((i) => (i + ANIMS.length - 1) % ANIMS.length)}
        >
          ←
        </button>
        <button
          type="button"
          style={BTN_STYLE}
          onClick={() => setAnimIdx((i) => (i + 1) % ANIMS.length)}
        >
          →
        </button>
        <button type="button" style={BTN_STYLE} onClick={() => setTake((t) => t + 1)}>
          ↻ заново
        </button>
        <button
          type="button"
          style={BTN_STYLE}
          onClick={() => setFacing((f) => (f === 'right' ? 'left' : 'right'))}
        >
          F зеркало
        </button>
      </div>

      {anim === 'fxSplash' ? (
        <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 48 }}>
          <FxSplash key={take} size={256} />
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(5, 1fr)',
            gap: 24,
            justifyItems: 'center',
          }}
        >
          {SPRITE_MANIFEST.colors.map((c) => (
            <div key={c.name} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <CharacterSprite
                key={`${take}|${anim}`}
                color={c.name}
                anim={anim}
                size={200}
                facing={facing}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                <span
                  style={{
                    width: 22,
                    height: 22,
                    background: c.hex,
                    border: '3px solid #000',
                    borderRadius: 6,
                    display: 'inline-block',
                  }}
                />
                <span style={{ fontSize: 20, fontWeight: 600 }}>
                  {c.name} {c.hex}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
