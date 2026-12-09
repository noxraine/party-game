import { useEffect, useState } from 'react';
import type { MatchDuration, Room } from '@party-game/shared';
import {
  MIN_PLAYERS,
  AUCTION_DURATION_MS,
  AUCTION_REVEAL_DURATION_MS,
  FOCAL_ANSWER_DURATION_MS,
  FOCAL_REVEAL_DURATION_MS,
  TRAGEDY_DECLARE_DURATION_MS,
  TRAGEDY_POSITION_DURATION_MS,
  TRAGEDY_POT_REVEAL_DURATION_MS,
  TRAGEDY_REQUEST_DURATION_MS,
  potParamsForN,
} from '@party-game/shared';
import { socket } from './lib/socket';
import { useRoomSync } from './lib/sync';
import { saveHostSession } from './lib/hostSession';
import { useServerOffset } from './lib/time';
import { isMuted, setMuted, startTension, unlockAudio } from './lib/tension';
import { installAudioUnlock, onPlayPressed } from './lib/audioUnlock';
import { useSpatialNav } from './lib/spatialNav';
import { CountdownOverlay, LobbyScreen, PlayScreen } from './screens/LobbyScreens';
import { Garland } from './components/Garland';
import { TimerRing } from './components/TimerRing';
import { InsightsCorner } from './components/InsightsCorner';
import { Cauldron } from './components/Cauldron';
import { Explosion } from './components/Explosion';
import { Fireworks } from './components/Fireworks';
import { FoxHost } from './components/FoxHost';
import { ChaosBackground } from './components/ChaosBackground';
import { WhoInRoomScreen } from './components/WhoInRoomScreen';
import { PrisonersDilemmaScreen } from './components/PrisonersDilemmaScreen';
import { FakeArtistScreen } from './components/FakeArtistGallery';
import { ProfitSharingScreen } from './components/ProfitSharingScreen';

