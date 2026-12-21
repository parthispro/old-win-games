import type { Difficulty, GameOptions, MiniGameId, SavedGameEnvelope } from '../types/purble';
import type { ModalHost } from './ModalManager';

export interface GameScene {
  update(dt: number): void;
  render(ctx: CanvasRenderingContext2D): void;
  onPointerMove(x: number, y: number): string;
  onPointerDown(x: number, y: number, button: number): void;
  onPointerUp(x: number, y: number, button: number): void;
  onKeyDown?(e: KeyboardEvent): void;
  newGame?(): void;
  hint?(): void;
  onOptionsChanged?(): void;
  saveProgress?(): void;
  destroy?(): void;
}

export interface SceneContext {
  options: GameOptions;
  modals: ModalHost;
  showTip(title: string, msg: string, isError?: boolean, durationSec?: number): void;
  clearTip(): void;
  setStatus(text: string): void;
  setToolbar(cfg: { canNewGame: boolean; canHint: boolean; gameId: MiniGameId | null }): void;
  openGame(game: MiniGameId, diff?: Difficulty, saved?: SavedGameEnvelope | null): void;
  setAlwaysContinue(val: boolean): void;
  goTown(): void;
  goHome(): void;
}
