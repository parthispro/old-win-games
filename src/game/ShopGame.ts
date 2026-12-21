import { assets } from '../core/assets';
import { sound } from '../core/audio';
import { MoviePlayer } from '../core/movie';
import { clearSavedGame, recordGameResult, saveGameProgress } from '../core/storage';
import type { Difficulty, SavedGameEnvelope, ShopManifest, ShopTemplate } from '../types/purble';
import type { GameScene, SceneContext } from './SceneTypes';

export interface ShopSavedState {
  templateId: number;
  secret: Partial<Record<FeatureSlot, ColorName>>;
  secretVariants: Partial<Record<FeatureSlot, number>>;
  shelfVariants: Record<string, number>;
  currentGuess: Partial<Record<FeatureSlot, { color: ColorName; variant: number }>>;
  tags: Record<string, TagState>;
  lockedCorrect: Partial<Record<FeatureSlot, ColorName>>;
  history: GuessRecord[];
  lastRcrf: number | null;
  lastRcwf: number | null;
  hintsUsed: number;
}

type FeatureSlot = 'Eye' | 'Nose' | 'Mouth' | 'Hair' | 'Accessory';
type ColorName = 'Red' | 'Purple' | 'Yellow' | 'Blue' | 'Green';
type TagState = 0 | 1 | 2; // 0=none, 1=green check, 2=red x

interface ShelfButtonHit {
  slot: FeatureSlot;
  color: ColorName;
  variant: number;
  cabinetKey: string; // e.g. RedEye1
  templateKey: string; // e.g. RedEye1 or RedExtras1
  btnX: number;
  btnY: number;
  btnW: number;
  btnH: number;
  cbX: number;
  cbY: number;
}

interface GuessRecord {
  selections: Partial<Record<FeatureSlot, { color: ColorName; variant: number }>>;
  rcrf: number;
  rcwf: number;
}

const ALL_COLORS: ColorName[] = ['Red', 'Purple', 'Yellow', 'Blue', 'Green'];
const SLOT_ORDER: FeatureSlot[] = ['Accessory', 'Mouth', 'Nose', 'Eye', 'Hair'];

export class ShopGame implements GameScene {
  private ctx: SceneContext;
  private data: ShopManifest;
  private difficulty: Difficulty;

  private activeSlots: FeatureSlot[] = [];
  private activeColors: ColorName[] = [];
  private maxGuesses = 0;

  private template!: ShopTemplate;
  private shelfButtons: ShelfButtonHit[] = [];
  private secret: Partial<Record<FeatureSlot, ColorName>> = {};
  private secretVariants: Partial<Record<FeatureSlot, number>> = {};

  private currentGuess: Partial<Record<FeatureSlot, { color: ColorName; variant: number }>> = {};
  private tags: Record<string, TagState> = {};
  private lockedCorrect: Partial<Record<FeatureSlot, ColorName>> = {};

  private history: GuessRecord[] = [];
  private historyOffset = 0;
  private lastRcrf: number | null = null;
  private lastRcwf: number | null = null;
  private hintsUsed = 0;

  private phase: 'playing' | 'won' | 'lost' = 'playing';
  private curtainFrame = 0;
  private inflateTimer = 0;
  private inflateSlot: FeatureSlot | null = null;
  private idleTime = 0;
  private winMovie: MoviePlayer;

  private hoveredKey: string | null = null;
  private pressedKey: string | null = null;
  private bgCache: HTMLCanvasElement;