export default function App() {
  const [room, setRoom] = useState<Room | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMutedState] = useState(isMuted);
  const [creating, setCreating] = useState(false);
  const [connected, setConnected] = useState(socket.connected);
  const [duration, setDuration] = useState<MatchDuration>(20);
  const offset = useServerOffset();

  useEffect(() => installAudioUnlock(), []);

  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      setError(null);
    };
    const onDisconnect = () => setConnected(false);
    const onConnectError = (err: Error) => {
      setConnected(false);
      console.log('[dvorik] socket connect_error:', err.message);
    };
    const onReconnectFailed = () => {
      setError('Не удалось переподключиться к серверу. Обновите страницу (и проверьте, что порт 3000 — Public).');
    };
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.io.on('reconnect_failed', onReconnectFailed);
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.io.off('reconnect_failed', onReconnectFailed);
    };
  }, []);

  useRoomSync(
    (next) => {
      setRoom(next);
      setError(null);
    },
    () => setRoom(null),
  );

  useEffect(() => {
    const onClosed = () => setRoom(null);
    const onError = (message: string) => setError(message);
    socket.on('room:closed', onClosed);
    socket.on('room:error', onError);
    return () => {
      socket.off('room:closed', onClosed);
      socket.off('room:error', onError);
    };
  }, []);

  const createRoom = () => {
    console.log('[dvorik] клик «Играть», socket.connected =', socket.connected);
    if (creating) return;
    onPlayPressed();
    setCreating(true);
    setError(null);
    if (!socket.connected) socket.connect();
    const timeout = setTimeout(() => {
      setCreating(false);
      setError('Сервер не отвечает. Проверьте, что сервер запущен, а порт 3000 открыт (public).');
    }, 8_000);
    socket.emit('room:create', { duration, countdown: true }, (res) => {
      clearTimeout(timeout);
      setCreating(false);
      // hostToken — секрет возврата ведущего: не логируем и не показываем.
      console.log('[dvorik] ответ room:create:', { ok: res.ok, code: res.code, error: res.error });
      if (!res.ok) {
        setError(res.error ?? 'Не удалось создать комнату');
        return;
      }
      if (res.code && res.hostToken) {
        saveHostSession({ code: res.code, token: res.hostToken });
      }
    });
  };

  const inChaos =
    room !== null &&
    (room.game.phase === 'act3_tragedy' || room.game.phase === 'results');

  const lobbyReady =
    room !== null && room.players.filter((p) => p.connected).length >= MIN_PLAYERS;
  useSpatialNav({
    resetKey:
      room === null
        ? 'home'
        : room.game.phase === 'lobby'
          ? lobbyReady
            ? 'lobby-ready'
            : 'lobby-wait'
          : 'match',
  });

  const controls = (
    <>
      <button
        data-nav
        className="card fixed bottom-[4vh] right-[4vw] z-40 flex h-[96px] w-[96px] items-center justify-center text-4xl"
        aria-label={muted ? 'Включить звук' : 'Выключить звук'}
        onClick={() => {
          unlockAudio();
          setMuted(!muted);
          setMutedState(!muted);
        }}
      >
        {muted ? '🔇' : '🔊'}
      </button>
      {error && (
        <p className="card fixed left-1/2 top-[2vh] z-40 -translate-x-1/2 border-sunset bg-sunset-dark/30 px-6 py-3 font-semibold">
          {error}
        </p>
      )}
    </>
  );

  if (room === null || room.game.phase === 'lobby') {
    return (
      <>
        {controls}
        {room === null ? (
          <PlayScreen
            duration={duration}
            onSelectDuration={setDuration}
            onPlay={createRoom}
            creating={creating}
            connected={connected}
          />
        ) : (
          <LobbyScreen room={room} onStart={() => socket.emit('game:start', () => {})} />
        )}
        {room !== null && room.game.startsAt != null && (
          <CountdownOverlay startsAt={room.game.startsAt} offset={offset} />
        )}
      </>
    );
  }

  return (
    <main className="sunset-bg relative z-0 mx-auto flex min-h-screen max-w-6xl flex-col items-center justify-center gap-10 px-8 py-16">
      {inChaos && <ChaosBackground />}
      <FoxHost
        phase={room.game.phase}
        exploded={room.game.tragedy?.exploded ?? null}
      />
      <Garland />
      {room.players.length > 0 &&
        room.game.phase !== 'tragedy_position' && <InsightsCorner players={room.players} />}
      {controls}
      {room.game.phase === 'act1_focal' ? (
        <FocalQuestion room={room} offset={offset} />
      ) : room.game.phase === 'reveal' ? (
        <FocalReveal room={room} offset={offset} />
      ) : room.game.phase === 'who_vote' ? (
        <WhoInRoomScreen room={room} offset={offset} mode="vote" />
      ) : room.game.phase === 'who_reveal' ? (
        <WhoInRoomScreen room={room} offset={offset} mode="reveal" />
      ) : room.game.phase === 'pd_subround1' ||
        room.game.phase === 'pd_intermission' ||
        room.game.phase === 'pd_subround2' ||
        room.game.phase === 'pd_reveal' ? (
        <PrisonersDilemmaScreen room={room} offset={offset} />
      ) : room.game.phase === 'fake_artist_drawing' ||
        room.game.phase === 'fake_artist_gallery' ||
        room.game.phase === 'fake_artist_voting' ||
        room.game.phase === 'fake_artist_results' ? (
        <FakeArtistScreen room={room} offset={offset} />
      ) : room.game.phase === 'profit_dictator' ||
        room.game.phase === 'profit_proposal' ||
        room.game.phase === 'profit_voting' ||
        room.game.phase === 'profit_results' ? (
        <ProfitSharingScreen room={room} offset={offset} />
      ) : room.game.phase === 'auction' ? (
        <Auction room={room} offset={offset} />
      ) : room.game.phase === 'auction_reveal' ? (
        <AuctionReveal room={room} offset={offset} />
      ) : room.game.phase === 'tragedy_position' ? (
        <TragedyPosition room={room} offset={offset} />
      ) : room.game.phase === 'act3_tragedy' ? (
        room.game.tragedy?.stage === 'declare' ? (
          <TragedyDeclare room={room} offset={offset} />
        ) : room.game.tragedy?.stage === 'reveal' ? (
          <TragedyReveal room={room} offset={offset} />
        ) : (
          <TragedyRequest room={room} offset={offset} />
        )
      ) : room.game.phase === 'results' ? (
        <Results room={room} />
      ) : (
        <Intermission room={room} />
      )}
    </main>
  );
}

