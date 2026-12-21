import { assets } from '../core/assets';
import { sound } from '../core/audio';
import { MoviePlayer } from '../core/movie';
import { clearSavedGame, loadSavedGame } from '../core/storage';
import type { MiniGameId } from '../types/purble';
import type { GameScene, SceneContext } from './SceneTypes';

interface HubButton {
  id: 'pairs' | 'cakes' | 'shop' | 'exit';
  label: string;
  sprite: string;
  x: number;
  y: number;
  hitX: number;
  hitY: number;
  hitW: number;
  hitH: number;
}

export class TownHub implements GameScene {
  private ctx: SceneContext;
  private clouds: MoviePlayer;
  private hovered: string | null = null;
  private pressed: string | null = null;
  private fgCache: HTMLCanvasElement;

  private buttons: HubButton[] = [
    {
      id: 'exit',
      label: 'Exit to Game Picker',
      sprite: 'UI/PURBLEPLACE/EXITBUTTON.XML',
      x: 4,
      y: 377,
      hitX: 4,
      hitY: 377,
      hitW: 93,
      hitH: 100,
    },
    {
      id: 'pairs',
      label: 'Purble Pairs',
      sprite: 'UI/PURBLEPLACE/PURBLECONCENTRATIONBUTTON.XML',
      x: 2,
      y: 70,
      hitX: 2,
      hitY: 66,
      hitW: 210,
      hitH: 226,
    },
    {
      id: 'cakes',
      label: 'Comfy Cakes',
      sprite: 'UI/PURBLEPLACE/COMFYCAKESBUTTON.XML',
      x: 210,
      y: 153,
      hitX: 214,
      hitY: 150,
      hitW: 244,
      hitH: 256,
    },
    {
      id: 'shop',
      label: 'Purble Shop',
      sprite: 'UI/PURBLEPLACE/BUILDAPURBLEBUTTON.XML',
      x: 491,
      y: 145,
      hitX: 492,
      hitY: 145,
      hitW: 300,
      hitH: 245,
    },
  ];

  constructor(ctx: SceneContext) {
    this.ctx = ctx;
    const shared = assets.shared!;
    this.clouds = new MoviePlayer(shared.clouds, shared.sprites, true);
    this.fgCache = document.createElement('canvas');
    this.fgCache.width = 1600;
    this.fgCache.height = 992;
    const fgCtx = this.fgCache.getContext('2d')!;
    fgCtx.scale(2, 2);
    assets.drawBg(fgCtx, 'purble_fg', 0, 0, 800, 496);
    fgCtx.font = 'bold 38px "Comic Sans MS", "Trebuchet MS", cursive, sans-serif';
    fgCtx.textAlign = 'center';
    fgCtx.textBaseline = 'top';
    fgCtx.fillStyle = 'rgba(164, 118, 164, 0.78)';
    fgCtx.fillText('PURBLE PLACE', 402, 18);
    fgCtx.fillStyle = '#2773ee';
    fgCtx.fillText('PURBLE PLACE', 400, 16);

    this.ctx.setToolbar({ canNewGame: false, canHint: false, gameId: null });
    this.ctx.clearTip();
    this.ctx.setStatus('Town Main Menu');
  }

  update(dt: number): void {
    this.clouds.update(dt);
  }

  render(g: CanvasRenderingContext2D): void {
    const shared = assets.shared!;
    assets.drawBg(g, 'purble_bg', 0, 0, 800, 259);
    // Clouds movie sits in the upper sky behind hills
    this.clouds.draw(g, 0, 0, (y) => 485 - y);
    g.drawImage(this.fgCache, 0, 0, 800, 496);

    for (const b of this.buttons) {
      const animIdx = this.pressed === b.id ? 2 : this.hovered === b.id ? 1 : 0;
      assets.drawSprite(g, shared.sprites, b.sprite, animIdx, 0, b.x, b.y);
    }

    // Subtle label badge on hovered building
    const hovBtn = this.buttons.find((b) => b.id === this.hovered);
    if (hovBtn) {
      const cx = hovBtn.hitX + hovBtn.hitW / 2;
      const ly = Math.min(460, hovBtn.hitY + hovBtn.hitH + 6);
      g.save();
      g.font = '700 14px "Segoe UI", sans-serif';
      const w = g.measureText(hovBtn.label).width + 22;
      const rx = Math.max(10, Math.min(790 - w, cx - w / 2));
      g.fillStyle = 'rgba(15, 36, 74, 0.86)';
      g.strokeStyle = 'rgba(186, 224, 255, 0.8)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.roundRect(rx, ly, w, 26, 13);
      g.fill();
      g.stroke();
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(hovBtn.label, rx + w / 2, ly + 13);
      g.restore();
    }
  }

  private hitTest(x: number, y: number): HubButton | null {
    for (const b of this.buttons) {
      if (x >= b.hitX && x <= b.hitX + b.hitW && y >= b.hitY && y <= b.hitY + b.hitH) {
        return b;
      }
    }
    return null;
  }

  onPointerMove(x: number, y: number): string {
    const hit = this.hitTest(x, y);
    this.hovered = hit?.id ?? null;
    return hit ? 'pointer' : 'default';
  }

  onPointerDown(x: number, y: number, button: number): void {
    if (button !== 0) return;
    const hit = this.hitTest(x, y);
    this.pressed = hit?.id ?? null;
  }

  onPointerUp(x: number, y: number, button: number): void {
    if (button !== 0) return;
    const hit = this.hitTest(x, y);
    const was = this.pressed;
    this.pressed = null;
    if (!hit || (was !== null && hit.id !== was)) return;

    sound.play('UI_BUTTON');
    if (hit.id === 'exit') {
      this.ctx.goHome();
      return;
    }

    const gameId = hit.id as MiniGameId;
    const saved = loadSavedGame(gameId);
    if (saved) {
      if (this.ctx.options.alwaysContinue) {
        this.ctx.openGame(gameId, saved.difficulty, saved);
        return;
      }
      this.ctx.modals.showContinueOrNew(
        gameId,
        saved,
        this.ctx.options.alwaysContinue,
        (always) => {
          this.ctx.setAlwaysContinue(always);
          this.ctx.openGame(gameId, saved.difficulty, saved);
        },
        (always) => {
          this.ctx.setAlwaysContinue(always);
          clearSavedGame(gameId);
          this.ctx.modals.showDifficulty(gameId, this.ctx.options.difficulties[gameId], (diff) => {
            this.ctx.openGame(gameId, diff);
          });
        }
      );
      return;
    }

    this.ctx.modals.showDifficulty(gameId, this.ctx.options.difficulties[gameId], (diff) => {
      this.ctx.openGame(gameId, diff);
    });
  }
}
