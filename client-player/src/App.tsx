import { useEffect, useRef, useState } from 'react';
import type { ArtifactId, PdChoice, Player, Room } from '@party-game/shared';
import {
  ANSWER_MAX_LENGTH,
  ARTIFACTS,
  PLAYER_NAME_MAX_LENGTH,
  ROOM_CODE_LENGTH,
  potParamsForN,
} from '@party-game/shared';
import { socket } from './lib/socket';
import { useRoomSync } from './lib/sync';
import {
  clearPlayerSession,
  clearSavedJoin,
  loadPlayerSession,
  savePlayerSession,
} from './lib/playerSession';
import { haptic } from './lib/haptics';
import { useServerOffset, useRemainingMs, HostAwayContext } from './lib/time';
import { HostAwayOverlay } from './components/HostAwayOverlay';
import { TactileButton } from './components/TactileButton';
import { CodeInput } from './components/CodeInput';
import { WhoInRoomVote, WhoWaiting, WhoInRoomResult } from './components/WhoInRoomVote';
import {
  PdChoiceScreen,
  PdWaiting,
  PdIntermissionResult,
  PdFinalResult,
} from './components/PrisonersDilemmaChoice';
import { FakeArtistDrawScreen, FakeArtistDrawWaiting } from './components/DrawingCanvas';
import {
  FakeArtistGalleryWait,
  FakeArtistVote,
  FakeArtistVoteWaiting,
  FakeArtistResult,
} from './components/FakeArtistVote';
import {
  DictatorDistribution,
  DictatorWaiting,
  ProfitDictatorWait,
} from './components/DictatorDistribution';
import {
  ProfitProposalWait,
  ProfitSharingVote,
  ProfitVoteWaiting,
  ProfitResult,
} from './components/ProfitSharingVote';
import { playBetray, playCooperate } from './lib/sounds';