  constructor(
    ctx: SceneContext,
    data: ShopManifest,
    difficulty: Difficulty,
    saved?: SavedGameEnvelope<ShopSavedState> | null
  ) {
    this.ctx = ctx;
    this.data = data;
    this.difficulty = difficulty;
    this.winMovie = new MoviePlayer(data.winMovie, data.sprites, true);
    this.bgCache = document.createElement('canvas');
    this.bgCache.width = 1600;
    this.bgCache.height = 992;
    this.ctx.setToolbar({ canNewGame: true, canHint: true, gameId: 'shop' });
    sound.preload(['UI_BUTTON', 'UI_SELECT', 'BAD_MOVE', 'BAP_INTRO', 'BAP_FACE_INFLATE', 'BAP_WIN_GAME', 'LOSE_GAME']);
    if (saved?.state) {
      this.restoreFromSaved(saved.state);
    } else {
      this.startNewGame();
    }
  }

  saveProgress(): void {
    if (this.phase !== 'playing') return;
    if (
      this.history.length === 0 &&
      Object.keys(this.currentGuess).length === 0 &&
      Object.keys(this.tags).length === 0 &&
      this.hintsUsed === 0
    ) {
      return;
    }
    const shelfVariants: Record<string, number> = {};
    for (const b of this.shelfButtons) {
      shelfVariants[`${b.color}${b.slot}`] = b.variant;
    }
    const state: ShopSavedState = {
      templateId: this.template.id,
      secret: this.secret,
      secretVariants: this.secretVariants,
      shelfVariants,
      currentGuess: this.currentGuess,
      tags: this.tags,
      lockedCorrect: this.lockedCorrect,
      history: this.history,
      lastRcrf: this.lastRcrf,
      lastRcwf: this.lastRcwf,
      hintsUsed: this.hintsUsed,
    };
    const gTxt = this.maxGuesses > 0 ? `${this.history.length}/${this.maxGuesses}` : `${this.history.length}`;
    saveGameProgress('shop', this.difficulty, `Guesses: ${gTxt}`, state);
  }

  private setupDifficultyAndShelves(shelfVariants?: Record<string, number>): void {
    if (this.difficulty === 'beginner') {
      this.activeSlots = ['Eye', 'Nose', 'Mouth'];
      this.activeColors = ALL_COLORS.slice(0, 3);
      this.maxGuesses = 0;
    } else if (this.difficulty === 'intermediate') {
      this.activeSlots = ['Hair', 'Eye', 'Nose', 'Mouth'];
      this.activeColors = ALL_COLORS.slice(0, 4);
      this.maxGuesses = this.data.constants.MaxGuessesINT || 7;
    } else {
      this.activeSlots = ['Hair', 'Eye', 'Nose', 'Mouth', 'Accessory'];
      this.activeColors = ALL_COLORS.slice(0, 5);
      this.maxGuesses = this.data.constants.MaxGuessesADV || 13;
    }

    this.shelfButtons = [];
    const diffSuffix =
      this.difficulty === 'beginner'
        ? 'Beginner'
        : this.difficulty === 'intermediate'
          ? 'Intermediate'
          : 'Advanced';

    for (const slot of this.activeSlots) {
      if (!shelfVariants) {
        const col = this.activeColors[Math.floor(Math.random() * this.activeColors.length)];
        this.secret[slot] = col;
        this.secretVariants[slot] = 1 + Math.floor(Math.random() * 3);
      }

      const shelfName = `Shelf${slot}${diffSuffix}`;
      const shelf = this.data.cabinet.shelves.find((s) => s.name === shelfName);
      if (!shelf) continue;

      for (const color of this.activeColors) {
        const variant = shelfVariants
          ? (shelfVariants[`${color}${slot}`] ?? 1)
          : color === this.secret[slot]
            ? this.secretVariants[slot]!
            : 1 + Math.floor(Math.random() * 3);
        const cabKey = `${color}${slot}${variant}`;
        const tmplSlot = slot === 'Accessory' ? 'Extras' : slot;
        const tmplKey = this.resolveTemplateKey(`${color}${tmplSlot}${variant}`);
        const itemX = shelf.items[cabKey] ?? 0;
        const btnMeta = this.data.cabinet.buttons[cabKey];
        if (!btnMeta) continue;
        const btnSp = this.data.sprites[btnMeta.button];
        const bw = btnSp?.w ?? 45;
        const bh = btnSp?.h ?? 40;
        const bx = shelf.x + itemX + btnMeta.x;
        const by = shelf.y + shelf.itemsY + btnMeta.y;
        this.shelfButtons.push({
          slot,
          color,
          variant,
          cabinetKey: cabKey,
          templateKey: tmplKey,
          btnX: bx,
          btnY: by,
          btnW: bw,
          btnH: bh,
          cbX: shelf.x + itemX + btnMeta.cbx,
          cbY: shelf.y + shelf.itemsY + btnMeta.cby,
        });
      }
    }
  }

