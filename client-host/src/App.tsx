import { useEffect, useRef, useState } from 'react';
import type { GamePhase, MatchDuration, Room } from '@party-game/shared';
import {
  MIN_PLAYERS,
  SOCIAL_ACTIONS_ENABLED,
  SOCIAL_LEAD_MS,
  SOCIAL_SCENE_MS,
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
import {
  sfxButton,
  sfxCountdownGo,
  sfxJoinPop,
  sfxPotExplode,
  sfxRoundEnd,
} from './lib/sfx';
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
import { PlayerGrid } from './components/PlayerGrid';
import { CharacterSprite } from './motion/CharacterSprite';
import PoolScene from './motion/PoolScene';
import { gridColsFor, useVhPx, vh } from './lib/layout';
import { PrisonersDilemmaScreen } from './components/PrisonersDilemmaScreen';
import { FakeArtistScreen } from './components/FakeArtistGallery';
import { ProfitSharingScreen } from './components/ProfitSharingScreen';

const ROUND_END_PHASES: ReadonlySet<GamePhase> = new Set([
  'reveal',
  'who_reveal',
  'pd_reveal',
  'fake_artist_results',
  'profit_results',
  'auction_reveal',
  'results',
]);

// GRO-20: окна, в которых с телефона можно угостить/столкнуть (итоги мини-игр).
const SOCIAL_WINDOW_PHASES: ReadonlySet<GamePhase> = new Set([
  'reveal',
  'who_reveal',
  'pd_reveal',
  'fake_artist_results',
  'profit_results',
]);

export default function App() {
  const [room, setRoom] = useState<Room | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMutedState] = useState(isMuted);
  const [creating, setCreating] = useState(false);
  const [connected, setConnected] = useState(socket.connected);
  const [duration, setDuration] = useState<MatchDuration>(20);
  const offset = useServerOffset();

  useEffect(() => installAudioUnlock(), []);

  // Звуковые переходы фаз: вход игрока, старт, итоги раунда, взрыв котла.
  const prevPlayerCount = useRef(0);
  const prevPhase = useRef<GamePhase | null>(null);
  const prevExploded = useRef<boolean | null>(null);
  useEffect(() => {
    const phase = room?.game.phase ?? null;
    const count = room?.players.length ?? 0;
    if (phase === 'lobby' && count > prevPlayerCount.current) sfxJoinPop();
    prevPlayerCount.current = count;

    if (phase !== prevPhase.current) {
      if (prevPhase.current === 'lobby' && phase !== null && phase !== 'lobby') {
        sfxCountdownGo();
      }
      if (phase !== null && ROUND_END_PHASES.has(phase)) sfxRoundEnd();
      prevPhase.current = phase;
    }

    const exploded = room?.game.tragedy?.exploded ?? null;
    if (exploded === true && prevExploded.current !== true) sfxPotExplode();
    prevExploded.current = exploded;
  }, [room?.game.phase, room?.players.length, room?.game.tragedy?.exploded]);

  // Клавиша M переключает mute (общий dvorik:muted для sfx и tension).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'm' || e.key === 'M' || e.key === 'ь' || e.key === 'Ь') {
        unlockAudio();
        const next = !isMuted();
        setMuted(next);
        setMutedState(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Тик навигации пульта: Enter/стрелки по фокусируемым кнопкам, не чаще 80 мс.
  useEffect(() => {
    let lastAt = 0;
    const onKey = (e: KeyboardEvent) => {
      const isArrow = e.key.startsWith('Arrow');
      const isSelect = e.key === 'Enter' || e.keyCode === 13 || e.keyCode === 23 || e.keyCode === 66;
      if (!isArrow && !isSelect) return;
      const active = document.activeElement;
      if (!isArrow && !(active instanceof HTMLElement && active.hasAttribute('data-nav'))) return;
      const now = performance.now();
      if (now - lastAt < 80) return;
      lastAt = now;
      sfxButton();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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

  // GRO-20: интерстишл социальных действий — полноэкранная сцена у бассейна.
  // Без флага/сцен фаза уходит в обычный fallback «Перерыв» (Intermission).
  const socialScenes = room.game.social?.scenes;
  if (
    room.game.phase === 'social_interstitial' &&
    SOCIAL_ACTIONS_ENABLED &&
    socialScenes &&
    socialScenes.length > 0
  ) {
    const duration = SOCIAL_LEAD_MS + socialScenes.length * SOCIAL_SCENE_MS;
    const phaseStartAt = (room.game.timerEndsAt ?? room.game.serverTime + duration) - duration;
    return (
      <>
        {controls}
        <PoolScene
          players={room.players}
          scenes={socialScenes}
          phaseStartAt={phaseStartAt}
          offset={offset}
        />
      </>
    );
  }

  const socialPlaque =
    SOCIAL_ACTIONS_ENABLED && room.game.social && SOCIAL_WINDOW_PHASES.has(room.game.phase) ? (
      <div
        className="card fixed bottom-[1.5vh] left-1/2 z-40 -translate-x-1/2 px-[1.2vw] py-[0.6vh] text-center"
      >
        <p className="tv-note font-bold text-cream">
          Телефон: угости или столкни в бассейн 🍹/💦
        </p>
        <p className="tv-note font-semibold text-cream/70">
          Действий в очереди: <span className="font-display font-black text-sunset">{room.game.social.queued}</span>
        </p>
      </div>
    ) : null;

  return (
    <main className="sunset-bg relative z-0 mx-auto flex min-h-screen w-full max-w-[min(1400px,calc(100vw_-_360px))] flex-col items-center justify-center gap-[1.8vh] px-[1vw] py-[3vh]">
      {socialPlaque}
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
      <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Фокальные точки 🎯
      </p>
      <div className="card max-w-4xl bg-gradient-to-b from-wood-light to-wood px-[2.5vw] py-[2.5vh] text-center">
        <h1 className="tv-h1 font-display font-black leading-tight text-cream">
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
        <p className="tv-body mb-2 font-semibold text-cream/80">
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
  const miniSprite = useVhPx(28);
  const focal = room.game.focal;
  if (!focal || !focal.groups) return null;
  const byId = new Map(room.players.map((p) => [p.id, p]));
  const groups = focal.groups;
  const cols = groups.length <= 2 ? Math.max(1, groups.length) : gridColsFor(groups.length);
  return (
    <>
      <div className="flex items-center gap-8">
        <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
          Раскрываем ответы! 🎴
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={FOCAL_REVEAL_DURATION_MS}
          size={110}
        />
      </div>
      <div
        className="grid w-full gap-[1vh]"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {groups.map((group, i) => (
          <div
            key={group.canonical + i}
            className={`card rise flex min-w-0 flex-col gap-[0.6vh] px-[0.8vw] py-[1vh] ${
              group.majority ? 'border-grass-light bg-grass-dark/40' : ''
            }`}
            style={{ animationDelay: `${i * 130}ms` }}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="tv-h2 min-w-0 truncate font-display font-black text-cream">
                {group.canonical}
              </p>
              <span
                className={`tv-note shrink-0 rounded-xl border-3 border-black px-2 py-0.5 font-display font-black ${
                  group.majority ? 'bg-grass text-cream' : 'bg-wood-dark text-cream/80'
                }`}
              >
                {group.majority ? '+10 ✨' : '+1 ✨'}
              </span>
            </div>
            <div className="tv-note flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-cream/70">
              ×{group.count}
              {group.playerIds.map((id) => {
                const p = byId.get(id);
                return p ? (
                  <div key={id} className="inline-flex min-w-0 items-center gap-1">
                    <CharacterSprite color={p.color} anim="idle" size={miniSprite} />
                    <span className="max-w-28 truncate">{p.name}</span>
                  </div>
                ) : (
                  <span key={id}>❓</span>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="tv-body font-semibold text-cream/70">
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
      <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
        Акт 2 · Аукцион всех платящих 💰
      </p>
      <h1 className="tv-h2 max-w-4xl text-center font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Кто рискнет всем ради тайного преимущества?
      </h1>
      <TimerRing
        endsAt={endsAt}
        offset={offset}
        durationMs={AUCTION_DURATION_MS}
        size={190}
      />
      <PlayerGrid
        players={room.players}
        pulse={(p) => p.connected && !bidderIds.has(p.id)}
        renderStatus={(p) =>
          !p.connected ? (
            <span className="tv-note font-semibold text-cream/40">отключился</span>
          ) : bidderIds.has(p.id) ? (
            <span className="tv-note font-bold text-grass-light">🤐 ставка сделана</span>
          ) : (
            <span className="tv-note font-semibold text-sunset-light">
              думает<span className="dot">.</span>
              <span className="dot">.</span>
              <span className="dot">.</span>
            </span>
          )
        }
      />
      <p className="tv-body font-semibold text-cream/70">
        🔥 Ставки сгорают при любом исходе · Победитель получает запечатанный бокс 📦
      </p>
    </>
  );
}

function AuctionReveal({ room, offset }: { room: Room; offset: number }) {
  const sprite = useVhPx(140);
  const auction = room.game.auction;
  if (!auction) return null;
  const winner = room.players.find((p) => p.id === auction.winnerId) ?? null;
  return (
    <>
      <div className="flex items-center gap-8">
        <h1 className="tv-h2 font-display font-black text-cream/90">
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
        <div className="card rise spotlight flex flex-col items-center gap-[1vh] px-[3vw] py-[2.5vh] text-center">
          <CharacterSprite color={winner.color} anim="joy" size={sprite} />
          <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
            🏆 Победитель аукциона
          </p>
          <p className="tv-title font-display font-black text-sunset drop-shadow-[5px_5px_0_#000]">
            {winner.name}
          </p>
          <p className="tv-body font-semibold text-cream/85">
            получил запечатанный бокс 📦
          </p>
          <p className="tv-note font-semibold text-cream/50">
            Что внутри — откроется в начале финала 🤫
          </p>
        </div>
      ) : (
        <div className="card rise px-[3vw] py-[2.5vh] text-center">
          <p className="tv-h2 font-display font-black text-cream/80">
            Никто не рискнул… 🌫️
          </p>
          <p className="tv-body mt-3 font-semibold text-cream/60">
            Бокс остался в тайнике
          </p>
        </div>
      )}
      {auction.burnedTotal !== null && auction.burnedTotal > 0 && (
        <p className="tv-h2 font-display font-bold text-sunset-dark">
          🔥 Сгорело {auction.burnedTotal} Инсайтов
        </p>
      )}
    </>
  );
}

function TragedyPosition({ room, offset }: { room: Room; offset: number }) {
  return (
    <>
      <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Трагедия общин 🍲
      </p>
      <h1 className="tv-h1 max-w-4xl text-center font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Финал близко…
      </h1>
      <p className="tv-h2 font-semibold text-cream/80">
        Посмотрите на телефоны 📱
      </p>
      <TimerRing
        endsAt={room.game.timerEndsAt}
        offset={offset}
        durationMs={TRAGEDY_POSITION_DURATION_MS}
        size={190}
      />
      <p className="tv-body font-semibold text-cream/70">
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
      <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Трагедия общин 🍲
      </p>
      <h1 className="tv-h2 max-w-4xl text-center font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Объявите свою долю публично…
      </h1>
      <p className="tv-body font-semibold text-cream/70">
        Котёл = сумма объявлений + запас {marginPercent}%
      </p>
      <TimerRing
        endsAt={room.game.timerEndsAt}
        offset={offset}
        durationMs={TRAGEDY_DECLARE_DURATION_MS}
        size={150}
      />
      {tragedy.allSubmittedEarly && (
        <p className="tv-h2 font-display font-black text-sunset drop-shadow-[3px_3px_0_#000]">
          Все подали, раскрываем через 5 секунд
        </p>
      )}
      <p className="tv-h1 font-display font-black text-grass-light drop-shadow-[3px_3px_0_#000]">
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
      <PlayerGrid
        players={room.players}
        spriteAt1080={88}
        pulse={(p) => p.connected}
        renderStatus={(p) => {
          const locked = tragedy.lockedPlayerIds?.includes(p.id) ?? false;
          return (
            <>
              <span
                className={`leading-none ${locked ? '' : 'invisible'}`}
                style={{ fontSize: vh(24) }}
                role={locked ? 'img' : undefined}
                aria-label={locked ? 'зафиксировал' : undefined}
                aria-hidden={locked ? undefined : true}
              >
                🔒
              </span>
              {!p.connected && (
                <span className="tv-note font-semibold text-cream/40">отключился</span>
              )}
            </>
          );
        }}
      />
      <p className="tv-note font-semibold text-cream/50">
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
      <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Трагедия общин 🍲
      </p>
      <div className="flex items-center gap-8">
        <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
          Объявления раскрыты! 🎴
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={TRAGEDY_POT_REVEAL_DURATION_MS}
          size={110}
        />
      </div>
      <div className="card rise spotlight flex flex-col items-center gap-[0.5vh] px-[3vw] py-[1.5vh] text-center">
        <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
          🍲 Котёл
        </p>
        <p
          className="font-display font-black text-sunset drop-shadow-[5px_5px_0_#000]"
          style={{ fontSize: `clamp(40px, ${vh(80)}, 88px)` }}
        >
          {potLabel}%
        </p>
        {clampLabel && (
          <p className="tv-label font-display font-bold text-cream/80">{clampLabel}</p>
        )}
      </div>
      <PlayerGrid
        players={tragedy.declarations.flatMap((d) => {
          const p = byId.get(d.playerId);
          return p ? [p] : [];
        })}
        spriteAt1080={88}
        staggerMs={100}
        renderStatus={(p) => {
          const d = tragedy.declarations.find((dd) => dd.playerId === p.id);
          if (!d) return null;
          return (
            <>
              <span className="tv-h2 font-display font-black text-grass-light">
                {d.share}%
              </span>
              {d.defaulted && (
                <span className="tv-note font-semibold text-cream/60">
                  не успел, честная доля
                </span>
              )}
            </>
          );
        }}
      />
      <p className="tv-body font-semibold text-cream/70">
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
      <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Трагедия общин 🍲
      </p>
      <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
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
        <p className="tv-h2 font-display font-black text-sunset drop-shadow-[3px_3px_0_#000]">
          Все подали, раскрываем через 5 секунд
        </p>
      )}
      <p className="tv-h2 font-display font-black text-grass-light">
        🍲 Котёл: {Math.round((tragedy.pot ?? 0) * 10) / 10}%
      </p>
      <p className="tv-body font-semibold text-cream/80">
        🤫 Тайные запросы: {tragedy.requestsCount} из {tragedy.totalPlayers}
      </p>
      <p className="tv-note font-semibold text-cream/50">
        Переполните котел — и победит самый скромный 💥
      </p>
    </>
  );
}

function Results({ room }: { room: Room }) {
  const winnerSprite = useVhPx(110);
  const rowSprite = useVhPx(44);
  const tragedy = room.game.tragedy;
  if (!tragedy || tragedy.exploded === null || !tragedy.requests) return null;
  const winner = room.players.find((p) => p.id === tragedy.winnerId) ?? null;
  const byId = new Map(room.players.map((p) => [p.id, p]));
  const declared = new Map(tragedy.declarations.map((d) => [d.playerId, d.share]));
  const potLabel = Math.round((tragedy.pot ?? tragedy.limit ?? 100) * 10) / 10;
  const ranking = [...tragedy.requests].sort((a, b) => b.effective - a.effective);
  // 10 строк рейтинга не помещаются в 720p одной колонкой — две колонки сверху вниз.
  const rankCols = ranking.length > 5 ? 2 : 1;
  const rankRows = Math.ceil(ranking.length / rankCols);
  return (
    <>
      {tragedy.exploded ? <Explosion /> : <Fireworks />}
      <h1
        className={`tv-title relative font-display font-black drop-shadow-[5px_5px_0_#000] ${
          tragedy.exploded ? 'text-sunset-dark' : 'text-sunset'
        }`}
      >
        {tragedy.exploded ? 'Котел взорвался! 💥' : 'Котел стабилен ✨'}
      </h1>
      <div className="tv-h2 card relative px-[2vw] py-[0.8vh] text-center font-display font-bold">
        Сумма запросов: <span className="text-sunset">{tragedy.totalRequests}%</span> · Котёл:{' '}
        <span className="text-grass-light">{potLabel}%</span>
      </div>
      {tragedy.overDeclaredCount !== null && tragedy.overDeclaredCount !== undefined && (
        <p className="tv-body relative font-display font-bold text-cream/85">
          {tragedy.overDeclaredCount > 0
            ? `😈 ${tragedy.overDeclaredCount} запросили больше объявленного (+${tragedy.overDeclaredTotal ?? 0}%)`
            : '🤝 Все сдержали слово'}
        </p>
      )}
      {winner && (
        <div
          className={`card rise relative flex items-center gap-[1.5vw] px-[2vw] py-[1.2vh] text-center ${
            tragedy.exploded ? 'spotlight' : 'golden-glow'
          }`}
        >
          <CharacterSprite color={winner.color} anim="joy" size={winnerSprite} />
          <div className="min-w-0">
            <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
              🏆 Победитель матча
            </p>
            <p className="tv-h1 truncate font-display font-black text-sunset drop-shadow-[5px_5px_0_#000]">
              {winner.name}
            </p>
            <p className="tv-body font-semibold text-cream/80">
              {tragedy.exploded
                ? 'Победил самый скромный запрос 🛡️'
                : 'Победил наибольший капитал ✨'}
            </p>
          </div>
        </div>
      )}
      <div
        className="relative grid w-full gap-[0.8vh]"
        style={{
          gridTemplateColumns: `repeat(${rankCols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rankRows}, auto)`,
          gridAutoFlow: 'column',
        }}
      >
        {ranking.map((r) => {
          const p = byId.get(r.playerId);
          if (!p) return null;
          return (
            <div
              key={r.playerId}
              className="card flex min-w-0 items-center gap-[0.6vw] px-[0.8vw] py-[0.4vh]"
            >
              <CharacterSprite color={p.color} anim="idle" size={rowSprite} className="shrink-0" />
              <span className="tv-note min-w-0 flex-1 truncate font-display font-bold">
                {p.name}
              </span>
              <span className="tv-note shrink-0 font-semibold text-cream/50">
                объявил {declared.get(r.playerId) ?? 0}%
              </span>
              <span className="tv-body shrink-0 font-display font-black text-sunset">
                🤫 {r.request}%{r.effective !== r.request && ` (×2 = ${r.effective}%)`}
              </span>
            </div>
          );
        })}
      </div>
      {tragedy.legacyTransfers && tragedy.legacyTransfers.length > 0 && (
        <p className="tv-body relative font-display font-bold text-grass-light">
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
        className="btn-sunset tv-h2 relative px-[2.5vw] py-[1.2vh]"
        onClick={() => socket.emit('game:reset', () => {})}
      >
        Новый матч 🔄
      </button>
    </>
  );
}

function Intermission({ room }: { room: Room }) {
  const rowSprite = useVhPx(48);
  const ranking = [...room.players].sort((a, b) => b.insights - a.insights);
  const rankCols = ranking.length > 5 ? 2 : 1;
  const rankRows = Math.ceil(ranking.length / rankCols);
  return (
    <>
      <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Перерыв 🌙
      </h1>
      <div
        className="grid w-full gap-[1vh]"
        style={{
          gridTemplateColumns: `repeat(${rankCols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rankRows}, auto)`,
          gridAutoFlow: 'column',
        }}
      >
        {ranking.map((p, i) => (
          <div
            key={p.id}
            className="card flex min-w-0 items-center gap-[0.6vw] px-[0.8vw] py-[0.6vh]"
          >
            <span className="tv-h2 w-12 shrink-0 text-center font-display font-black text-grass-light">
              {i === 0 ? '🏆' : i + 1}
            </span>
            <CharacterSprite color={p.color} anim="idle" size={rowSprite} className="shrink-0" />
            <span className="tv-body min-w-0 flex-1 truncate font-display font-bold">
              {p.name}
            </span>
            {p.score > 0 && (
              <span className="tv-note shrink-0 font-bold text-grass-light">+{p.score}</span>
            )}
            <span className="tv-h2 shrink-0 font-display font-black text-sunset">
              {p.insights} ✨
            </span>
          </div>
        ))}
      </div>
      <div className="flex gap-6">
        <button
          className="btn-grass tv-h2 px-[2vw] py-[1.2vh]"
          onClick={() => socket.emit('game:next', () => {})}
        >
          Следующий раунд ▶
        </button>
        <button
          className="btn-sunset tv-h2 px-[2vw] py-[1.2vh]"
          onClick={() => socket.emit('game:reset', () => {})}
        >
          В лобби 🏡
        </button>
      </div>
    </>
  );
}