export default function App() {
  const [room, setRoom] = useState<Room | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answeredRound, setAnsweredRound] = useState<number | null>(null);
  const [myAnswer, setMyAnswer] = useState('');
  const [bidRound, setBidRound] = useState<number | null>(null);
  const [myBid, setMyBid] = useState(0);
  const [declaredRound, setDeclaredRound] = useState<number | null>(null);
  const [myDeclaration, setMyDeclaration] = useState(0);
  const [requestedRound, setRequestedRound] = useState<number | null>(null);
  const [myRequest, setMyRequest] = useState(0);
  const [peekResult, setPeekResult] = useState<{ name: string; request: number | null } | null>(null);
  const [votedRound, setVotedRound] = useState<number | null>(null);
  const [myVoteName, setMyVoteName] = useState('');
  const [pdChosenKey, setPdChosenKey] = useState<string | null>(null);
  const [myPdChoice, setMyPdChoice] = useState<PdChoice>('cooperate');
  const [drawnRound, setDrawnRound] = useState<number | null>(null);
  const [faVotedRound, setFaVotedRound] = useState<number | null>(null);
  const [myFaNumber, setMyFaNumber] = useState(0);
  const [proposedRound, setProposedRound] = useState<number | null>(null);
  const [profitVotedRound, setProfitVotedRound] = useState<number | null>(null);
  const [myProfitVote, setMyProfitVote] = useState(false);
  const offset = useServerOffset();

  const phase = room?.game.phase;
  useEffect(() => {
    if (phase === 'lobby') {
      setAnsweredRound(null);
      setBidRound(null);
      setDeclaredRound(null);
      setRequestedRound(null);
      setVotedRound(null);
      setPdChosenKey(null);
      setDrawnRound(null);
      setFaVotedRound(null);
      setMyFaNumber(0);
      setProposedRound(null);
      setProfitVotedRound(null);
      setMyProfitVote(false);
      setMyAnswer('');
      setMyBid(0);
      setMyDeclaration(0);
      setMyRequest(0);
      setMyVoteName('');
      setPeekResult(null);
    }
  }, [phase]);

  const resetSync = useRoomSync(
    setRoom,
    (id) => {
      setPlayerId(id);
      setError(null);
    },
    () => {
      setRoom(null);
      setPlayerId(null);
    },
  );

  useEffect(() => {
    const onClosed = () => {
      setRoom(null);
      setPlayerId(null);
      setAnsweredRound(null);
      setBidRound(null);
      setError('Ведущий закрыл комнату 🌙');
      haptic([60, 40, 60]);
    };
    socket.on('room:closed', onClosed);
    return () => {
      socket.off('room:closed', onClosed);
    };
  }, []);

  const me = room?.players.find((p) => p.id === playerId) ?? null;

  const leave = () => {
    socket.emit('room:leave');
    // До unmount JoinScreen: иначе форма снова прочитает dvorik:code/name.
    clearSavedJoin();
    resetSync();
    setRoom(null);
    setPlayerId(null);
    setAnsweredRound(null);
    setBidRound(null);
  };

  const submitAnswer = (answer: string) => {
    socket.emit('focal:answer', { answer }, (res) => {
      if (res.ok && room) {
        setMyAnswer(answer);
        setAnsweredRound(room.game.round);
        setError(null);
        haptic([30, 40, 30]);
      } else {
        setError(res.error ?? 'Не удалось отправить ответ');
        haptic([80, 50, 80]);
      }
    });
  };

  const submitBid = (bid: number) => {
    socket.emit('auction:bid', { bid }, (res) => {
      if (res.ok && room) {
        setMyBid(bid);
        setBidRound(room.game.round);
        setError(null);
        haptic([40, 60, 40]);
      } else {
        setError(res.error ?? 'Не удалось сделать ставку');
        haptic([80, 50, 80]);
      }
    });
  };

  const submitVote = (target: Player) => {
    socket.emit('who:vote', { targetId: target.id }, (res) => {
      if (res.ok && room) {
        setMyVoteName(target.name);
        setVotedRound(room.game.round);
        setError(null);
        haptic([30, 40, 30]);
      } else {
        setError(res.error ?? 'Не удалось проголосовать');
        haptic([80, 50, 80]);
      }
    });
  };

  const submitPdChoice = (choice: PdChoice) => {
    socket.emit('pd:choose', { choice }, (res) => {
      if (res.ok && room && room.game.pd) {
        setMyPdChoice(choice);
        setPdChosenKey(`${room.game.round}:${room.game.pd.subround}`);
        setError(null);
        if (choice === 'betray') {
          haptic([60, 40, 60]);
          playBetray();
        } else {
          haptic([20, 30, 20]);
          playCooperate();
        }
      } else {
        setError(res.error ?? 'Не удалось сделать выбор');
        haptic([80, 50, 80]);
      }
    });
  };

  const submitDrawing = (image: string) => {
    socket.emit('fakeartist:draw', { image }, (res) => {
      if (res.ok && room) {
        setDrawnRound(room.game.round);
        setError(null);
        haptic([30, 40, 30]);
      } else {
        setError(res.error ?? 'Не удалось отправить рисунок');
        haptic([80, 50, 80]);
      }
    });
  };

  const submitFaVote = (number: number) => {
    socket.emit('fakeartist:vote', { number }, (res) => {
      if (res.ok && room) {
        setMyFaNumber(number);
        setFaVotedRound(room.game.round);
        setError(null);
        haptic([30, 40, 30]);
      } else {
        setError(res.error ?? 'Не удалось проголосовать');
        haptic([80, 50, 80]);
      }
    });
  };

  const submitProposal = (shares: { playerId: string; amount: number }[]) => {
    socket.emit('profit:propose', { shares }, (res) => {
      if (res.ok && room) {
        setProposedRound(room.game.round);
        setError(null);
        haptic([30, 40, 30]);
      } else {
        setError(res.error ?? 'Не удалось отправить предложение');
        haptic([80, 50, 80]);
      }
    });
  };

  const submitProfitVote = (accept: boolean) => {
    socket.emit('profit:vote', { accept }, (res) => {
      if (res.ok && room) {
        setMyProfitVote(accept);
        setProfitVotedRound(room.game.round);
        setError(null);
        haptic(accept ? [20, 30, 20] : [60, 40, 60]);
      } else {
        setError(res.error ?? 'Не удалось проголосовать');
        haptic([80, 50, 80]);
      }
    });
  };

  const submitDeclaration = (share: number) => {
    socket.emit('tragedy:declare', { share }, (res) => {
      if (res.ok && room) {
        setMyDeclaration(share);
        setDeclaredRound(room.game.round);
        setError(null);
        haptic([30, 40, 30]);
      } else {
        setError(res.error ?? 'Не удалось объявить долю');
        haptic([80, 50, 80]);
      }
    });
  };

  const submitRequest = (share: number) => {
    socket.emit('tragedy:request', { share }, (res) => {
      if (res.ok && room) {
        setMyRequest(share);
        setRequestedRound(room.game.round);
        setError(null);
        haptic([30, 40, 30]);
      } else {
        setError(res.error ?? 'Не удалось отправить запрос');
        haptic([80, 50, 80]);
      }
    });
  };

  const peek = (target: Player) => {
    socket.emit('tragedy:peek', { targetId: target.id }, (res) => {
      if (res.ok) {
        setPeekResult({ name: target.name, request: res.peekRequest ?? null });
        haptic([20, 30, 20]);
      } else {
        setError(res.error ?? 'Взгляд не удался');
        haptic([80, 50, 80]);
      }
    });
  };

  const hostAway = room?.hostConnected === false;

  return (
    <HostAwayContext.Provider value={hostAway}>
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-6 px-5 py-8">
        {!room || !me ? (
          <JoinScreen
            error={error}
            onJoined={(id) => {
              setPlayerId(id);
              setError(null);
              haptic([30, 40, 30]);
            }}
            onError={setError}
          />
        ) : room.game.phase === 'act1_focal' ? (
          answeredRound === room.game.round ? (
            <WaitingScreen room={room} myAnswer={myAnswer} />
          ) : (
            <AnswerScreen
              room={room}
              error={error}
              offset={offset}
              onSubmit={submitAnswer}
            />
          )
        ) : room.game.phase === 'who_vote' ? (
          votedRound === room.game.round ? (
            <WhoWaiting room={room} targetName={myVoteName} />
          ) : (
            <WhoInRoomVote room={room} meId={me.id} offset={offset} onVote={submitVote} />
          )
        ) : room.game.phase === 'who_reveal' ? (
          <WhoInRoomResult room={room} meId={me.id} />
        ) : room.game.phase === 'pd_subround1' || room.game.phase === 'pd_subround2' ? (
          pdChosenKey === `${room.game.round}:${room.game.pd?.subround}` ? (
            <PdWaiting room={room} choice={myPdChoice} />
          ) : (
            <PdChoiceScreen room={room} offset={offset} onChoose={submitPdChoice} />
          )
        ) : room.game.phase === 'pd_intermission' ? (
          <PdIntermissionResult room={room} meId={me.id} offset={offset} />
        ) : room.game.phase === 'pd_reveal' ? (
          <PdFinalResult room={room} meId={me.id} />
        ) : room.game.phase === 'fake_artist_drawing' ? (
          drawnRound === room.game.round ? (
            <FakeArtistDrawWaiting room={room} />
          ) : (
            <FakeArtistDrawScreen room={room} offset={offset} onSubmit={submitDrawing} />
          )
        ) : room.game.phase === 'fake_artist_gallery' ? (
          <FakeArtistGalleryWait room={room} />
        ) : room.game.phase === 'fake_artist_voting' ? (
          faVotedRound === room.game.round ? (
            <FakeArtistVoteWaiting room={room} myNumber={myFaNumber} />
          ) : (
            <FakeArtistVote room={room} offset={offset} onVote={submitFaVote} />
          )
        ) : room.game.phase === 'fake_artist_results' ? (
          <FakeArtistResult room={room} meId={me.id} />
        ) : room.game.phase === 'profit_dictator' ? (
          room.game.profit?.dictatorId === me.id ? (
            proposedRound === room.game.round ? (
              <DictatorWaiting room={room} />
            ) : (
              <DictatorDistribution room={room} offset={offset} onSubmit={submitProposal} />
            )
          ) : (
            <ProfitDictatorWait room={room} offset={offset} />
          )
        ) : room.game.phase === 'profit_proposal' ? (
          <ProfitProposalWait room={room} />
        ) : room.game.phase === 'profit_voting' ? (
          profitVotedRound === room.game.round ? (
            <ProfitVoteWaiting room={room} myVote={myProfitVote} />
          ) : (
            <ProfitSharingVote room={room} offset={offset} onVote={submitProfitVote} />
          )
        ) : room.game.phase === 'profit_results' ? (
          <ProfitResult room={room} meId={me.id} />
        ) : room.game.phase === 'auction' ? (
          bidRound === room.game.round ? (
            <AuctionWaitingScreen room={room} myBid={myBid} />
          ) : (
            <BidScreen
              room={room}
              insights={me.insights}
              error={error}
              offset={offset}
              onBid={submitBid}
            />
          )
        ) : room.game.phase === 'auction_reveal' ? (
          <AuctionResultScreen room={room} me={me} myBid={myBid} />
        ) : room.game.phase === 'tragedy_position' ? (
          <TragedyPositionScreen room={room} offset={offset} />
        ) : room.game.phase === 'act3_tragedy' ? (
          room.game.tragedy?.stage === 'declare' ? (
            declaredRound === room.game.round ||
            room.game.tragedy.myDeclaration !== undefined ? (
              <>
                <ShareWaitingScreen
                  title="Объявление зафиксировано 🔒"
                  emoji="🔒"
                  detail={`Ты объявил ${room.game.tragedy.myDeclaration ?? myDeclaration}% · изменить нельзя`}
                  progress={`Зафиксировали ${room.game.tragedy.declaredCount ?? 0} из ${room.game.tragedy.totalPlayers}`}
                  hint="Скоро котёл раскроется на телевизоре 📺"
                />
                {error && (
                  <p className="w-full rounded-2xl border-3 border-black bg-sunset-dark/40 px-4 py-3 text-center font-semibold">
                    {error}
                  </p>
                )}
              </>
            ) : (
              <DeclareScreen
                room={room}
                me={me}
                error={error}
                offset={offset}
                onSubmit={submitDeclaration}
              />
            )
          ) : room.game.tragedy?.stage === 'reveal' ? (
            <TragedyPotRevealScreen room={room} me={me} offset={offset} />
          ) : requestedRound === room.game.round ? (
            <>
              <ShareWaitingScreen
                title="Запрос отправлен! 🤫"
                emoji="🍲"
                detail={`Твой тайный запрос: ${myRequest}%`}
                progress={`Котел наполняется… ${room.game.tragedy?.requestsCount ?? 0} из ${room.game.tragedy?.totalPlayers ?? 0}`}
                hint="Переполните котел — победит самый скромный 💥"
              />
              {me.artifact === 'pot_pulse' && room.game.tragedy?.requestSum !== undefined && (
                <PotPulseCard sum={room.game.tragedy.requestSum} />
              )}
            </>
          ) : (
            <RequestScreen
              room={room}
              me={me}
              myDeclaration={myDeclaration}
              error={error}
              offset={offset}
              peekResult={peekResult}
              onPeek={peek}
              onSubmit={submitRequest}
            />
          )
        ) : room.game.phase === 'results' ? (
          <TragedyResultScreen room={room} me={me} myRequest={myRequest} />
        ) : room.game.phase === 'reveal' ? (
          <RevealScreen room={room} meId={me.id} />
        ) : room.game.phase === 'intermission' ? (
          <IntermissionScreen room={room} me={me} onLeave={leave} />
        ) : (
          <LobbyScreen room={room} me={me} onLeave={leave} />
        )}
      </main>
      {hostAway && room && (
        <HostAwayOverlay graceEndsAt={room.hostGraceEndsAt ?? null} offset={offset} />
      )}
    </HostAwayContext.Provider>
  );
}