  private restoreFromSaved(st: ShopSavedState): void {
    this.template = this.data.templates.find((t) => t.id === st.templateId) ?? this.data.templates[0];
    this.secret = st.secret;
    this.secretVariants = st.secretVariants;
    this.currentGuess = st.currentGuess;
    this.tags = st.tags;
    this.lockedCorrect = st.lockedCorrect;
    this.history = st.history;
    this.historyOffset = Math.max(0, this.history.length - 6);
    this.lastRcrf = st.lastRcrf;
    this.lastRcwf = st.lastRcwf;
    this.hintsUsed = st.hintsUsed;
    this.phase = 'playing';
    this.curtainFrame = 0;
    this.inflateTimer = 0;
    this.inflateSlot = null;
    this.idleTime = 0;
    this.setupDifficultyAndShelves(st.shelfVariants);
    this.rebuildStaticCache();
    this.updateStatus();
  }

  newGame(): void {
    this.startNewGame();
  }

  onOptionsChanged(): void {
    this.difficulty = this.ctx.options.difficulties.shop;
  }

  private startNewGame(): void {
    clearSavedGame('shop');
    this.difficulty = this.ctx.options.difficulties.shop;
    this.template = this.data.templates[Math.floor(Math.random() * this.data.templates.length)];
    this.currentGuess = {};
    this.tags = {};
    this.lockedCorrect = {};
    this.history = [];
    this.historyOffset = 0;
    this.lastRcrf = null;
    this.lastRcwf = null;
    this.hintsUsed = 0;
    this.phase = 'playing';
    this.curtainFrame = 0;
    this.inflateTimer = 0;
    this.inflateSlot = null;
    this.idleTime = 0;
    this.secret = {};
    this.secretVariants = {};
    this.setupDifficultyAndShelves();

    sound.play('BAP_INTRO');
    this.rebuildStaticCache();
    this.updateStatus();
    const startTipKey =
      this.difficulty === 'beginner' ? 'GameStartBEG' : this.difficulty === 'intermediate' ? 'GameStartINT' : 'GameStartADV';
    const t = this.data.tips[startTipKey];
    if (t) this.ctx.showTip(t.title, t.msg, false, 7);
  }

  private rebuildStaticCache(): void {
    const bctx = this.bgCache.getContext('2d', { alpha: false })!;
    bctx.setTransform(2, 0, 0, 2, 0, 0);
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = 'high';
    const sp = this.data.sprites;
    assets.drawBg(bctx, 'shop_bg', 0, 0, 800, 496);
    assets.drawSprite(bctx, sp, 'UI/BUILDAPURBLE/CURTAIN/SPOTLIGHT.XML', 0, 0, 117, 68);
    assets.drawSprite(bctx, sp, 'UI/BUILDAPURBLE/CURTAIN/SPOTLIGHT2.XML', 0, 0, 515, 26);

    const diffSuffix =
      this.difficulty === 'beginner'
        ? 'Beginner'
        : this.difficulty === 'intermediate'
          ? 'Intermediate'
          : 'Advanced';
    for (const st of this.data.cabinet.stones) {
      if (st.name.endsWith(diffSuffix)) {
        assets.drawSprite(bctx, sp, st.sprite, 0, 0, st.x, st.y);
      }
    }
    for (const sh of this.data.cabinet.shelves) {
      if (sh.name.endsWith(diffSuffix)) {
        assets.drawSprite(bctx, sp, sh.sprite, 0, 0, sh.x, sh.y);
      }
    }
  }

