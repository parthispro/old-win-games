import { assets } from '../core/assets';
import { sound } from '../core/audio';
import { MoviePlayer } from '../core/movie';
import { clearSavedGame, recordGameResult, saveGameProgress } from '../core/storage';
import type { CakesManifest, Difficulty, SavedGameEnvelope } from '../types/purble';
import type { GameScene, SceneContext } from './SceneTypes';

export interface CakesSavedState {
  targetOrder: CakeModel;
  slots: BeltSlot[];
  correctCakes: number;
  wrongCakes: number;
  score: number;
  movesMade: number;
  beltTimer: number;
  slideCountSinceSpawn: number;
}

interface CakeModel {
  pan: number; // 0=round, 1=rect, 2=heart
  batters: number[]; // each 0=choc, 1=straw, 2=lemon
  fillings: number[]; // between layers: 0=rasp(10), 1=mint(11), 2=cream(12)
  icing: number | null; // 0=choc, 1=straw, 2=lemon
  decoration: number | null; // 0=heart(6), 1=smiley(7), 2=gumdrop(8), 3=shamrock(9)
  finalTouch: 'none' | 'glaze' | 'sugar';
}

interface BeltSlot {
  hasWax: boolean;
  cake: CakeModel | null;
}

interface ToolHit {
  stationIdx: number;
  type: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

const STATION_TOOL_X = [75, 173, 273, 373, 475, 588];
const STATION_TOOL_Y = [298, 298, 298, 298, 298, 301];
const BELT_SLOT_X = [115, 215, 315, 415, 515, 615];
const BELT_SLOT_Y = 256;

const DECORATION_TYPE_TO_ID: Record<number, number> = { 6: 0, 7: 1, 8: 2, 9: 3 };
const DECORATION_ID_TO_LAYER = [6, 7, 8, 9];

const PAN_NAMES = ['Circle', 'Rectangle', 'Heart'];
const BATTER_NAMES = ['Chocolate', 'Strawberry', 'Lemon'];
const FILLING_NAMES = ['Raspberry', 'Mint', 'Whipped Cream'];
const ICING_NAMES = ['Chocolate', 'Strawberry', 'Lemon'];
const DEC_NAMES = ['Heart', 'Smiley', 'Gumdrop', 'Shamrock'];

export class CakesGame implements GameScene {
  private ctx: SceneContext;
  private data: CakesManifest;
  private difficulty: Difficulty;

  private slots: BeltSlot[] = [];
  private targetOrder!: CakeModel;
  private correctCakes = 0;
  private wrongCakes = 0;
  private cakesNeeded = 5;
  private missedAllowed = 3;
  private score = 0;
  private movesMade = 0;

  private beltTimer = 0;
  private beltInterval = 5.5;
  private slideCountSinceSpawn = 0;
  private spawnEverySlides = 4;
  private oneCakeAtATime = true;
  private beltAnimFrame = 0;
  private beltAnimTimer = 0;

  private machineAnims = [0, 0, 0, 0, 0, 0];
  private boxTimer = 0;
  private trashTimer = 0;
  private redLightTimer = 0;
  private tvGlintTimer = 0;

  private phase: 'playing' | 'won' | 'lost' = 'playing';
  private chef: MoviePlayer;
  private chefState: 'enter' | 'idle' | 'win' | 'lose' = 'enter';

  private toolHits: ToolHit[] = [];
  private hoveredKey: string | null = null;
  private pressedKey: string | null = null;
  private bgCache: HTMLCanvasElement;

  constructor(
    ctx: SceneContext,
    data: CakesManifest,
    difficulty: Difficulty,
    saved?: SavedGameEnvelope<CakesSavedState> | null
  ) {
    this.ctx = ctx;
    this.data = data;
    this.difficulty = difficulty;
    this.chef = new MoviePlayer(data.movies['UI/COMFYCAKES/CHEF/CHEFENTERMOVIE.XML'], data.sprites, false);
    this.bgCache = document.createElement('canvas');
    this.bgCache.width = 1600;
    this.bgCache.height = 992;
    this.buildStaticCache();
    this.buildToolHits();
    this.ctx.setToolbar({ canNewGame: true, canHint: false, gameId: 'cakes' });
    sound.preload([
      'CC_CAKEPANBUTTON',
      'CC_CAKEBATTERBUTTON',
      'CC_CAKEFILLINGBUTTON',
      'CC_FROSTINGBUTTON',
      'CC_DECORATIONBUTTON',
      'CC_FLAME',
      'CC_SUGAR',
      'CC_CONVEYOR',
      'CC_CORRECTCAKE',
      'CC_BADCAKE',
      'CC_CAKEONTV',
    ]);
    if (saved?.state) {
      this.restoreFromSaved(saved.state);
    } else {
      this.startNewGame();
    }
  }