function JoinScreen({
  error,
  onJoined,
  onError,
}: {
  error: string | null;
  onJoined: (playerId: string) => void;
  onError: (message: string | null) => void;
}) {
  const [code, setCode] = useState(() => {
    const fromUrl = new URLSearchParams(window.location.search)
      .get('room')
      ?.replace(/\D/g, '')
      .slice(0, ROOM_CODE_LENGTH);
    const raw = fromUrl || localStorage.getItem('dvorik:code') || '';
    return raw.padEnd(ROOM_CODE_LENGTH, ' ');
  });
  const [name, setName] = useState(() => localStorage.getItem('dvorik:name') ?? '');
  const [busy, setBusy] = useState(false);
  const joiningRef = useRef(false);

  const codeComplete = /^\d{4}$/.test(code);
  const canJoin = codeComplete && name.trim().length > 0 && !busy;

  const joinAsNew = () => {
    socket.emit('room:join', { code, name }, (res) => {
      joiningRef.current = false;
      setBusy(false);
      if (res.ok && res.playerId) {
        localStorage.setItem('dvorik:code', code);
        localStorage.setItem('dvorik:name', name.trim());
        // playerToken — секрет возврата игрока: только в storage, не в UI и не в логи.
        if (res.playerToken) {
          savePlayerSession({
            code,
            token: res.playerToken,
            name: name.trim(),
            playerId: res.playerId,
          });
        }
        onJoined(res.playerId);
      } else {
        onError(res.error ?? 'Не удалось войти');
        haptic([80, 50, 80]);
      }
    });
  };

  const join = () => {
    if (!codeComplete || !name.trim() || joiningRef.current) return;
    joiningRef.current = true;
    setBusy(true);
    onError(null);
    const session = loadPlayerSession();
    if (session && session.code === code) {
      socket.emit(
        'room:reclaim_player',
        { code: session.code, token: session.token },
        (res) => {
          if (res.ok && res.playerId) {
            joiningRef.current = false;
            setBusy(false);
            onJoined(res.playerId);
            return;
          }
          clearPlayerSession();
          joinAsNew();
        },
      );
      return;
    }
    joinAsNew();
  };

  useEffect(() => {
    if (!codeComplete || !name.trim() || busy) return;
    // Сохранённый токен для этого кода — возврат места делает useRoomSync (reclaim).
    const session = loadPlayerSession();
    if (session && session.code === code) return;
    join();
  }, [code, name]);

  return (
    <>
      <h1 className="text-center font-display text-4xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        Дворик 🏡
      </h1>
      <p className="text-center font-semibold text-cream/70">
        Введи имя и код с экрана телевизора
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-5">
        <label className="mb-1 block text-sm font-bold uppercase tracking-wider text-cream/60">
          Твоё имя
        </label>
        <input
          className="w-full rounded-2xl border-3 border-black bg-wood-dark px-4 py-3 font-body text-xl font-bold text-cream outline-none placeholder:text-cream/20 focus:border-grass-light"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, PLAYER_NAME_MAX_LENGTH))}
          maxLength={PLAYER_NAME_MAX_LENGTH}
          placeholder="Например, Лиса"
          autoComplete="nickname"
          aria-label="Имя игрока"
          onKeyDown={(e) => e.key === 'Enter' && canJoin && join()}
        />
        <label className="mb-2 mt-4 block text-sm font-bold uppercase tracking-wider text-cream/60">
          Код комнаты
        </label>
        <CodeInput value={code} onChange={setCode} />
        <p className="mt-3 text-center text-sm font-semibold text-cream/50">
          {codeComplete
            ? name.trim()
              ? 'Подключаемся…'
              : 'Осталось ввести имя ☝️'
            : '4 цифры с телевизора 📺'}
        </p>
      </div>
      {error && (
        <p className="w-full rounded-2xl border-3 border-black bg-sunset-dark/40 px-4 py-3 text-center font-semibold">
          {error}
        </p>
      )}
      <TactileButton variant="grass" disabled={!canJoin} onClick={join}>
        {busy ? 'Заходим…' : 'Подключиться 🌿'}
      </TactileButton>
    </>
  );
}