  private resolveTemplateKey(desired: string): string {
    if (this.template.features[desired]) return desired;
    const base = desired.slice(0, -1);
    for (const v of ['1', '2', '3']) {
      if (this.template.features[base + v]) return base + v;
    }
    return desired;
  }

  private updateStatus(): void {
    const gTxt =
      this.maxGuesses > 0
        ? `Guesses: ${this.history.length}/${this.maxGuesses}`
        : `Guesses: ${this.history.length}`;
    this.ctx.setStatus(`${gTxt} • Hints: ${this.hintsUsed}`);
  }

  private showTip(id: string, isError = false, duration = 5): void {
    const t = this.data.tips[id];
    if (t) this.ctx.showTip(t.title, t.msg, isError, duration);
  }

  hint(): void {
    if (this.phase !== 'playing') return;
    // Find a slot not yet locked or not matching secret
    const candidate = this.activeSlots.find((s) => !this.lockedCorrect[s] && this.currentGuess[s]?.color !== this.secret[s]);
    const fallback = this.activeSlots.find((s) => !this.lockedCorrect[s]);
    const slot = candidate ?? fallback;
    if (!slot) {
      sound.play('BAD_MOVE');
      return;
    }

    const trueColor = this.secret[slot]!;
    const btn = this.shelfButtons.find((b) => b.slot === slot && b.color === trueColor);
    if (!btn) return;

    this.hintsUsed += 1;
    this.lockedCorrect[slot] = trueColor;
    this.currentGuess[slot] = { color: trueColor, variant: btn.variant };

    // Mark green check on the right item and red X on others in that row
    for (const b of this.shelfButtons) {
      if (b.slot === slot) {
        this.tags[b.cabinetKey] = b.color === trueColor ? 1 : 2;
      }
    }

    this.inflateSlot = slot;
    this.inflateTimer = 0.35;
    sound.play('BAP_FACE_INFLATE');
    const slotTip = slot === 'Eye' ? 'Eyes' : slot;
    this.showTip(`PosHint${slotTip}${trueColor}`, false, 6);
    this.updateStatus();
  }

  private submitGuess(): void {
    if (this.phase !== 'playing') return;

    // Validate all active slots chosen
    for (const slot of this.activeSlots) {
      if (!this.currentGuess[slot]) {
        sound.play('BAD_MOVE');
        const tipMap: Record<FeatureSlot, string> = {
          Eye: 'MissingEyes',
          Nose: 'MissingNose',
          Mouth: 'MissingMouth',
          Hair: 'MissingHair',
          Accessory: 'MissingAccessory',
        };
        this.showTip(tipMap[slot], true, 4);
        return;
      }
    }

    // Evaluate RCRF & RCWF
    let rcrf = 0;
    const remSecret: Partial<Record<ColorName, number>> = {};
    const remGuess: Partial<Record<ColorName, number>> = {};

    for (const slot of this.activeSlots) {
      const sc = this.secret[slot]!;
      const gc = this.currentGuess[slot]!.color;
      if (sc === gc) {
        rcrf += 1;
      } else {
        remSecret[sc] = (remSecret[sc] ?? 0) + 1;
        remGuess[gc] = (remGuess[gc] ?? 0) + 1;
      }
    }

    let rcwf = 0;
    for (const color of this.activeColors) {
      rcwf += Math.min(remSecret[color] ?? 0, remGuess[color] ?? 0);
    }

    this.lastRcrf = rcrf;
    this.lastRcwf = rcwf;
    this.history.push({
      selections: { ...this.currentGuess },
      rcrf,
      rcwf,
    });
    this.historyOffset = Math.max(0, this.history.length - 6);
    sound.play('UI_BUTTON');
    this.updateStatus();

    if (rcrf === this.activeSlots.length) {
      this.finishGame(true);
      return;
    }

    if (this.maxGuesses > 0 && this.history.length >= this.maxGuesses) {
      this.finishGame(false);
      return;
    }

    if (this.history.length === 1) {
      this.showTip(this.difficulty === 'advanced' ? 'ColorCountTipADV' : 'ColorCountTip', false, 6);
    }
    this.saveProgress();
  }

