import type { GameAnswer, GameAnswerResult, GameExecution, GameType } from '@/data/game-api';

export type LiveGame<T extends GameType> = {
  board: Extract<GameExecution, { type: T }>;
  blocked: boolean;
  feedback: GameAnswerResult | null;
  submit: (answer: GameAnswer) => void;
};