function LobbyScreen({
  room,
  me,
  onLeave,
}: {
  room: Room;
  me: { name: string; emoji: string; insights: number; artifact: ArtifactId | null };
  onLeave: () => void;
}) {
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="text-7xl" aria-hidden>
          {me.emoji}
        </span>
        <h1 className="mt-3 font-display text-3xl font-black text-sunset">{me.name}</h1>
        <p className="mt-2 font-semibold text-grass-light">Ты в игре! Комната {room.code}</p>
        <p className="mt-1 font-display text-lg font-bold text-cream/80">
          ✨ {me.insights} Инсайтов
        </p>
        {me.artifact && <ArtifactChip artifact={me.artifact} />}
      </div>
      <p className="text-center text-lg font-semibold text-cream/70">
        Ждём, пока ведущий начнёт игру… Смотри на телевизор 📺
      </p>
      <p className="font-display text-xl font-bold">
        👥 {room.players.filter((p) => p.connected).length}/{room.players.length} во дворике
      </p>
      <TactileButton variant="sunset" onClick={onLeave}>
        Выйти
      </TactileButton>
    </>
  );
}

function AnswerScreen({
  room,
  error,
  offset,
  onSubmit,
}: {
  room: Room;
  error: string | null;
  offset: number;
  onSubmit: (answer: string) => void;
}) {
  const [answer, setAnswer] = useState('');
  const focal = room.game.focal;
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  if (!focal) return null;
  const canSubmit = answer.trim().length > 0;

  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Фокальные точки 🎯
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-5 text-center">
        <h1 className="font-display text-xl font-bold leading-snug">{focal.question}</h1>
        <p
          className={`mt-3 font-display text-4xl font-black ${
            seconds <= 10 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      <input
        className="w-full rounded-2xl border-3 border-black bg-wood-dark px-4 py-4 text-center font-body text-2xl font-bold text-cream outline-none placeholder:text-cream/20 focus:border-sunset"
        value={answer}
        onChange={(e) => setAnswer(e.target.value.slice(0, ANSWER_MAX_LENGTH))}
        maxLength={ANSWER_MAX_LENGTH}
        placeholder="Твой ответ…"
        autoComplete="off"
        aria-label="Ответ на вопрос"
        onKeyDown={(e) => e.key === 'Enter' && canSubmit && onSubmit(answer.trim())}
      />
      {error && (
        <p className="w-full rounded-2xl border-3 border-black bg-sunset-dark/40 px-4 py-3 text-center font-semibold">
          {error}
        </p>
      )}
      <TactileButton
        variant="sunset"
        disabled={!canSubmit}
        onClick={() => canSubmit && onSubmit(answer.trim())}
      >
        Ответить 🎯
      </TactileButton>
      <p className="text-center text-sm font-semibold text-cream/50">
        Ответ тайный — постарайся совпасть с большинством 🤫
      </p>
    </>
  );
}

function WaitingScreen({ room, myAnswer }: { room: Room; myAnswer: string }) {
  const focal = room.game.focal;
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          🤔
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">
          Ответ принят!
        </h1>
        <p className="mt-2 font-semibold text-cream/80">
          Твой ответ: <span className="text-grass-light">«{myAnswer}»</span>
        </p>
      </div>
      <p className="text-center text-lg font-semibold text-cream/80">
        Другие игроки ещё думают
        <span className="dot">.</span>
        <span className="dot">.</span>
        <span className="dot">.</span>
      </p>
      {focal && (
        <p className="font-display text-xl font-bold text-grass-light">
          💬 {focal.answersCount} из {focal.totalPlayers} ответили
        </p>
      )}
      <p className="text-center text-sm font-semibold text-cream/50">
        Раскрытие — одновременно на телевизоре 📺
      </p>
    </>
  );
}

function RevealScreen({ room, meId }: { room: Room; meId: string }) {
  const focal = room.game.focal;
  const me = room.players.find((p) => p.id === meId);
  if (!focal || !focal.groups || !me) return null;
  const myGroup = focal.groups.find((g) => g.playerIds.includes(meId));
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        {myGroup?.majority ? 'Ты в большинстве! 🎯' : 'Раскрытие! 🎴'}
      </h1>
      <div
        className={`card w-full p-6 text-center ${
          myGroup?.majority ? 'bg-grass-dark/50' : ''
        }`}
      >
        <p className="font-semibold text-cream/70">
          {myGroup ? `Твой ответ: «${myGroup.canonical}»` : 'Ты не успел ответить'}
        </p>
        <p className="mt-2 font-display text-6xl font-black text-sunset">
          +{me.score} ✨
        </p>
        <p className="mt-2 font-display text-lg font-bold text-grass-light">
          Всего: {me.insights} Инсайтов
        </p>
      </div>
      <div className="flex w-full flex-col gap-2">
        {focal.groups.map((g, i) => (
          <div
            key={g.canonical + i}
            className={`flex items-center justify-between rounded-2xl border-3 border-black px-4 py-2 font-bold ${
              g.majority ? 'bg-grass-dark/60' : 'bg-wood-light'
            }`}
          >
            <span className="truncate">{g.canonical}</span>
            <span className="ml-3 shrink-0 font-display text-sunset">
              ×{g.count} {g.majority ? '🏆' : ''}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

function ArtifactChip({ artifact }: { artifact: ArtifactId }) {
  const info = ARTIFACTS.find((a) => a.id === artifact);
  if (!info) return null;
  return (
    <p className="mt-2 inline-block rounded-xl border-3 border-black bg-wood-dark px-3 py-1 text-sm font-bold text-sunset-light">
      {info.emoji} {info.name} · только тебе 🤫
    </p>
  );
}

function BidScreen({
  room,
  insights,
  error,
  offset,
  onBid,
}: {
  room: Room;
  insights: number;
  error: string | null;
  offset: number;
  onBid: (bid: number) => void;
}) {
  const [bid, setBid] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);

  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Акт 2 · Аукцион всех платящих 💰
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-5 text-center">
        <h1 className="font-display text-xl font-bold leading-snug">
          Кто рискнет всем ради тайного преимущества?
        </h1>
        <p
          className={`mt-3 font-display text-4xl font-black ${
            seconds <= 5 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      <div className="card w-full p-5">
        <p className="mb-1 text-center text-sm font-bold uppercase tracking-wider text-cream/60">
          Твоя ставка
        </p>
        <p className="text-center font-display text-6xl font-black text-sunset">
          {bid} ✨
        </p>
        <input
          type="range"
          min={0}
          max={insights}
          step={1}
          value={bid}
          onChange={(e) => {
            setBid(Number(e.target.value));
            haptic(8);
          }}
          className="bid-slider mt-4 w-full"
          aria-label="Размер ставки в Инсайтах"
        />
        <div className="mt-1 flex justify-between text-sm font-bold text-cream/50">
          <span>0</span>
          <span>все {insights} ✨</span>
        </div>
        <p className="mt-3 text-center text-sm font-semibold text-sunset-light">
          🔥 Ставка сгорит при любом исходе
        </p>
      </div>
      {error && (
        <p className="w-full rounded-2xl border-3 border-black bg-sunset-dark/40 px-4 py-3 text-center font-semibold">
          {error}
        </p>
      )}
      {confirming ? (
        <div className="card w-full bg-wood-dark p-5 text-center">
          <p className="font-display text-lg font-bold">
            Поставить {bid} ✨ наверняка?
          </p>
          <p className="mt-1 text-sm font-semibold text-cream/60">
            Эти Инсайты сгорят, даже если ты проиграешь
          </p>
          <div className="mt-4 flex gap-3">
            <TactileButton variant="sunset" onClick={() => setConfirming(false)}>
              Отмена
            </TactileButton>
            <TactileButton
              variant="grass"
              onClick={() => {
                setConfirming(false);
                onBid(bid);
              }}
            >
              Подтвердить 🔥
            </TactileButton>
          </div>
        </div>
      ) : (
        <TactileButton variant="sunset" onClick={() => setConfirming(true)}>
          Сделать ставку 💰
        </TactileButton>
      )}
    </>
  );
}

function AuctionWaitingScreen({ room, myBid }: { room: Room; myBid: number }) {
  const auction = room.game.auction;
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          💰
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">
          Ставка принята!
        </h1>
        <p className="mt-2 font-semibold text-cream/80">
          Твоя ставка: <span className="text-sunset-light">{myBid} ✨</span> 🔒
        </p>
      </div>
      <p className="text-center text-lg font-semibold text-cream/80">
        Аукцион идет
        <span className="dot">.</span>
        <span className="dot">.</span>
        <span className="dot">.</span>
      </p>
      {auction && (
        <p className="font-display text-xl font-bold text-grass-light">
          🤐 {auction.bidsCount} из {auction.totalPlayers} сделали ставки
        </p>
      )}
      <p className="text-center text-sm font-semibold text-cream/50">
        Победитель получит запечатанный бокс 📦
      </p>
    </>
  );
}