  private finishGame(won: boolean): void {
    clearSavedGame('shop');
    this.phase = won ? 'won' : 'lost';
    if (won) {
      sound.play('BAP_WIN_GAME');
      sound.play('BAP_CURTAIN_WIN_OPEN');
      this.winMovie.reset(this.data.winMovie, true);
    } else {
      sound.play('LOSE_GAME');
      sound.play('BAP_CURTAIN_WIN_OPEN');
    }

    const totalAttempts = this.history.length + this.hintsUsed;
    const basePts = this.difficulty === 'beginner' ? 100 : this.difficulty === 'intermediate' ? 250 : 500;
    const lowBonus = won ? Math.max(0, (14 - totalAttempts) * 45) : 0;
    const finalScore = won ? basePts + lowBonus : 0;

    const stats = recordGameResult('shop', this.difficulty, won, finalScore, this.history.length);
    const cur = stats.shop[this.difficulty];
    const pct = cur.played > 0 ? Math.round((cur.won / cur.played) * 100) : 0;
    const ranks = ['Rank: Junior Detective', 'Rank: Detective', 'Rank: Senior Detective', 'Rank: Champion of Logic', 'Rank: Purble Master'];
    const rank = ranks[Math.min(ranks.length - 1, Math.floor(finalScore / 260))];

    setTimeout(() => {
      if (this.phase !== (won ? 'won' : 'lost')) return;
      this.ctx.modals.showGameEnd({
        won,
        title: won ? 'Purble Shop — You Found the Purble!' : 'Purble Shop — Out of Guesses',
        subtitle: won
          ? 'Congratulations! You deduced the secret Purble!'
          : 'Sorry, you ran out of guesses! Look behind the curtain to see the secret Purble.',
        rows: [
          ['Number of Guesses', String(this.history.length)],
          ['Hints Used', String(this.hintsUsed)],
          ...(won ? [['Low Guess Bonus', String(lowBonus)] as [string, string]] : []),
          ['Final Score', String(finalScore)],
          ['High Score', String(cur.highScore)],
          ['Win Rate', `${pct}% (${cur.won}/${cur.played})`],
        ],
        rank: won ? rank : undefined,
        onPlayAgain: () => this.startNewGame(),
        onMainMenu: () => this.ctx.goTown(),
      });
    }, 950);
  }

  update(dt: number): void {
    this.idleTime += dt;
    if (this.inflateTimer > 0) this.inflateTimer = Math.max(0, this.inflateTimer - dt);
    if (this.phase !== 'playing') {
      if (this.curtainFrame < 7) {
        this.curtainFrame = Math.min(7, this.curtainFrame + dt * 12);
      }
      if (this.phase === 'won') {
        this.winMovie.update(dt);
      }
    }
  }