  saveProgress(): void {
    if (this.phase !== 'playing') return;
    if (this.movesMade === 0 && this.correctCakes === 0 && this.wrongCakes === 0) return;
    const state: CakesSavedState = {
      targetOrder: this.targetOrder,
      slots: this.slots,
      correctCakes: this.correctCakes,
      wrongCakes: this.wrongCakes,
      score: this.score,
      movesMade: this.movesMade,
      beltTimer: this.beltTimer,
      slideCountSinceSpawn: this.slideCountSinceSpawn,
    };
    saveGameProgress(
      'cakes',
      this.difficulty,
      `Cakes: ${this.correctCakes}/${this.cakesNeeded} • Score: ${this.score}`,
      state
    );
  }

  private restoreFromSaved(st: CakesSavedState): void {
    const prefix = this.difficulty === 'beginner' ? 'Beginner' : this.difficulty === 'intermediate' ? 'Intermediate' : 'Expert';
    this.cakesNeeded = this.numVar(`${prefix}CakesNeeded`, 5);
    this.missedAllowed = this.numVar(`${prefix}MissedCakesAllowed`, 3);
    this.beltInterval = Math.max(4.5, this.numVar(`${prefix}BeltSlideTime`, 5) + 1.5);
    this.spawnEverySlides = Math.max(3, Math.floor(this.numVar(`${prefix}NumSlidesToAddCake`, 5) / 2) + 1);
    this.oneCakeAtATime = this.difficulty === 'beginner' || this.ctx.options.cakesOneAtATime;

    this.targetOrder = st.targetOrder;
    this.slots = st.slots;
    this.correctCakes = st.correctCakes;
    this.wrongCakes = st.wrongCakes;
    this.score = st.score;
    this.movesMade = st.movesMade;
    this.beltTimer = st.beltTimer;
    this.slideCountSinceSpawn = st.slideCountSinceSpawn;
    this.phase = 'playing';
    this.chefState = 'idle';
    this.chef.reset(this.data.movies['UI/COMFYCAKES/CHEF/CHEFIDLEMOVIE.XML'], true);
    this.updateStatus();
  }

  private buildToolHits(): void {
    this.toolHits = [];
    this.data.tools.forEach((t, stationIdx) => {
      const tx = STATION_TOOL_X[stationIdx];
      const ty = STATION_TOOL_Y[stationIdx];
      for (const b of t.buttons) {
        const bsp = this.data.sprites[b.sprite];
        const w = bsp?.w ?? 50;
        const h = bsp?.h ?? 34;
        this.toolHits.push({
          stationIdx,
          type: b.type,
          x: tx + b.x,
          y: ty + b.y,
          w,
          h,
        });
      }
    });
  }

  newGame(): void {
    this.startNewGame();
  }

  onOptionsChanged(): void {
    this.difficulty = this.ctx.options.difficulties.cakes;
    this.oneCakeAtATime = this.difficulty === 'beginner' || this.ctx.options.cakesOneAtATime;
  }

  private numVar(key: string, fallback: number): number {
    const v = Number(this.data.vars[key]);
    return Number.isFinite(v) ? v : fallback;
  }

