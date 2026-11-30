import fs from 'node:fs';
import { getRoom } from '../rooms';
import type { ReplayFile } from './recorder';
import { replayLog } from './replay';

const file = process.argv[2];
if (!file) {
  console.error('usage: tsx server/src/replay/cli.ts <file.json>');
  process.exit(2);
}

let log: ReplayFile;
try {
  log = JSON.parse(fs.readFileSync(file, 'utf8')) as ReplayFile;
} catch (err) {
  console.error(`не удалось прочитать лог ${file}: ${err}`);
  process.exit(1);
}

try {
  const result = replayLog(log);
  const expected = log.final?.stateHash ?? null;
  const ok = expected !== null && result.stateHash === expected;
  console.log(JSON.stringify({ stateHash: result.stateHash, expected, ok }));
  if (!ok) {
    const room = getRoom(log.code);
    console.error(
      `replay mismatch: phase=${result.phase} eventsApplied=${result.eventsApplied}` +
        ` final.t=${log.final?.t} replay.serverTime=${room?.game.serverTime}` +
        ` replay.timerEndsAt=${room?.game.timerEndsAt}`,
    );
    process.exit(1);
  }
} catch (err) {
  console.error(`replay failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