  private drawPurbleFace(
    g: CanvasRenderingContext2D,
    x: number,
    y: number,
    scale: number,
    selections: Partial<Record<FeatureSlot, { color: ColorName; variant: number }>>,
    mystery = false,
    isMainStage = false
  ): void {
    const sp = this.data.sprites;
    const b = this.template.body;

    g.save();
    g.translate(x, y);
    if (scale !== 1) g.scale(scale, scale);

    if (mystery) {
      assets.drawSprite(g, sp, b.mysterySprite, 0, 0, b.mysteryX, b.mysteryY);
    } else {
      const bx = isMainStage ? b.x + b.stageX : b.x;
      const by = isMainStage ? b.y + b.stageY : b.y;
      assets.drawSprite(g, sp, b.sprite, 0, 0, bx, by);

      for (const slot of SLOT_ORDER) {
        const sel = selections[slot];
        if (!sel) continue;
        const tmplSlot = slot === 'Accessory' ? 'Extras' : slot;
        const key = this.resolveTemplateKey(`${sel.color}${tmplSlot}${sel.variant}`);
        const info = this.template.features[key];
        if (!info) continue;

        let pop = 1;
        if (isMainStage && this.inflateSlot === slot && this.inflateTimer > 0) {
          pop = 1 + 0.14 * Math.sin((this.inflateTimer / 0.35) * Math.PI);
        }
        if (pop !== 1) {
          g.save();
          g.translate(info.x, info.y);
          g.scale(pop, pop);
          assets.drawSprite(g, sp, info.sprite, 0, 0, 0, 0);
          g.restore();
        } else {
          assets.drawSprite(g, sp, info.sprite, 0, 0, info.x, info.y);
        }
      }
    }

    g.restore();
  }