  private startNewGame(): void {
    clearSavedGame('cakes');
    this.difficulty = this.ctx.options.difficulties.cakes;
    const prefix = this.difficulty === 'beginner' ? 'Beginner' : this.difficulty === 'intermediate' ? 'Intermediate' : 'Expert';
    this.cakesNeeded = this.numVar(`${prefix}CakesNeeded`, 5);
    this.missedAllowed = this.numVar(`${prefix}MissedCakesAllowed`, 3);
    this.beltInterval = Math.max(4.5, this.numVar(`${prefix}BeltSlideTime`, 5) + 1.5);
    this.spawnEverySlides = Math.max(3, Math.floor(this.numVar(`${prefix}NumSlidesToAddCake`, 5) / 2) + 1);
    this.oneCakeAtATime = this.difficulty === 'beginner' || this.ctx.options.cakesOneAtATime;

    this.correctCakes = 0;
    this.wrongCakes = 0;
    this.score = 0;
    this.movesMade = 0;
    this.beltTimer = 0;
    this.slideCountSinceSpawn = 0;
    this.boxTimer = 0;
    this.trashTimer = 0;
    this.redLightTimer = 0;
    this.phase = 'playing';

    this.slots = Array.from({ length: 6 }, () => ({ hasWax: false, cake: null }));
    this.slots[0].hasWax = true;

    this.chefState = 'enter';
    this.chef.reset(this.data.movies['UI/COMFYCAKES/CHEF/CHEFENTERMOVIE.XML'], false);
    this.generateOrder();
    this.updateStatus();

    const tip = this.data.tips.GameStartFirstA;
    if (tip) this.ctx.showTip(tip.title, tip.msg, false, 7);
  }

  private rand(n: number): number {
    return Math.floor(Math.random() * n);
  }

  private generateOrder(): void {
    const layers = this.difficulty === 'beginner' ? 1 : this.difficulty === 'intermediate' ? 2 : 3;
    const pan = this.rand(3);
    const batters: number[] = [];
    const fillings: number[] = [];
    for (let i = 0; i < layers; i++) {
      batters.push(this.rand(3));
      if (i < layers - 1) fillings.push(this.rand(3));
    }
    const icing = this.rand(3);
    let decoration: number | null = this.rand(4);
    let finalTouch: 'none' | 'glaze' | 'sugar' = 'none';
    if (this.difficulty === 'beginner') {
      if (Math.random() < 0.35) {
        decoration = null;
        finalTouch = Math.random() < 0.5 ? 'glaze' : 'sugar';
      }
    } else {
      finalTouch = Math.random() < 0.38 ? 'glaze' : Math.random() < 0.72 ? 'sugar' : 'none';
    }

    this.targetOrder = { pan, batters, fillings, icing, decoration, finalTouch };
    this.tvGlintTimer = 0.7;
    sound.play('CC_CAKEONTV');
  }

  private updateStatus(): void {
    this.ctx.setStatus(
      `Cakes: ${this.correctCakes}/${this.cakesNeeded} • Mistakes: ${this.wrongCakes}/${this.missedAllowed} • Score: ${this.score}`
    );
  }

  private showTip(id: string, isError = false, duration = 5): void {
    const t = this.data.tips[id];
    if (t) this.ctx.showTip(t.title, t.msg, isError, duration);
  }

  private describeOrder(c: CakeModel): string {
    const parts = [`${PAN_NAMES[c.pan]} Pan`];
    c.batters.forEach((b, i) => {
      parts.push(`L${i + 1}: ${BATTER_NAMES[b]}`);
      if (i < c.fillings.length) parts.push(`Fill: ${FILLING_NAMES[c.fillings[i]]}`);
    });
    if (c.icing !== null) parts.push(`Icing: ${ICING_NAMES[c.icing]}`);
    if (c.decoration !== null) parts.push(`Top: ${DEC_NAMES[c.decoration]}`);
    if (c.finalTouch !== 'none') parts.push(c.finalTouch === 'glaze' ? 'Burnt Glaze' : 'Sugar');
    return parts.join(' • ');
  }

  update(dt: number): void {
    this.chef.update(dt);
    if (this.chef.finished && this.chefState !== 'idle') {
      this.chefState = 'idle';
      this.chef.reset(this.data.movies['UI/COMFYCAKES/CHEF/CHEFIDLEMOVIE.XML'], true);
    }

    for (let i = 0; i < 6; i++) {
      if (this.machineAnims[i] > 0) this.machineAnims[i] = Math.max(0, this.machineAnims[i] - dt);
    }
    if (this.boxTimer > 0) this.boxTimer = Math.max(0, this.boxTimer - dt);
    if (this.trashTimer > 0) this.trashTimer = Math.max(0, this.trashTimer - dt);
    if (this.redLightTimer > 0) this.redLightTimer = Math.max(0, this.redLightTimer - dt);
    if (this.tvGlintTimer > 0) this.tvGlintTimer = Math.max(0, this.tvGlintTimer - dt);

    if (this.beltAnimTimer > 0) {
      this.beltAnimTimer = Math.max(0, this.beltAnimTimer - dt);
      this.beltAnimFrame = Math.floor((1 - this.beltAnimTimer / 0.35) * 10) % 10;
    }

    if (this.phase !== 'playing') return;

    // Gentle conveyor auto-advance (paused in Beginner when player hasn't placed a pan yet so kids/new players aren't rushed before starting)
    const activeCakes = this.slots.some((s) => s.cake !== null);
    if (!this.oneCakeAtATime || activeCakes) {
      this.beltTimer += dt;
      if (this.beltTimer >= this.beltInterval) {
        this.beltTimer = 0;
        this.slideBelt(1);
      }
    }
  }