function AuctionResultScreen({
  room,
  me,
  myBid,
}: {
  room: Room;
  me: { id: string; insights: number; artifact: ArtifactId | null };
  myBid: number;
}) {
  const auction = room.game.auction;
  if (!auction) return null;
  const winner = room.players.find((p) => p.id === auction.winnerId) ?? null;
  const iWon = winner?.id === me.id;
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        {iWon ? 'Бокс твой! 🏆' : 'Аукцион завершён 🔨'}
      </h1>
      {iWon ? (
        <div className="card w-full bg-grass-dark/50 p-6 text-center">
          <span className="text-7xl" aria-hidden>
            📦
          </span>
          <p className="mt-2 font-display text-2xl font-black text-sunset">
            Бокс запечатан
          </p>
          <p className="mt-2 font-semibold text-cream/85">
            Что внутри — узнаешь в начале финала
          </p>
          <p className="mt-3 text-sm font-bold text-grass-light">
            Никому не показывай 🤫
          </p>
        </div>
      ) : (
        <div className="card w-full p-6 text-center">
          {winner ? (
            <p className="font-semibold text-cream/80">
              Бокс достался: {winner.emoji}{' '}
              <span className="font-display font-bold">{winner.name}</span> 📦
            </p>
          ) : (
            <p className="font-semibold text-cream/80">
              Никто не рискнул — бокс остался в тайнике 🌫️
            </p>
          )}
          <p className="mt-3 font-display text-3xl font-black text-sunset-dark">
            {myBid > 0 ? `−${myBid} ✨ сгорело 🔥` : 'Ты не ставил — Инсайты целы'}
          </p>
        </div>
      )}
      <p className="font-display text-xl font-bold text-cream/85">
        Осталось: {me.insights} ✨
      </p>
    </>
  );
}