  render(g: CanvasRenderingContext2D): void {
    const sp = this.data.sprites;
    g.drawImage(this.bgCache, 0, 0, 800, 496);

    // Hidden Purble behind curtain (X=97, Y=120, scale=0.42)
    const secretSel: Partial<Record<FeatureSlot, { color: ColorName; variant: number }>> = {};
    for (const s of this.activeSlots) {
      secretSel[s] = { color: this.secret[s]!, variant: this.secretVariants[s] ?? 1 };
    }
    this.drawPurbleFace(g, 97, 120, 0.42, secretSel, this.phase === 'playing', false);

    // Curtain & Rod & Question mark
    assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/CURTAIN/CURTAIN.XML', 0, Math.floor(this.curtainFrame), 65, 75);
    assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/CURTAIN/CURTAINROD.XML', 0, 0, 65, 75);
    if (this.phase === 'playing') {
      const qFrame = Math.floor(this.idleTime * 8) % 24;
      assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/QUESTION_MARK.XML', 0, qFrame, 101, 102);
    }

    // Color Count Widget (X=252, Y=85)
    this.renderColorCount(g);

    // Shelf Feature Buttons & Checkboxes
    for (const b of this.shelfButtons) {
      const btnKey = `feat:${b.cabinetKey}`;
      const isSelected = this.currentGuess[b.slot]?.color === b.color;
      if (isSelected || this.hoveredKey === btnKey) {
        const meta = this.data.cabinet.buttons[b.cabinetKey];
        if (meta?.glow) {
          assets.drawSprite(g, sp, meta.glow, 0, 0, b.btnX - 3, b.btnY - 3, { alpha: isSelected ? 0.85 : 0.45 });
        }
      }
      const animIdx = this.pressedKey === btnKey ? 2 : this.hoveredKey === btnKey ? 1 : 0;
      const btnMeta = this.data.cabinet.buttons[b.cabinetKey];
      assets.drawSprite(g, sp, btnMeta.button, animIdx, 0, b.btnX, b.btnY);

      // Tag checkbox under item
      const cbKey = `cb:${b.cabinetKey}`;
      const tag = this.tags[b.cabinetKey] ?? 0;
      const cbAnim = this.hoveredKey === cbKey ? 1 : 0;
      assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/CABINET/CHECKBOX.XML', cbAnim, 0, b.cbX, b.cbY);
      if (tag === 1) {
        assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/CABINET/GREENCHECK.XML', 0, 0, b.cbX, b.cbY);
      } else if (tag === 2) {
        assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/CABINET/REDX.XML', 0, 0, b.cbX, b.cbY);
      }
    }

    // Guess Purble on Stage (X=129, Y=210)
    this.drawPurbleFace(g, 129, 210, 1, this.currentGuess, false, true);

    // Guess Button (X=310, Y=300)
    const gAnim = this.pressedKey === 'guess' ? 2 : this.hoveredKey === 'guess' ? 1 : 0;
    assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/GUESSSPRITE.XML', gAnim, 0, 310, 300);

    // History Window (6 slots at Y=388)
    const slotXs = [63, 174, 286, 397, 509, 620];
    for (let i = 0; i < 6; i++) {
      const rec = this.history[this.historyOffset + i];
      if (!rec) continue;
      const sx = slotXs[i];
      const sy = 388;
      const heatFrame = Math.min(12, Math.round((rec.rcrf / this.activeSlots.length) * 12));
      assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/HISTORYWINDOW/THERMOMETER.XML', 0, heatFrame, sx + 3, sy - 2);
      this.drawPurbleFace(g, sx + 18, sy + 14, 0.31, rec.selections, false, false);
      assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/GREENNUMBERS.XML', 0, Math.min(5, rec.rcrf), sx + 88, sy + 44, {
        scaleX: 0.65,
        scaleY: 0.65,
      });
      if (this.difficulty === 'advanced') {
        assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/REDNUMBERS.XML', 0, Math.min(5, rec.rcwf), sx + 88, sy + 64, {
          scaleX: 0.65,
          scaleY: 0.65,
        });
      }
    }

    // History scroll arrows
    if (this.historyOffset > 0) {
      assets.drawSprite(
        g,
        sp,
        'UI/BUILDAPURBLE/HISTORYWINDOW/GREENARROWSPRITELEFT.XML',
        this.pressedKey === 'histL' ? 2 : this.hoveredKey === 'histL' ? 1 : 0,
        0,
        36,
        393
      );
    }
    if (this.historyOffset + 6 < this.history.length) {
      assets.drawSprite(
        g,
        sp,
        'UI/BUILDAPURBLE/HISTORYWINDOW/GREENARROWSPRITERIGHT.XML',
        this.pressedKey === 'histR' ? 2 : this.hoveredKey === 'histR' ? 1 : 0,
        0,
        741,
        393
      );
    }

    // Win celebration movie
    if (this.phase === 'won') {
      this.winMovie.draw(g);
    }

    // Return to Main Menu button (top left X=35, Y=-2)
    assets.drawSprite(
      g,
      assets.shared!.sprites,
      'UI/PURBLEPLACE/RETURNTOMAINMENU.XML',
      this.pressedKey === 'menu' ? 2 : this.hoveredKey === 'menu' ? 1 : 0,
      0,
      35,
      -2
    );
  }

  private renderColorCount(g: CanvasRenderingContext2D): void {
    const sp = this.data.sprites;
    const x = 252;
    const y = 85;
    if (this.lastRcrf === null) {
      g.save();
      g.font = '600 12px "Segoe UI", sans-serif';
      g.fillStyle = '#43587a';
      g.textAlign = 'center';
      g.fillText('Make a guess!', x + 78, y + 48);
      g.restore();
      return;
    }

    g.save();
    g.font = '700 11px "Segoe UI", sans-serif';
    if (this.difficulty === 'advanced') {
      assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/GREENNUMBERS.XML', 0, Math.min(5, this.lastRcrf), x + 16, y + 25);
      assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/REDNUMBERS.XML', 0, Math.min(5, this.lastRcwf ?? 0), x + 16, y + 66);
      g.fillStyle = '#247800';
      g.fillText('Right Color', x + 36, y + 22);
      g.fillText('Right Feature', x + 36, y + 35);
      g.fillStyle = '#b80001';
      g.fillText('Right Color', x + 36, y + 63);
      g.fillText('Wrong Feature', x + 36, y + 76);
    } else {
      assets.drawSprite(g, sp, 'UI/BUILDAPURBLE/GREENNUMBERS.XML', 0, Math.min(5, this.lastRcrf), x + 76, y + 26);
      g.fillStyle = '#247800';
      g.textAlign = 'center';
      g.fillText('Right Features', x + 76, y + 58);
    }
    g.restore();
  }

  private hitTest(x: number, y: number): string | null {
    if (x >= 35 && x <= 130 && y >= 0 && y <= 50) return 'menu';
    if (x >= 310 && x <= 398 && y >= 300 && y <= 378) return 'guess';
    if (this.historyOffset > 0 && x >= 36 && x <= 64 && y >= 393 && y <= 468) return 'histL';
    if (this.historyOffset + 6 < this.history.length && x >= 741 && x <= 769 && y >= 393 && y <= 468) return 'histR';

    // Checkboxes first (registered center at cbX, cbY)
    for (const b of this.shelfButtons) {
      if (x >= b.cbX - 16 && x <= b.cbX + 16 && y >= b.cbY - 12 && y <= b.cbY + 12) {
        return `cb:${b.cabinetKey}`;
      }
    }
    for (const b of this.shelfButtons) {
      if (x >= b.btnX && x <= b.btnX + b.btnW && y >= b.btnY && y <= b.btnY + b.btnH) {
        return `feat:${b.cabinetKey}`;
      }
    }
    return null;
  }

  onPointerMove(x: number, y: number): string {
    this.hoveredKey = this.hitTest(x, y);
    return this.hoveredKey ? 'pointer' : 'default';
  }

  onPointerDown(x: number, y: number, button: number): void {
    const hit = this.hitTest(x, y);
    if (button === 2 && hit?.startsWith('feat:')) {
      // Right-click toggles Red X / Green Check tag directly on shelf feature
      const key = hit.slice(5);
      this.toggleTag(key);
      return;
    }
    if (button !== 0) return;
    this.pressedKey = hit;
  }

  onPointerUp(x: number, y: number, button: number): void {
    if (button !== 0) return;
    const hit = this.hitTest(x, y);
    const was = this.pressedKey;
    this.pressedKey = null;
    if (!hit || hit !== was) return;

    if (hit === 'menu') {
      sound.play('UI_BUTTON');
      this.ctx.goTown();
    } else if (hit === 'guess') {
      this.submitGuess();
    } else if (hit === 'histL') {
      sound.play('LEFT_BUTTON');
      this.historyOffset = Math.max(0, this.historyOffset - 1);
    } else if (hit === 'histR') {
      sound.play('RIGHT_BUTTON');
      this.historyOffset = Math.min(Math.max(0, this.history.length - 6), this.historyOffset + 1);
    } else if (hit.startsWith('cb:')) {
      this.toggleTag(hit.slice(3));
    } else if (hit.startsWith('feat:') && this.phase === 'playing') {
      const key = hit.slice(5);
      const b = this.shelfButtons.find((item) => item.cabinetKey === key);
      if (!b) return;
      if (this.lockedCorrect[b.slot] && this.lockedCorrect[b.slot] !== b.color) {
        sound.play('BAD_MOVE');
        const tipSlot = b.slot === 'Eye' ? 'Eyes' : b.slot;
        this.showTip(`RightLockedFeature${tipSlot}`, true, 4);
        return;
      }
      this.currentGuess[b.slot] = { color: b.color, variant: b.variant };
      this.inflateSlot = b.slot;
      this.inflateTimer = 0.35;
      const info = this.template.features[b.templateKey];
      if (info?.sound) sound.playId(info.sound);
      else sound.play('BAP_FACE_INFLATE');
      this.saveProgress();
    }
  }

  private toggleTag(cabinetKey: string): void {
    const cur = this.tags[cabinetKey] ?? 0;
    this.tags[cabinetKey] = ((cur + 1) % 3) as TagState;
    sound.play('UI_SELECT');
    this.saveProgress();
  }

  onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'h' || e.key === 'H') {
      e.preventDefault();
      this.hint();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      this.submitGuess();
    }
  }
}