  private slideBelt(dir: -1 | 1): void {
    if (this.phase !== 'playing') return;
    this.beltAnimTimer = 0.35;
    sound.play('CC_CONVEYOR');
    this.movesMade += 1;

    if (dir === 1) {
      const exiting = this.slots[5];
      if (exiting.cake) {
        this.evaluateCake(exiting.cake);
      }
      for (let i = 5; i >= 1; i--) {
        this.slots[i] = { ...this.slots[i - 1] };
      }
      this.slots[0] = { hasWax: false, cake: null };
      this.slideCountSinceSpawn += 1;
      const hasAny = this.slots.some((s) => s.hasWax || s.cake !== null);
      if (!hasAny || (!this.oneCakeAtATime && this.slideCountSinceSpawn >= this.spawnEverySlides)) {
        this.slots[0].hasWax = true;
        this.slideCountSinceSpawn = 0;
      }
    } else {
      // Shift left (don't drop off left edge if cake is at slot 0)
      if (this.slots[0].cake !== null) {
        sound.play('BAD_MOVE');
        return;
      }
      for (let i = 0; i < 5; i++) {
        this.slots[i] = { ...this.slots[i + 1] };
      }
      this.slots[5] = { hasWax: false, cake: null };
    }
  }

  private cakesMatch(a: CakeModel, b: CakeModel): boolean {
    if (a.pan !== b.pan) return false;
    if (a.batters.length !== b.batters.length) return false;
    for (let i = 0; i < a.batters.length; i++) {
      if (a.batters[i] !== b.batters[i]) return false;
    }
    if (a.fillings.length !== b.fillings.length) return false;
    for (let i = 0; i < a.fillings.length; i++) {
      if (a.fillings[i] !== b.fillings[i]) return false;
    }
    return a.icing === b.icing && a.decoration === b.decoration && a.finalTouch === b.finalTouch;
  }

  private evaluateCake(cake: CakeModel): void {
    const prefix = this.difficulty === 'beginner' ? 'Beginner' : this.difficulty === 'intermediate' ? 'Intermediate' : 'Expert';
    if (this.cakesMatch(cake, this.targetOrder)) {
      this.correctCakes += 1;
      this.score += this.numVar(`${prefix}RightCakePoints`, 50);
      this.boxTimer = 1.4;
      sound.play('CC_CORRECTCAKE');
      this.chefState = 'win';
      this.chef.reset(this.data.movies['UI/COMFYCAKES/CHEF/CHEFWINMOVIE.XML'], false);
      this.updateStatus();

      if (this.correctCakes >= this.cakesNeeded) {
        this.finishGame(true);
      } else {
        this.generateOrder();
        this.showTip('GameWinNextA1', false, 3);
      }
    } else {
      this.wrongCakes += 1;
      this.score = Math.max(0, this.score + this.numVar(`${prefix}WrongCakePoints`, -10));
      this.trashTimer = 1.3;
      this.redLightTimer = 1.5;
      sound.play('CC_BADCAKE');
      this.chefState = 'lose';
      this.chef.reset(this.data.movies['UI/COMFYCAKES/CHEF/CHEFLOSEMOVIE.XML'], false);
      this.updateStatus();
      this.showTip('ContextualCakeWrong', true, 4);

      if (this.wrongCakes >= this.missedAllowed) {
        this.finishGame(false);
      }
    }
  }