function FocalQuestion({ room, offset }: { room: Room; offset: number }) {
  const focal = room.game.focal;
  if (!focal) return null;
  const progress =
    focal.totalPlayers > 0 ? (focal.answersCount / focal.totalPlayers) * 100 : 0;
  return (
    <>
      <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Фокальные точки 🎯
      </p>
      <div className="card max-w-4xl bg-gradient-to-b from-wood-light to-wood px-12 py-10 text-center">
        <h1 className="font-display text-5xl font-black leading-tight text-cream">
          {focal.question}
        </h1>
      </div>
      <TimerRing
        endsAt={room.game.timerEndsAt}
        offset={offset}
        durationMs={FOCAL_ANSWER_DURATION_MS}
        size={240}
      />
      <div className="w-full max-w-xl text-center">
        <p className="mb-2 text-xl font-semibold text-cream/80">
          🤫 Отвечайте тайно на телефонах · {focal.answersCount} из{' '}
          {focal.totalPlayers} ответили
        </p>
        <div className="h-4 overflow-hidden rounded-full border-3 border-black bg-wood-dark">
          <div
            className="h-full bg-gradient-to-r from-grass to-grass-light transition-all duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>
    </>
  );
}

function FocalReveal({ room, offset }: { room: Room; offset: number }) {
  const focal = room.game.focal;
  if (!focal || !focal.groups) return null;
  const byId = new Map(room.players.map((p) => [p.id, p]));
  return (
    <>
      <div className="flex items-center gap-8">
        <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
          Раскрываем ответы! 🎴
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={FOCAL_REVEAL_DURATION_MS}
          size={110}
        />
      </div>
      <div className="grid w-full grid-cols-1 gap-6 md:grid-cols-2">
        {focal.groups.map((group, i) => (
          <div
            key={group.canonical + i}
            className={`card rise flex flex-col gap-3 px-8 py-6 ${
              group.majority ? 'border-grass-light bg-grass-dark/40' : ''
            }`}
            style={{ animationDelay: `${i * 130}ms` }}
          >
            <div className="flex items-center justify-between gap-4">
              <p className="font-display text-3xl font-black text-cream">
                {group.canonical}
              </p>
              <span
                className={`shrink-0 rounded-xl border-3 border-black px-4 py-1 font-display text-xl font-black ${
                  group.majority ? 'bg-grass text-cream' : 'bg-wood-dark text-cream/80'
                }`}
              >
                {group.majority ? '+10 ✨' : '+1 ✨'}
              </span>
            </div>
            <p className="text-lg font-semibold text-cream/70">
              ×{group.count}{' '}
              {group.playerIds
                .map((id) => {
                  const p = byId.get(id);
                  return p ? `${p.emoji} ${p.name}` : '❓';
                })
                .join(' · ')}
            </p>
          </div>
        ))}
      </div>
      <p className="text-xl font-semibold text-cream/70">
        Совпал с большинством — получил 10 Инсайтов ✨
      </p>
    </>
  );
}

