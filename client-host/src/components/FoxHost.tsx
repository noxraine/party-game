import { useEffect, useState } from 'react';
import type { GamePhase, HostLineTrigger } from '@party-game/shared';
import { HOST_LINES } from '@party-game/shared';
import { SpeechBubble } from './SpeechBubble';

const LINE_ROTATE_MS = 5_000;
const FADE_OUT_MS = 350;
const SOOT_MS = 2_000;

function triggerFor(phase: GamePhase | null, exploded: boolean | null): HostLineTrigger | null {
  if (
    phase === 'act1_focal' ||
    phase === 'who_vote' ||
    phase === 'pd_subround1' ||
    phase === 'fake_artist_drawing' ||
    phase === 'profit_dictator'
  ) {
    return 'start_game';
  }
  if (phase === 'auction') return 'auction_start';
  if (phase === 'results') return exploded ? 'pot_explode' : 'game_over';
  return null;
}

export function FoxHost({
  phase,
  exploded,
}: {
  phase: GamePhase | null;
  exploded: boolean | null;
}) {
  const [lines, setLines] = useState<readonly string[]>([]);
  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [sooty, setSooty] = useState(false);

  const trigger = triggerFor(phase, exploded);

  useEffect(() => {
    if (!trigger) {
      setVisible(false);
      setLeaving(false);
      return;
    }
    const pool = HOST_LINES.filter((l) => l.trigger === trigger).map((l) => l.text);
    setLines(pool);
    setIndex(0);
    setLeaving(false);
    setVisible(true);

    const timers: Array<ReturnType<typeof setTimeout>> = [];
    if (trigger === 'pot_explode') {
      setSooty(true);
      timers.push(setTimeout(() => setSooty(false), SOOT_MS));
    }
    const rotate = setInterval(() => setIndex((i) => i + 1), LINE_ROTATE_MS);
    timers.push(
      setTimeout(() => {
        setLeaving(true);
        timers.push(setTimeout(() => setVisible(false), FADE_OUT_MS));
      }, pool.length * LINE_ROTATE_MS),
    );
    return () => {
      clearInterval(rotate);
      timers.forEach(clearTimeout);
    };
  }, [trigger]);

  return (
    <div className="pointer-events-none fixed bottom-6 left-6 z-10 flex flex-col items-start gap-3">
      {visible && lines.length > 0 && (
        <SpeechBubble text={lines[index % lines.length]} leaving={leaving} />
      )}
      <img
        src="/assets/fox.svg"
        alt="Лис — ведущий дворика"
        className={`fox-img w-40 ${sooty ? 'fox-sooty' : ''}`}
      />
    </div>
  );
}