  private finishGame(won: boolean): void {
    clearSavedGame('cakes');
    this.phase = won ? 'won' : 'lost';
    let effBonus = 0;
    if (won) {
      sound.play('CC_WONGAME');
      effBonus = Math.max(100, 1200 - this.movesMade * 12);
      this.score += effBonus;
      this.updateStatus();
    } else {
      sound.play('CC_LOSTGAME');
    }

    const stats = recordGameResult('cakes', this.difficulty, won, this.score, this.wrongCakes);
    const cur = stats.cakes[this.difficulty];
    const pct = cur.played > 0 ? Math.round((cur.won / cur.played) * 100) : 0;
    const ranks = ['Rank: Kitchen Trainee', 'Rank: Apprentice Baker', 'Rank: Baker', 'Rank: Baker Supreme', 'Rank: Master Chef'];
    const rank = ranks[Math.min(ranks.length - 1, Math.floor(this.score / 500))];

    this.ctx.modals.showGameEnd({
      won,
      title: won ? 'Comfy Cakes — Order Complete!' : 'Comfy Cakes — Game Over',
      subtitle: won
        ? 'You filled all the bakery orders!'
        : 'Too many mistaken cakes — production paused!',
      rows: [
        ['Correct Cakes Made', String(this.correctCakes)],
        ['Incorrect Cakes', String(this.wrongCakes)],
        ...(won ? [['Efficiency Bonus', String(effBonus)] as [string, string]] : []),
        ['Final Score', String(this.score)],
        ['High Score', String(cur.highScore)],
        ['Win Rate', `${pct}% (${cur.won}/${cur.played})`],
      ],
      rank: won ? rank : undefined,
      onPlayAgain: () => this.startNewGame(),
      onMainMenu: () => this.ctx.goTown(),
    });
  }

  private useTool(hit: ToolHit): void {
    if (this.phase !== 'playing') return;
    const slot = this.slots[hit.stationIdx];
    this.movesMade += 1;

    if (hit.stationIdx === 0) {
      // Cake Pan
      if (!slot.hasWax) {
        sound.play('BAD_MOVE');
        this.showTip('NeedWaxPaper', true, 4);
        return;
      }
      if (slot.cake) {
        sound.play('BAD_MOVE');
        this.showTip('GamePlayDoubleCakePan', true, 3);
        return;
      }
      slot.cake = {
        pan: hit.type - 3,
        batters: [],
        fillings: [],
        icing: null,
        decoration: null,
        finalTouch: 'none',
      };
      this.machineAnims[0] = 0.45;
      sound.play('CC_CAKEPANBUTTON');
      this.saveProgress();
      return;
    }

    if (!slot.cake) {
      sound.play('BAD_MOVE');
      this.showTip(hit.stationIdx === 1 ? 'IllegalMoveBatterOnEmpty' : 'IllegalMoveIcingOnPanOrEmpty', true, 3);
      return;
    }

    const cake = slot.cake;
    if (hit.stationIdx === 1) {
      // Batter (must have layers == fillings, max 3 layers)
      if (cake.batters.length > cake.fillings.length || cake.batters.length >= 3) {
        sound.play('BAD_MOVE');
        this.showTip('IllegalMoveBatterOnBatter', true, 3);
        return;
      }
      cake.batters.push(hit.type);
      this.machineAnims[1] = 0.45;
      sound.play('CC_CAKEBATTERBUTTON');
    } else if (hit.stationIdx === 2) {
      // Filling (must have batter layer without filling above it, and < max layers)
      if (cake.batters.length === 0 || cake.fillings.length >= cake.batters.length || cake.batters.length >= 3) {
        sound.play('BAD_MOVE');
        this.showTip('IllegalMoveFillingOnPanOrEmpty', true, 3);
        return;
      }
      cake.fillings.push(hit.type - 10);
      this.machineAnims[2] = 0.45;
      sound.play('CC_CAKEFILLINGBUTTON');
      if (this.difficulty !== 'beginner' && cake.fillings.length === 1) {
        this.showTip('GamePlayFirstFilling', false, 4);
      }
    } else if (hit.stationIdx === 3) {
      // Icing
      if (cake.batters.length === 0) {
        sound.play('BAD_MOVE');
        this.showTip('IllegalMoveIcingOnPanOrEmpty', true, 3);
        return;
      }
      cake.icing = hit.type - 15;
      this.machineAnims[3] = 0.45;
      sound.play('CC_FROSTINGBUTTON');
    } else if (hit.stationIdx === 4) {
      // Decoration
      if (cake.batters.length === 0) {
        sound.play('BAD_MOVE');
        this.showTip('IllegalMoveDecorationsOnPanOrEmpty', true, 3);
        return;
      }
      if (cake.decoration !== null) {
        sound.play('BAD_MOVE');
        this.showTip('IllegalMoveDecorationOnDecoration', true, 3);
        return;
      }
      cake.decoration = DECORATION_TYPE_TO_ID[hit.type] ?? 0;
      this.machineAnims[4] = 0.45;
      sound.play('CC_DECORATIONBUTTON');
    } else if (hit.stationIdx === 5) {
      // Final Touch (13 = Burnt Glaze, 14 = Powdered Sugar)
      if (cake.batters.length === 0) {
        sound.play('BAD_MOVE');
        this.showTip('IllegalMoveSugarOnPanOrEmpty', true, 3);
        return;
      }
      if (hit.type === 13) {
        if (cake.icing === null) {
          sound.play('BAD_MOVE');
          this.showTip('IllegalMoveGlazeNoIcing', true, 4);
          return;
        }
        cake.finalTouch = 'glaze';
        sound.play('CC_FLAME');
      } else {
        cake.finalTouch = 'sugar';
        sound.play('CC_SUGAR');
      }
      this.machineAnims[5] = 0.45;
    }
    this.saveProgress();
  }