function TragedyPositionScreen({ room, offset }: { room: Room; offset: number }) {
  const position = room.game.tragedy?.position;
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  const headline = !position
    ? 'Финал начинается'
    : position.role === 'tied'
      ? 'Вы делите первое место'
      : position.role === 'leader'
        ? `Ты впереди на ${position.gap} Инсайтов`
        : `Ты отстаёшь на ${position.gap}`;
  const motivation = !position
    ? null
    : position.role === 'tied'
      ? 'Один неосторожный запрос всё решит.'
      : position.role === 'leader'
        ? position.gap <= 5
          ? 'Отрыв хрупкий — котёл легко взорвать.'
          : position.gap <= 15
            ? 'Не жадничай: финал ещё можно отдать.'
            : 'Финал в твоих руках. Скромный запрос сохранит отрыв.'
        : position.gap <= 5
          ? 'Ещё можно догнать.'
          : position.gap <= 15
            ? 'Рискни или держись — котёл хрупкий.'
            : 'Без риска лидера не достать, но жадность взорвёт котёл.';
  const emoji = !position
    ? '🍲'
    : position.role === 'leader'
      ? '🏆'
      : position.role === 'tied'
        ? '🤝'
        : '💪';
  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Трагедия общин 🍲
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          {emoji}
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">{headline}</h1>
        {motivation && (
          <p className="mt-2 font-semibold text-cream/80">{motivation}</p>
        )}
        <p
          className={`mt-3 font-display text-4xl font-black ${
            seconds <= 5 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      <p className="text-center text-sm font-semibold text-cream/50">
        {position ? 'Это видишь только ты 🤫 · ' : ''}Скоро объявишь свою долю публично 📣
      </p>
    </>
  );
}

function DeclareScreen({
  room,
  me,
  error,
  offset,
  onSubmit,
}: {
  room: Room;
  me: Player;
  error: string | null;
  offset: number;
  onSubmit: (share: number) => void;
}) {
  const [share, setShare] = useState(30);
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Трагедия общин 🍲
      </p>
      {me.artifact && <ArtifactChip artifact={me.artifact} />}
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-5 text-center">
        <h1 className="font-display text-xl font-bold leading-snug">
          Какую долю ты объявишь? 📣
        </h1>
        <p className="mt-2 text-sm font-semibold text-cream/70">
          Котёл = сумма объявлений + запас{' '}
          {Math.round(potParamsForN(room.game.tragedy?.totalPlayers ?? 0).margin * 100)}%
        </p>
        <p
          className={`mt-3 font-display text-4xl font-black ${
            seconds <= 5 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      <div className="card w-full p-5">
        <p className="text-center font-display text-6xl font-black text-grass-light">
          {share}%
        </p>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={share}
          onChange={(e) => {
            setShare(Number(e.target.value));
            haptic(8);
          }}
          className="bid-slider mt-4 w-full"
          aria-label="Публичная доля в процентах"
        />
        <div className="mt-1 flex justify-between text-sm font-bold text-cream/50">
          <span>0%</span>
          <span>100%</span>
        </div>
        <p className="mt-3 text-center text-sm font-semibold text-cream/60">
          Один раз — изменить нельзя 🔒 Значение раскроется со всеми 📺
        </p>
      </div>
      {error && (
        <p className="w-full rounded-2xl border-3 border-black bg-sunset-dark/40 px-4 py-3 text-center font-semibold">
          {error}
        </p>
      )}
      <TactileButton variant="grass" onClick={() => onSubmit(share)}>
        Зафиксировать 🔒
      </TactileButton>
    </>
  );
}

function TragedyPotRevealScreen({
  room,
  me,
  offset,
}: {
  room: Room;
  me: Player;
  offset: number;
}) {
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  const tragedy = room.game.tragedy;
  if (!tragedy) return null;
  const mine = tragedy.declarations.find((d) => d.playerId === me.id);
  const potLabel = Math.round((tragedy.pot ?? 0) * 10) / 10;
  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Котёл раскрыт 🍲
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <p className="font-display text-sm font-bold uppercase tracking-widest text-cream/60">
          Котёл
        </p>
        <p className="mt-1 font-display text-7xl font-black text-sunset">{potLabel}%</p>
        <p
          className={`mt-3 font-display text-3xl font-black ${
            seconds <= 5 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      <div className="card w-full p-5 text-center">
        <p className="font-semibold text-cream/70">Твоё объявление</p>
        <p className="mt-1 font-display text-4xl font-black text-grass-light">
          {mine?.share ?? 0}%
        </p>
        {mine?.defaulted && (
          <p className="mt-1 text-sm font-semibold text-cream/60">
            не успел — подставлена честная доля
          </p>
        )}
      </div>
      <p className="text-center text-sm font-semibold text-cream/50">
        Скоро — тайный запрос 🤫
      </p>
    </>
  );
}

function RequestScreen({
  room,
  me,
  myDeclaration,
  error,
  offset,
  peekResult,
  onPeek,
  onSubmit,
}: {
  room: Room;
  me: Player;
  myDeclaration: number;
  error: string | null;
  offset: number;
  peekResult: { name: string; request: number | null } | null;
  onPeek: (target: Player) => void;
  onSubmit: (share: number) => void;
}) {
  const tragedy = room.game.tragedy;
  const declaredShare =
    tragedy?.declarations.find((d) => d.playerId === me.id)?.share ?? myDeclaration;
  const [share, setShare] = useState(declaredShare);
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  const opponents = room.players.filter((p) => p.id !== me.id && p.connected);
  const pot = tragedy?.pot ?? 0;
  const potLabel = Math.round(pot * 10) / 10;
  const fairShare =
    tragedy && tragedy.totalPlayers > 0 ? Math.floor(pot / tragedy.totalPlayers) : 0;
  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Акт 3 · Тайный запрос 🤫
      </p>
      {me.artifact && <ArtifactChip artifact={me.artifact} />}
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-5 text-center">
        <h1 className="font-display text-lg font-bold leading-snug">
          Ты объявил {declaredShare}%. Сколько запросишь на самом деле?
        </h1>
        <p
          className={`mt-3 font-display text-4xl font-black ${
            seconds <= 5 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      <p className="w-full text-center font-display text-lg font-bold text-grass-light">
        🍲 Котёл: {potLabel}% · честная доля ≈ {fairShare}%
      </p>
      <div className="card w-full p-5">
        <p className="text-center font-display text-6xl font-black text-sunset">{share}%</p>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={share}
          onChange={(e) => {
            setShare(Number(e.target.value));
            haptic(8);
          }}
          className="bid-slider mt-4 w-full"
          aria-label="Тайный запрос в процентах"
        />
        <div className="mt-1 flex justify-between text-sm font-bold text-cream/50">
          <span>0%</span>
          <span>100%</span>
        </div>
        <p className="mt-3 text-center text-sm font-semibold text-cream/60">
          Никто не увидит твой запрос до раскрытия 🔒
        </p>
      </div>
      {me.artifact === 'pot_pulse' && room.game.tragedy?.requestSum !== undefined && (
        <PotPulseCard sum={room.game.tragedy.requestSum} />
      )}
      {me.artifact === 'soul_gaze' && (
        <div className="card w-full bg-wood-dark p-4">
          <p className="font-display text-sm font-bold text-sunset-light">
            👁️ Взгляд в душу — один раз за матч
          </p>
          {peekResult ? (
            <p className="mt-2 font-semibold text-cream/85">
              {peekResult.name}:{' '}
              {peekResult.request === null ? 'ещё не запросил 🌫️' : `${peekResult.request}% 🤫`}
            </p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              {opponents.map((p) => (
                <button
                  key={p.id}
                  className="rounded-xl border-3 border-black bg-wood-light px-3 py-1 font-bold active:translate-y-0.5"
                  onClick={() => onPeek(p)}
                >
                  {p.emoji} {p.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {error && (
        <p className="w-full rounded-2xl border-3 border-black bg-sunset-dark/40 px-4 py-3 text-center font-semibold">
          {error}
        </p>
      )}
      <TactileButton variant="sunset" onClick={() => onSubmit(share)}>
        Запросить тайно 🤫
      </TactileButton>
    </>
  );
}

function PotPulseCard({ sum }: { sum: number }) {
  return (
    <div className="card w-full bg-wood-dark p-4 text-center">
      <p className="font-display text-sm font-bold text-sunset-light">
        💓 Пульс котла — только тебе 🤫
      </p>
      <p className="mt-1 font-display text-2xl font-black text-grass-light">
        Сумма поданных запросов: {sum}%
      </p>
    </div>
  );
}

function ShareWaitingScreen({
  title,
  emoji,
  detail,
  progress,
  hint,
}: {
  title: string;
  emoji: string;
  detail: string;
  progress: string;
  hint: string;
}) {
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          {emoji}
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">{title}</h1>
        <p className="mt-2 font-semibold text-cream/80">{detail}</p>
      </div>
      <p className="text-center text-lg font-semibold text-cream/80">
        Ждём остальных
        <span className="dot">.</span>
        <span className="dot">.</span>
        <span className="dot">.</span>
      </p>
      <p className="font-display text-lg font-bold text-grass-light">{progress}</p>
      <p className="text-center text-sm font-semibold text-cream/50">{hint}</p>
    </>
  );
}

function TragedyResultScreen({
  room,
  me,
  myRequest,
}: {
  room: Room;
  me: Player;
  myRequest: number;
}) {
  const tragedy = room.game.tragedy;
  if (!tragedy || tragedy.exploded === null) return null;
  const iWon = tragedy.winnerId === me.id;
  const capital = me.insights;
  const myTransfer = tragedy.legacyTransfers?.find((t) => t.toId === me.id);
  const potLabel = Math.round((tragedy.pot ?? tragedy.limit ?? 100) * 10) / 10;
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        {iWon ? 'Победа в матче! 🏆' : tragedy.exploded ? 'Котел взорвался 💥' : 'Котел стабилен ✨'}
      </h1>
      <div className={`card w-full p-6 text-center ${iWon ? 'bg-grass-dark/50' : ''}`}>
        <p className="font-semibold text-cream/70">
          Сумма запросов {tragedy.totalRequests}% · котёл {potLabel}%
        </p>
        <p className="mt-2 font-display text-2xl font-bold">
          Твой запрос: {myRequest}%
          {me.artifact === 'double_request' && ` (×2 = ${myRequest * 2}%)`}
        </p>
        <p className="mt-2 font-display text-xl font-bold text-sunset">
          ✨ {me.insights} Инсайтов · капитал {capital}
        </p>
        {myTransfer && (
          <p className="mt-2 font-semibold text-grass-light">
            🦝 Наследие енота: +{myTransfer.amount} ✨
          </p>
        )}
        {me.artifact && <ArtifactChip artifact={me.artifact} />}
      </div>
      <p className="text-center font-semibold text-cream/70">
        {iWon
          ? tragedy.exploded
            ? 'Скромность спасла тебя при взрыве 🛡️'
            : 'Твой капитал оказался больше всех ✨'
          : 'Ведущий объявит победителя на телевизоре 📺'}
      </p>
    </>
  );
}

function IntermissionScreen({
  room,
  me,
  onLeave,
}: {
  room: Room;
  me: { id: string; insights: number; artifact: ArtifactId | null };
  onLeave: () => void;
}) {
  const ranking = [...room.players].sort((a, b) => b.insights - a.insights);
  const place = ranking.findIndex((p) => p.id === me.id) + 1;
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        Перерыв 🌙
      </h1>
      <div className="card w-full p-6 text-center">
        <p className="font-semibold text-cream/70">Твоё место</p>
        <p className="font-display text-7xl font-black text-grass-light">#{place}</p>
        <p className="mt-2 font-display text-xl font-bold">✨ {me.insights} Инсайтов</p>
        {me.artifact && <ArtifactChip artifact={me.artifact} />}
      </div>
      <p className="text-center font-semibold text-cream/70">
        Ждём следующий раунд на телевизоре 📺
      </p>
      <TactileButton variant="sunset" onClick={onLeave}>
        Выйти
      </TactileButton>
    </>
  );
}