function Auction({ room, offset }: { room: Room; offset: number }) {
  const auction = room.game.auction;
  const endsAt = room.game.timerEndsAt;

  useEffect(() => {
    if (endsAt === null) return;
    return startTension(Math.max(0, endsAt - (Date.now() + offset)));
  }, []);

  if (!auction) return null;
  const bidderIds = new Set(auction.bidderIds);
  return (
    <>
      <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
        Акт 2 · Аукцион всех платящих 💰
      </p>
      <h1 className="max-w-4xl text-center font-display text-4xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Кто рискнет всем ради тайного преимущества?
      </h1>
      <TimerRing
        endsAt={endsAt}
        offset={offset}
        durationMs={AUCTION_DURATION_MS}
        size={210}
      />
      <div className="grid w-full grid-cols-2 gap-5 md:grid-cols-4">
        {room.players.map((p) => {
          const hasBid = bidderIds.has(p.id);
          return (
            <div key={p.id} className="card flex flex-col items-center gap-2 px-4 py-5 text-center">
              <span
                className={`text-6xl ${hasBid || !p.connected ? '' : 'pulse-soft'}`}
                aria-hidden
              >
                {p.emoji}
              </span>
              <span className="max-w-full truncate font-display text-lg font-bold">
                {p.name}
              </span>
              {!p.connected ? (
                <span className="text-sm font-semibold text-cream/40">отключился</span>
              ) : hasBid ? (
                <span className="text-sm font-bold text-grass-light">🤐 ставка сделана</span>
              ) : (
                <span className="text-sm font-semibold text-sunset-light">
                  думает<span className="dot">.</span>
                  <span className="dot">.</span>
                  <span className="dot">.</span>
                </span>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-xl font-semibold text-cream/70">
        🔥 Ставки сгорают при любом исходе · Победитель получает запечатанный бокс 📦
      </p>
    </>
  );
}

function AuctionReveal({ room, offset }: { room: Room; offset: number }) {
  const auction = room.game.auction;
  if (!auction) return null;
  const winner = room.players.find((p) => p.id === auction.winnerId) ?? null;
  return (
    <>
      <div className="flex items-center gap-8">
        <h1 className="font-display text-4xl font-black text-cream/90">
          Аукцион завершён 🔨
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={AUCTION_REVEAL_DURATION_MS}
          size={100}
        />
      </div>
      {winner ? (
        <div className="card rise spotlight flex flex-col items-center gap-4 px-16 py-12 text-center">
          <span className="text-8xl" aria-hidden>
            {winner.emoji}
          </span>
          <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
            🏆 Победитель аукциона
          </p>
          <p className="font-display text-6xl font-black text-sunset drop-shadow-[5px_5px_0_#000]">
            {winner.name}
          </p>
          <p className="text-2xl font-semibold text-cream/85">
            получил запечатанный бокс 📦
          </p>
          <p className="text-lg font-semibold text-cream/50">
            Что внутри — откроется в начале финала 🤫
          </p>
        </div>
      ) : (
        <div className="card rise px-16 py-12 text-center">
          <p className="font-display text-4xl font-black text-cream/80">
            Никто не рискнул… 🌫️
          </p>
          <p className="mt-3 text-xl font-semibold text-cream/60">
            Бокс остался в тайнике
          </p>
        </div>
      )}
      {auction.burnedTotal !== null && auction.burnedTotal > 0 && (
        <p className="font-display text-2xl font-bold text-sunset-dark">
          🔥 Сгорело {auction.burnedTotal} Инсайтов
        </p>
      )}
    </>
  );
}

function TragedyPosition({ room, offset }: { room: Room; offset: number }) {
  return (
    <>
      <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Трагедия общин 🍲
      </p>
      <h1 className="max-w-4xl text-center font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Финал близко…
      </h1>
      <p className="text-2xl font-semibold text-cream/80">
        Посмотрите на телефоны 📱
      </p>
      <TimerRing
        endsAt={room.game.timerEndsAt}
        offset={offset}
        durationMs={TRAGEDY_POSITION_DURATION_MS}
        size={190}
      />
      <p className="text-xl font-semibold text-cream/70">
        Скоро — публичное объявление долей 📣
      </p>
    </>
  );
}

function TragedyDeclare({ room, offset }: { room: Room; offset: number }) {
  const tragedy = room.game.tragedy;
  if (!tragedy) return null;
  const declaredCount = tragedy.declaredCount ?? 0;
  const marginPercent = Math.round(potParamsForN(tragedy.totalPlayers).margin * 100);
  const progress =
    tragedy.totalPlayers > 0 ? (declaredCount / tragedy.totalPlayers) * 100 : 0;
  return (
    <>
      <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Трагедия общин 🍲
      </p>
      <h1 className="max-w-4xl text-center font-display text-4xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Объявите свою долю публично…
      </h1>
      <p className="text-xl font-semibold text-cream/70">
        Котёл = сумма объявлений + запас {marginPercent}%
      </p>
      <TimerRing
        endsAt={room.game.timerEndsAt}
        offset={offset}
        durationMs={TRAGEDY_DECLARE_DURATION_MS}
        size={190}
      />
      {tragedy.allSubmittedEarly && (
        <p className="font-display text-2xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
          Все подали, раскрываем через 5 секунд
        </p>
      )}
      <p className="font-display text-5xl font-black text-grass-light drop-shadow-[3px_3px_0_#000]">
        🔒 Зафиксировали {declaredCount} из {tragedy.totalPlayers}
      </p>
      <div className="w-full max-w-xl">
        <div className="h-4 overflow-hidden rounded-full border-3 border-black bg-wood-dark">
          <div
            className="h-full bg-gradient-to-r from-grass to-grass-light transition-all duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>
      <div className="grid w-full grid-cols-2 gap-5 md:grid-cols-4">
        {room.players.map((p) => {
          const locked = tragedy.lockedPlayerIds?.includes(p.id) ?? false;
          return (
            <div key={p.id} className="card flex flex-col items-center gap-2 px-4 py-5 text-center">
              <span className={`text-6xl ${p.connected ? 'pulse-soft' : ''}`} aria-hidden>
                {p.emoji}
              </span>
              <span className="max-w-full truncate font-display text-lg font-bold">{p.name}</span>
              <span
                className={`text-2xl leading-none ${locked ? '' : 'invisible'}`}
                role={locked ? 'img' : undefined}
                aria-label={locked ? 'зафиксировал' : undefined}
                aria-hidden={locked ? undefined : true}
              >
                🔒
              </span>
              {!p.connected && (
                <span className="text-sm font-semibold text-cream/40">отключился</span>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-lg font-semibold text-cream/50">
        Значения скрыты до раскрытия 🤫 · фиксация одна, потом — тайный запрос
      </p>
    </>
  );
}

function TragedyReveal({ room, offset }: { room: Room; offset: number }) {
  const tragedy = room.game.tragedy;
  if (!tragedy) return null;
  const byId = new Map(room.players.map((p) => [p.id, p]));
  const pot = tragedy.pot ?? 0;
  const limit = tragedy.limit ?? 0;
  const withMargin = Math.floor(
    (1 + potParamsForN(tragedy.totalPlayers).margin) * (tragedy.declaredSum ?? 0),
  );
  const potLabel = Math.round(pot * 10) / 10;
  const clampLabel =
    pot >= limit ? '⛔ максимум котла' : pot > withMargin ? '🛡️ минимум котла' : null;
  return (
    <>
      <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Трагедия общин 🍲
      </p>
      <div className="flex items-center gap-8">
        <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
          Объявления раскрыты! 🎴
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={TRAGEDY_POT_REVEAL_DURATION_MS}
          size={110}
        />
      </div>
      <div className="card rise spotlight flex flex-col items-center gap-2 px-16 py-8 text-center">
        <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
          🍲 Котёл
        </p>
        <p className="font-display text-8xl font-black text-sunset drop-shadow-[5px_5px_0_#000]">
          {potLabel}%
        </p>
        {clampLabel && (
          <p className="font-display text-xl font-bold text-cream/80">{clampLabel}</p>
        )}
      </div>
      <div className="grid w-full grid-cols-2 gap-5 md:grid-cols-4">
        {tragedy.declarations.map((d, i) => {
          const p = byId.get(d.playerId);
          if (!p) return null;
          return (
            <div
              key={d.playerId}
              className="card rise flex flex-col items-center gap-2 px-4 py-5 text-center"
              style={{ animationDelay: `${i * 100}ms` }}
            >
              <span className="text-6xl" aria-hidden>
                {p.emoji}
              </span>
              <span className="max-w-full truncate font-display text-lg font-bold">{p.name}</span>
              <span className="font-display text-3xl font-black text-grass-light">
                {d.share}%
              </span>
              {d.defaulted && (
                <span className="text-xs font-semibold text-cream/60">
                  не успел, честная доля
                </span>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-xl font-semibold text-cream/70">
        Дальше — тайные запросы 🤫 Переполните котёл — победит самый скромный 💥
      </p>
    </>
  );
}

function TragedyRequest({ room, offset }: { room: Room; offset: number }) {
  const tragedy = room.game.tragedy;
  const endsAt = room.game.timerEndsAt;

  useEffect(() => {
    if (endsAt === null) return;
    return startTension(Math.max(0, endsAt - (Date.now() + offset)));
  }, []);

  if (!tragedy) return null;
  const fill = tragedy.totalPlayers > 0 ? tragedy.requestsCount / tragedy.totalPlayers : 0;
  return (
    <>
      <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Трагедия общин 🍲
      </p>
      <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Котел наполняется…
      </h1>
      <div className="flex items-center gap-12">
        <Cauldron fill={fill} />
        <TimerRing
          endsAt={endsAt}
          offset={offset}
          durationMs={TRAGEDY_REQUEST_DURATION_MS}
          size={190}
        />
      </div>
      {tragedy.allSubmittedEarly && (
        <p className="font-display text-2xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
          Все подали, раскрываем через 5 секунд
        </p>
      )}
      <p className="font-display text-3xl font-black text-grass-light">
        🍲 Котёл: {Math.round((tragedy.pot ?? 0) * 10) / 10}%
      </p>
      <p className="text-xl font-semibold text-cream/80">
        🤫 Тайные запросы: {tragedy.requestsCount} из {tragedy.totalPlayers}
      </p>
      <p className="text-lg font-semibold text-cream/50">
        Переполните котел — и победит самый скромный 💥
      </p>
    </>
  );
}

function Results({ room }: { room: Room }) {
  const tragedy = room.game.tragedy;
  if (!tragedy || tragedy.exploded === null || !tragedy.requests) return null;
  const winner = room.players.find((p) => p.id === tragedy.winnerId) ?? null;
  const byId = new Map(room.players.map((p) => [p.id, p]));
  const declared = new Map(tragedy.declarations.map((d) => [d.playerId, d.share]));
  const potLabel = Math.round((tragedy.pot ?? tragedy.limit ?? 100) * 10) / 10;
  return (
    <>
      {tragedy.exploded ? <Explosion /> : <Fireworks />}
      <h1
        className={`relative font-display text-6xl font-black drop-shadow-[5px_5px_0_#000] ${
          tragedy.exploded ? 'text-sunset-dark' : 'text-sunset'
        }`}
      >
        {tragedy.exploded ? 'Котел взорвался! 💥' : 'Котел стабилен ✨'}
      </h1>
      <div className="card relative px-10 py-4 text-center font-display text-2xl font-bold">
        Сумма запросов: <span className="text-sunset">{tragedy.totalRequests}%</span> · Котёл:{' '}
        <span className="text-grass-light">{potLabel}%</span>
      </div>
      {tragedy.overDeclaredCount !== null && tragedy.overDeclaredCount !== undefined && (
        <p className="relative font-display text-xl font-bold text-cream/85">
          {tragedy.overDeclaredCount > 0
            ? `😈 ${tragedy.overDeclaredCount} запросили больше объявленного (+${tragedy.overDeclaredTotal ?? 0}%)`
            : '🤝 Все сдержали слово'}
        </p>
      )}
      {winner && (
        <div
          className={`card rise relative flex flex-col items-center gap-3 px-16 py-10 text-center ${
            tragedy.exploded ? 'spotlight' : 'golden-glow'
          }`}
        >
          <span className="text-8xl" aria-hidden>
            {winner.emoji}
          </span>
          <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
            🏆 Победитель матча
          </p>
          <p className="font-display text-6xl font-black text-sunset drop-shadow-[5px_5px_0_#000]">
            {winner.name}
          </p>
          <p className="text-xl font-semibold text-cream/80">
            {tragedy.exploded
              ? 'Победил самый скромный запрос 🛡️'
              : 'Победил наибольший капитал ✨'}
          </p>
        </div>
      )}
      <div className="relative flex w-full max-w-3xl flex-col gap-3">
        {[...tragedy.requests]
          .sort((a, b) => b.effective - a.effective)
          .map((r) => {
            const p = byId.get(r.playerId);
            if (!p) return null;
            return (
              <div key={r.playerId} className="card flex items-center gap-4 px-6 py-3">
                <span className="text-3xl" aria-hidden>
                  {p.emoji}
                </span>
                <span className="flex-1 truncate font-display text-lg font-bold">{p.name}</span>
                <span className="text-sm font-semibold text-cream/50">
                  объявил {declared.get(r.playerId) ?? 0}%
                </span>
                <span className="font-display text-xl font-black text-sunset">
                  🤫 {r.request}%{r.effective !== r.request && ` (×2 = ${r.effective}%)`}
                </span>
              </div>
            );
          })}
      </div>
      {tragedy.legacyTransfers && tragedy.legacyTransfers.length > 0 && (
        <p className="relative font-display text-xl font-bold text-grass-light">
          🦝 Наследие енота:{' '}
          {tragedy.legacyTransfers
            .map(
              (t) =>
                `${byId.get(t.toId)?.name ?? '?'} +${t.amount} ✨ от ${byId.get(t.fromId)?.name ?? '?'}`,
            )
            .join(' · ')}
        </p>
      )}
      <button
        className="btn-sunset relative px-12 py-5 text-2xl"
        onClick={() => socket.emit('game:reset', () => {})}
      >
        Новый матч 🔄
      </button>
    </>
  );
}

function Intermission({ room }: { room: Room }) {
  const ranking = [...room.players].sort((a, b) => b.insights - a.insights);
  return (
    <>
      <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Перерыв 🌙
      </h1>
      <div className="flex w-full max-w-2xl flex-col gap-4">
        {ranking.map((p, i) => (
          <div key={p.id} className="card flex items-center gap-4 px-6 py-4">
            <span className="w-12 text-center font-display text-2xl font-black text-grass-light">
              {i === 0 ? '🏆' : i + 1}
            </span>
            <span className="text-4xl" aria-hidden>
              {p.emoji}
            </span>
            <span className="flex-1 truncate font-display text-xl font-bold">
              {p.name}
            </span>
            {p.score > 0 && (
              <span className="text-sm font-bold text-grass-light">+{p.score}</span>
            )}
            <span className="font-display text-2xl font-black text-sunset">
              {p.insights} ✨
            </span>
          </div>
        ))}
      </div>
      <div className="flex gap-6">
        <button
          className="btn-grass px-10 py-5 text-2xl"
          onClick={() => socket.emit('game:next', () => {})}
        >
          Следующий раунд ▶
        </button>
        <button
          className="btn-sunset px-10 py-5 text-2xl"
          onClick={() => socket.emit('game:reset', () => {})}
        >
          В лобби 🏡
        </button>
      </div>
    </>
  );
}