  private drawCake(g: CanvasRenderingContext2D, cake: CakeModel, cx: number, cy: number, scale = 1): void {
    const sp = this.data.sprites;
    const shape = cake.pan; // 0=round, 1=rect, 2=heart

    g.save();
    g.translate(cx, cy);
    if (scale !== 1) g.scale(scale, scale);

    // Pan
    const panLay = this.data.layers[3 + shape][0];
    assets.drawSprite(g, sp, panLay.sprite, 0, 0, 0, 0);

    let yOff = 0;
    for (let i = 0; i < cake.batters.length; i++) {
      const bLay = this.data.layers[cake.batters[i]][shape];
      assets.drawSprite(g, sp, bLay.sprite, 0, 0, 0, yOff);
      yOff += bLay.delta;

      if (i < cake.fillings.length) {
        const fLay = this.data.layers[10 + cake.fillings[i]][shape];
        assets.drawSprite(g, sp, fLay.sprite, 0, 0, 0, yOff);
        yOff += fLay.delta;
      }
    }

    if (cake.icing !== null) {
      const iLay = this.data.layers[15 + cake.icing][shape];
      assets.drawSprite(g, sp, iLay.sprite, 0, 0, 0, yOff);
      if (cake.finalTouch === 'glaze') {
        const glLay = this.data.glazeLayers[cake.icing][shape];
        assets.drawSprite(g, sp, glLay.sprite, 0, 0, 0, yOff);
      }
      yOff += iLay.delta;
    }

    if (cake.finalTouch === 'sugar') {
      const sgLay = this.data.layers[14][shape];
      assets.drawSprite(g, sp, sgLay.sprite, 0, 0, 0, yOff + 4);
    }

    if (cake.decoration !== null) {
      const dLay = this.data.layers[DECORATION_ID_TO_LAYER[cake.decoration]][0];
      assets.drawSprite(g, sp, dLay.sprite, 0, 0, 4, yOff - 14);
    }

    g.restore();
  }

