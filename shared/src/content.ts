import questions from '../content/questions.json';
import whoQuestions from '../content/who-in-room-questions.json';
import fakeArtistWords from '../content/fake-artist-words.json';
import hostLines from '../content/host-lines.json';
import type { Artifact, HostLine, Question } from './types';

export const QUESTIONS: readonly Question[] = questions;

export const WHO_QUESTIONS: readonly Question[] = whoQuestions;

export const FAKE_ARTIST_WORDS: readonly string[] = fakeArtistWords;

export const HOST_LINES: readonly HostLine[] = hostLines as readonly HostLine[];

// Пул аукционного бокса (t24u): равновероятный выбор из этих 5 предметов.
export const ARTIFACTS: readonly Artifact[] = [
  {
    id: 'shield_chaos',
    name: 'Щит хаоса',
    emoji: '🛡️',
    description: 'Защита от взрыва котла в финале',
  },
  {
    id: 'soul_gaze',
    name: 'Взгляд в душу',
    emoji: '👁️',
    description: 'Увидеть тайный запрос одного соперника перед финалом',
  },
  {
    id: 'raccoon_legacy',
    name: 'Наследие енота',
    emoji: '🦝',
    description: 'Получить 20% от проигравшего в финале',
  },
  {
    id: 'gold_vein',
    name: 'Золотая жила',
    emoji: '🪙',
    description: '+8 инсайтов в начале финала',
  },
  {
    id: 'pot_pulse',
    name: 'Пульс котла',
    emoji: '💓',
    description: 'Во время тайных запросов видеть живую сумму поданных запросов',
  },
];