  private buildStaticCache(): void {
    const bctx = this.bgCache.getContext('2d', { alpha: false })!;
    bctx.setTransform(2, 0, 0, 2, 0, 0);
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = 'high';
    const sp = this.data.sprites;
    assets.drawBg(bctx, 'cakes_bg', 0, 0, 800, 496);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/BACKWALLSPRITE.XML', 0, 0, 112, 0);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/SHIPPINGSIGNBACK.XML', 0, 0, 688, 5);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/CAKEBOXSPRITE.XML', 0, 0, 687, 155);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/MACHINES/CAKEPANMACHINESPRITE.XML', 0, 0, 61, 0);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/MACHINES/FILLINGMACHINETUBESSPRITE.XML', 0, 0, 275, 0);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/MACHINES/FILLINGMACHINESPRITE.XML', 0, 0, 279, 56);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/MACHINES/ICINGMACHINEACTIONSPRITE.XML', 0, 0, 369, -10);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/MACHINES/DECORATIONMACHINESPRITE.XML', 0, 0, 469, 0);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/MACHINES/FINALTOUCHMACHINEBASESPRITE.XML', 0, 0, 608, 0);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/MACHINES/FINALTOUCHMACHINEACTIONSPRITE.XML', 0, 0, 592, 111);
    assets.drawSprite(bctx, sp, 'UI/COMFYCAKES/TVSPRITE.XML', 0, 0, 0, 0);
  }

  render(g: CanvasRenderingContext2D): void {
    const sp = this.data.sprites;
    g.drawImage(this.bgCache, 0, 0, 800, 496);

    // Animated belts & batter machine
    assets.drawSprite(g, sp, 'UI/COMFYCAKES/LEFTCONVEYORBELT.XML', 0, this.beltAnimFrame % 8, 0, 0);
    assets.drawSprite(g, sp, 'UI/COMFYCAKES/RIGHTCONVEYORBELTSPRITE.XML', 0, this.beltAnimFrame % 9, 699, 28);
    for (let i = 0; i < 6; i++) {
      assets.drawSprite(g, sp, 'UI/COMFYCAKES/MAINCONVEYORBELT.XML', 0, this.beltAnimFrame % 10, 5 + i * 100, 202);
    }

    const signAnim = this.boxTimer > 0 ? 1 : 0;
    assets.drawSprite(g, sp, 'UI/COMFYCAKES/SHIPPINGSIGNSPRITE.XML', signAnim, Math.floor((1.4 - this.boxTimer) * 4) % 6, 695, 19);
    assets.drawSprite(g, sp, 'UI/COMFYCAKES/CONVEYORPLATFORMSPRITE.XML', 0, this.beltAnimFrame % 9, 648, 230);
    if (this.redLightTimer > 0) {
      assets.drawSprite(g, sp, 'UI/COMFYCAKES/REDLIGHTSPRITE.XML', 0, Math.floor(this.redLightTimer * 8) % 2, 13, 297);
    }
    assets.drawSprite(g, sp, 'UI/COMFYCAKES/MACHINES/BATTERMACHINESPRITE.XML', 0, this.machineAnims[1] > 0 ? 1 : 0, 141, 0);

    // TV Screen target cake order & glass
    this.drawCake(g, this.targetOrder, 68, 108, 0.88);
    assets.drawSprite(g, sp, 'UI/COMFYCAKES/TVGLASSSPRITE.XML', 0, 0, 0, 0);

    // Compact recipe label under TV for accessibility & clarity
    g.save();
    g.font = '600 10px "Segoe UI", sans-serif';
    g.fillStyle = 'rgba(13, 30, 58, 0.84)';
    g.beginPath();
    g.roundRect(6, 158, 132, 34, 6);
    g.fill();
    g.fillStyle = '#e7f2ff';
    g.textAlign = 'center';
    g.fillText(`${PAN_NAMES[this.targetOrder.pan]} • ${this.targetOrder.batters.length}L`, 72, 171);
    const topStr = this.targetOrder.decoration !== null ? DEC_NAMES[this.targetOrder.decoration] : this.targetOrder.finalTouch === 'glaze' ? 'Glaze' : 'Sugar';
    g.fillText(`${ICING_NAMES[this.targetOrder.icing ?? 0]} • ${topStr}`, 72, 184);
    g.restore();

    // Wax papers & cakes on conveyor
    for (let i = 0; i < 6; i++) {
      const sl = this.slots[i];
      if (sl.hasWax) {
        assets.drawSprite(g, sp, 'UI/COMFYCAKES/WAXPAPERSPRITE.XML', 0, 0, BELT_SLOT_X[i], BELT_SLOT_Y);
      }
      if (sl.cake) {
        const bounce = this.machineAnims[i] > 0 ? Math.sin(this.machineAnims[i] * 24) * 3 : 0;
        this.drawCake(g, sl.cake, BELT_SLOT_X[i], BELT_SLOT_Y + bounce, 1);
      }
    }

    // Trash can foreground (overlays bottom right of belt when dumping)
    const trashAnim = this.trashTimer > 0 ? 1 : 0;
    const trashFrame = this.trashTimer > 0 ? Math.floor((1.3 - this.trashTimer) * 6) % 3 : 0;
    assets.drawSprite(g, sp, 'UI/COMFYCAKES/TRASHCAKESPRITE.XML', trashAnim, trashFrame, 651, 135);

    // Tool buttons at bottom of stations
    for (const hit of this.toolHits) {
      const btnKey = `tool:${hit.stationIdx}:${hit.type}`;
      const toolDef = this.data.tools[hit.stationIdx];
      const b = toolDef.buttons.find((btn) => btn.type === hit.type)!;
      const animIdx = this.pressedKey === btnKey ? 2 : this.hoveredKey === btnKey ? 1 : 0;
      assets.drawSprite(g, sp, b.sprite, animIdx, 0, hit.x, hit.y);
    }

    // Slide Left & Slide Right buttons
    assets.drawSprite(
      g,
      sp,
      'UI/COMFYCAKES/SLIDELEFTBUTTON.XML',
      this.pressedKey === 'left' ? 2 : this.hoveredKey === 'left' ? 1 : 0,
      0,
      171,
      416
    );
    assets.drawSprite(
      g,
      sp,
      'UI/COMFYCAKES/SLIDERIGHTBUTTON.XML',
      this.pressedKey === 'right' ? 2 : this.hoveredKey === 'right' ? 1 : 0,
      0,
      241,
      416
    );

    // Purble Chef character (bottom right)
    this.chef.draw(g);

    // Return to Main Menu button (X=20, Y=440)
    assets.drawSprite(
      g,
      assets.shared!.sprites,
      'UI/PURBLEPLACE/RETURNTOMAINMENU.XML',
      this.pressedKey === 'menu' ? 2 : this.hoveredKey === 'menu' ? 1 : 0,
      0,
      20,
      440
    );

    // Hovered ingredient/TV hint pill
    if (this.hoveredKey?.startsWith('tool:')) {
      const [, si, tp] = this.hoveredKey.split(':');
      const btn = this.data.tools[Number(si)]?.buttons.find((b) => b.type === Number(tp));
      if (btn?.label) {
        g.save();
        g.font = '700 12px "Segoe UI", sans-serif';
        const w = g.measureText(btn.label).width + 18;
        const hx = Math.min(790 - w, Math.max(10, STATION_TOOL_X[Number(si)]));
        g.fillStyle = 'rgba(13, 28, 56, 0.88)';
        g.beginPath();
        g.roundRect(hx, 274, w, 22, 6);
        g.fill();
        g.fillStyle = '#fff';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(btn.label, hx + w / 2, 285);
        g.restore();
      }
    } else if (this.hoveredKey === 'tv') {
      const desc = this.describeOrder(this.targetOrder);
      g.save();
      g.font = '600 12px "Segoe UI", sans-serif';
      const w = g.measureText(desc).width + 20;
      g.fillStyle = 'rgba(13, 28, 56, 0.9)';
      g.beginPath();
      g.roundRect(140, 20, w, 26, 8);
      g.fill();
      g.fillStyle = '#ffec9c';
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(desc, 150, 33);
      g.restore();
    }
  }

  private hitTest(x: number, y: number): string | null {
    if (x >= 20 && x <= 115 && y >= 440 && y <= 492) return 'menu';
    if (x >= 171 && x <= 236 && y >= 416 && y <= 466) return 'left';
    if (x >= 241 && x <= 306 && y >= 416 && y <= 466) return 'right';
    for (const h of this.toolHits) {
      if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) {
        return `tool:${h.stationIdx}:${h.type}`;
      }
    }
    if (x >= 6 && x <= 136 && y >= 8 && y <= 156) return 'tv';
    return null;
  }

  onPointerMove(x: number, y: number): string {
    this.hoveredKey = this.hitTest(x, y);
    return this.hoveredKey && this.hoveredKey !== 'tv' ? 'pointer' : 'default';
  }

  onPointerDown(x: number, y: number, button: number): void {
    if (button !== 0) return;
    this.pressedKey = this.hitTest(x, y);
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
    } else if (hit === 'left') {
      this.slideBelt(-1);
    } else if (hit === 'right') {
      this.slideBelt(1);
    } else if (hit.startsWith('tool:')) {
      const [, si, tp] = hit.split(':');
      const found = this.toolHits.find((h) => h.stationIdx === Number(si) && h.type === Number(tp));
      if (found) this.useTool(found);
    }
  }

  onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      this.slideBelt(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      this.slideBelt(-1);
    }
  }
}
