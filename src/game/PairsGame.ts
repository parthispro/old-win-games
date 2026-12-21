import { assets } from '../core/assets';
import { sound } from '../core/audio';
import { MoviePlayer } from '../core/movie';
import { clearSavedGame, recordGameResult, saveGameProgress } from '../core/storage';
import type { Difficulty, PairsCardDef, PairsManifest, SavedGameEnvelope } from '../types/purble';
import type { GameScene, SceneContext } from './SceneTypes';

export interface PairsSavedState {
  levelIdx: number;
  score: number;
  turns: number;
  totalPairsFound: number;
  sneakTokens: number;
  timeLeft: number;
  totalTime: number;
  untimed: boolean;
  tiles: { cardId: number | null; matched: boolean }[];
}

interface Tile {
  index: number;
  row: number;
  col: number;
  x: number;
  y: number;
  size: number;
  card: PairsCardDef | null; // null = BlankCard (empty center in 5x5)
  state: 'down' | 'up' | 'matched';
  flip: number; // 0 = down, 1 = up
  sneakIcon: boolean;
  sparkAge: number;
}

type Phase = 'intro' | 'playing' | 'checking' | 'sneak' | 'board_clear' | 'won' | 'lost';

const SPECIAL_LETTERS: Record<string, number> = {
  T: 6, // HourGlass / Time Bonus
  P: 1, // HappyChef
  Z: 1, // HappyChef (PurblePlace2 card pair letter)
  M: 3, // Blender / Mixer
  J: 8, // Joker / Wild Card
};

export class PairsGame implements GameScene {
  private ctx: SceneContext;
  private data: PairsManifest;
  private difficulty: Difficulty;
  private levelIdx = 0;
  private tiles: Tile[] = [];
  private flipped: number[] = [];
  private phase: Phase = 'intro';
  private phaseTimer = 0;
  private checkMismatch = false;

  private score = 0;
  private turns = 0;
  private totalPairsFound = 0;
  private sneakTokens = 0;
  private sneakCooldown = 12;
  private sneakTileIdx = -1;
  private sneakTileTimer = 0;

  private totalTime = 0;
  private timeLeft = 0;
  private untimed = false;

  private hoveredTile = -1;
  private hoveredToken = -1;
  private hoveredMenu = false;
  private pressedMenu = false;

  private movie: MoviePlayer;
  private fireworks: MoviePlayer;
  private bgCache: HTMLCanvasElement;
  private greenBarCache: HTMLCanvasElement;
  private redBarCache: HTMLCanvasElement;
  private jarCache: HTMLCanvasElement;

  constructor(
    ctx: SceneContext,
    data: PairsManifest,
    difficulty: Difficulty,
    saved?: SavedGameEnvelope<PairsSavedState> | null
  ) {
    this.ctx = ctx;
    this.data = data;
    this.difficulty = difficulty;
    this.movie = new MoviePlayer(data.movies['UI/CONCENTRATION/PRO_ENTER.XML'], data.sprites, false);
    this.fireworks = new MoviePlayer(data.movies['UI/CONCENTRATION/FIREWORKS.XML'], data.sprites, true);
    this.bgCache = document.createElement('canvas');
    this.bgCache.width = 1600;
    this.bgCache.height = 992;
    this.greenBarCache = this.buildTimerCanvas('UI/CONCENTRATION/GREENTIMERBAR.XML');
    this.redBarCache = this.buildTimerCanvas('UI/CONCENTRATION/REDTIMERBAR.XML');
    this.jarCache = document.createElement('canvas');
    this.jarCache.width = 240;
    this.jarCache.height = 240;
    this.ctx.setToolbar({ canNewGame: true, canHint: false, gameId: 'pairs' });
    sound.preload(['Con_TileFlip', 'Con_Correct', 'Con_TileFlip_Incorrect', 'Con_BoardCleared', 'Con_Win']);
    if (saved?.state) {
      this.restoreFromSaved(saved.state);
    } else {
      this.startNewGame();
    }
  }

  saveProgress(): void {
    if (this.phase === 'won' || this.phase === 'lost') return;
    if (this.turns === 0 && this.score === 0 && this.levelIdx === 0) return;
    const state: PairsSavedState = {
      levelIdx: this.levelIdx,
      score: this.score,
      turns: this.turns,
      totalPairsFound: this.totalPairsFound,
      sneakTokens: this.sneakTokens,
      timeLeft: this.timeLeft,
      totalTime: this.totalTime,
      untimed: this.untimed,
      tiles: this.tiles.map((t) => ({ cardId: t.card ? t.card.id : null, matched: t.state === 'matched' })),
    };
    const cfg = this.data.modes[this.difficulty];
    const bTxt = cfg.levels.length > 1 ? `Board ${this.levelIdx + 1}/${cfg.levels.length} • ` : '';
    saveGameProgress('pairs', this.difficulty, `${bTxt}Score: ${this.score}`, state);
  }

  private restoreFromSaved(st: PairsSavedState): void {
    const cfg = this.data.modes[this.difficulty];
    this.levelIdx = st.levelIdx;
    this.score = st.score;
    this.turns = st.turns;
    this.totalPairsFound = st.totalPairsFound;
    this.sneakTokens = st.sneakTokens;
    this.totalTime = st.totalTime;
    this.timeLeft = st.timeLeft;
    this.untimed = this.difficulty === 'beginner' || this.ctx.options.pairsUntimed;
    this.flipped = [];
    this.sneakTileIdx = -1;
    this.sneakCooldown = 10;

    const areaX = 166;
    const areaY = 20;
    const areaW = 460;
    const areaH = 456;
    const tileW = Math.floor((areaW - (cfg.cols - 1) * cfg.xSpacing) / cfg.cols);
    const tileH = Math.floor((areaH - (cfg.rows - 1) * cfg.ySpacing) / cfg.rows);
    const size = Math.min(tileW, tileH);
    const gridW = cfg.cols * size + (cfg.cols - 1) * cfg.xSpacing;
    const gridH = cfg.rows * size + (cfg.rows - 1) * cfg.ySpacing;
    const startX = areaX + Math.floor((areaW - gridW) / 2);
    const startY = areaY + Math.floor((areaH - gridH) / 2);

    this.tiles = st.tiles.map((t, i) => {
      const row = Math.floor(i / cfg.cols);
      const col = i % cfg.cols;
      const card = t.cardId !== null ? (this.data.cards.find((c) => c.id === t.cardId) ?? null) : null;
      return {
        index: i,
        row,
        col,
        x: startX + col * (size + cfg.xSpacing),
        y: startY + row * (size + cfg.ySpacing),
        size,
        card,
        state: t.matched || card === null ? 'matched' : 'down',
        flip: 0,
        sneakIcon: false,
        sparkAge: 0,
      };
    });

    this.jarCache.getContext('2d')!.clearRect(0, 0, 240, 240);
    const jarCount = Math.min(18, this.totalPairsFound);
    for (let i = 0; i < jarCount; i++) this.addJarToken();

    this.phase = 'playing';
    this.rebuildStaticCache();
    this.updateStatus();
  }

  private buildTimerCanvas(barKey: string): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 72;
    c.height = 230;
    const tctx = c.getContext('2d')!;
    for (let r = 0; r < 226; r++) {
      assets.drawSprite(tctx, this.data.sprites, barKey, 0, 225 - r, 0, 226 - r);
    }
    return c;
  }

  private rebuildStaticCache(): void {
    const bctx = this.bgCache.getContext('2d', { alpha: false })!;
    bctx.setTransform(2, 0, 0, 2, 0, 0);
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = 'high';
    const sp = this.data.sprites;
    assets.drawBg(bctx, 'pairs_bg', 0, 0, 800, 496);
    assets.drawBg(bctx, 'pairs_board', 0, 0, 800, 496);
    if (!this.untimed && this.totalTime > 0) {
      assets.drawSprite(bctx, sp, 'UI/CONCENTRATION/TIMERBAR.XML', 0, 0, 63, 4);
    }
    assets.drawSprite(bctx, sp, 'UI/CONCENTRATION/JAR_BASE.XML', 0, 0, 15, 315);
    assets.drawSprite(bctx, sp, 'UI/CONCENTRATION/JAR_BACKGROUND.XML', 0, 0, 15, 315);
    assets.drawSprite(bctx, sp, 'UI/CONCENTRATION/SNEAKPEAKAREA.XML', 0, 0, 0, 398);
    assets.drawSprite(bctx, sp, 'UI/CONCENTRATION/PROGRESSBAR.XML', 0, 0, 665, 40);
    for (let i = 0; i < Math.min(4, this.data.cardBacks.length); i++) {
      const b = this.data.cardBacks[i];
      if (!b.prog) continue;
      const frame = i < this.levelIdx || this.phase === 'won' ? 1 : 0;
      assets.drawSprite(bctx, sp, b.prog, 0, frame, 665 + 42, 40 + 25 + i * 55);
    }
  }

  private addJarToken(): void {
    const backIdx = Math.min(this.levelIdx, Math.max(0, this.data.cardBacks.length - 2));
    const backDef = this.data.cardBacks[backIdx];
    if (!backDef.image) return;
    const jctx = this.jarCache.getContext('2d')!;
    const rx = 18 + Math.random() * 58;
    const ry = 18 + Math.random() * 68;
    const rot = (Math.random() - 0.5) * 0.7;
    jctx.save();
    jctx.scale(2, 2);
    jctx.translate(rx, ry);
    jctx.rotate(rot);
    assets.drawSprite(jctx, this.data.sprites, backDef.image, 0, 0, 0, 0, {
      scaleX: 0.22,
      scaleY: 0.22,
      applyReg: false,
    });
    jctx.restore();
  }

  newGame(): void {
    this.startNewGame();
  }

  onOptionsChanged(): void {
    this.difficulty = this.ctx.options.difficulties.pairs;
    this.untimed = this.difficulty === 'beginner' || this.ctx.options.pairsUntimed;
    this.rebuildStaticCache();
  }

  private startNewGame(): void {
    clearSavedGame('pairs');
    this.difficulty = this.ctx.options.difficulties.pairs;
    const cfg = this.data.modes[this.difficulty];
    this.levelIdx = 0;
    this.score = 0;
    this.turns = 0;
    this.totalPairsFound = 0;
    this.sneakTokens = cfg.startTokens;
    this.untimed = this.difficulty === 'beginner' || this.ctx.options.pairsUntimed;
    this.startLevel(0);
    this.showTipKey('ProIntro');
  }

  private startLevel(idx: number): void {
    this.levelIdx = idx;
    const cfg = this.data.modes[this.difficulty];
    const lv = cfg.levels[Math.min(idx, cfg.levels.length - 1)];
    this.totalTime = lv.totalTime;
    this.timeLeft = lv.totalTime;
    this.flipped = [];
    this.jarCache.getContext('2d')!.clearRect(0, 0, 240, 240);
    this.sneakTileIdx = -1;
    this.sneakCooldown = 10;

    // Build pair deck from CardPairs string
    const normalCards = this.shuffle(this.data.cards.filter((c) => c.type === 0));
    const trickyCards = this.shuffle(this.data.cards.filter((c) => c.type === 4));
    const superCards = this.shuffle(this.data.cards.filter((c) => c.type === 5));
    const byType = (t: number) => this.data.cards.find((c) => c.type === t) ?? normalCards[0];

    const pool: PairsCardDef[] = [];
    let normIdx = 0;
    let trickyLeft = cfg.numTricky;
    let superLeft = cfg.numSuperTricky;
    const letterMap = new Map<string, PairsCardDef>();

    for (const ch of lv.cardPairs) {
      if (SPECIAL_LETTERS[ch]) {
        const sc = byType(SPECIAL_LETTERS[ch]);
        pool.push(sc, sc);
        continue;
      }
      if (!letterMap.has(ch)) {
        if (superLeft > 0 && superCards.length > 0) {
          letterMap.set(ch, superCards.pop()!);
          superLeft--;
        } else if (trickyLeft > 0 && trickyCards.length > 0) {
          letterMap.set(ch, trickyCards.pop()!);
          trickyLeft--;
        } else {
          letterMap.set(ch, normalCards[normIdx++ % normalCards.length]);
        }
      }
      const chosen = letterMap.get(ch)!;
      pool.push(chosen, chosen);
    }

    const totalCells = cfg.cols * cfg.rows;
    const shuffledCards = this.shuffle(pool);
    const centerIdx = totalCells % 2 === 1 ? Math.floor(totalCells / 2) : -1;

    // Layout inside GameBoard inner area (164, 18, 464, 460)
    const areaX = 166;
    const areaY = 20;
    const areaW = 460;
    const areaH = 456;
    const tileW = Math.floor((areaW - (cfg.cols - 1) * cfg.xSpacing) / cfg.cols);
    const tileH = Math.floor((areaH - (cfg.rows - 1) * cfg.ySpacing) / cfg.rows);
    const size = Math.min(tileW, tileH);
    const gridW = cfg.cols * size + (cfg.cols - 1) * cfg.xSpacing;
    const gridH = cfg.rows * size + (cfg.rows - 1) * cfg.ySpacing;
    const startX = areaX + Math.floor((areaW - gridW) / 2);
    const startY = areaY + Math.floor((areaH - gridH) / 2);

    this.tiles = [];
    let cardPtr = 0;
    for (let i = 0; i < totalCells; i++) {
      const row = Math.floor(i / cfg.cols);
      const col = i % cfg.cols;
      const isBlank = i === centerIdx && shuffledCards.length < totalCells;
      const card = isBlank ? null : shuffledCards[cardPtr++];
      this.tiles.push({
        index: i,
        row,
        col,
        x: startX + col * (size + cfg.xSpacing),
        y: startY + row * (size + cfg.ySpacing),
        size,
        card,
        state: card === null ? 'matched' : 'down',
        flip: 0,
        sneakIcon: false,
        sparkAge: 0,
      });
    }

    this.phase = 'intro';
    this.phaseTimer = 0.85;
    this.rebuildStaticCache();
    this.movie.reset(this.data.movies['UI/CONCENTRATION/PRO_ENTER.XML'], false);
    sound.play('Con_NewScreen');
    this.updateStatus();
  }

  private shuffle<T>(arr: T[]): T[] {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  private showTipKey(id: string, isError = false, duration = 6): void {
    const tip = this.data.tips[id];
    if (tip) this.ctx.showTip(tip.title, tip.msg, isError, duration);
  }

  private updateStatus(): void {
    const cfg = this.data.modes[this.difficulty];
    const boardTxt = cfg.levels.length > 1 ? `Board ${this.levelIdx + 1}/${cfg.levels.length} • ` : '';
    const timeTxt = !this.untimed && this.totalTime > 0 ? `Time: ${Math.ceil(this.timeLeft)}s • ` : '';
    this.ctx.setStatus(`${boardTxt}${timeTxt}Score: ${this.score}`);
  }

  update(dt: number): void {
    // Animate tile flip smoothly
    for (const t of this.tiles) {
      const target = t.state === 'up' || this.phase === 'sneak' ? 1 : 0;
      if (t.state === 'matched') continue;
      if (t.flip < target) t.flip = Math.min(1, t.flip + dt * 5.5);
      else if (t.flip > target) t.flip = Math.max(0, t.flip - dt * 5.5);
      if (t.sneakIcon) t.sparkAge += dt;
    }

    this.movie.update(dt);
    if (this.phase === 'won') {
      this.fireworks.update(dt);
      return;
    }
    if (this.phase === 'lost') return;

    if (this.phase === 'intro') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.phase = 'playing';
      }
      return;
    }

    if (this.phase === 'board_clear') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        const cfg = this.data.modes[this.difficulty];
        if (this.levelIdx + 1 < cfg.levels.length) {
          this.startLevel(this.levelIdx + 1);
          this.showTipKey(this.difficulty === 'intermediate' ? 'ProIntLevelChange' : 'ProAdvLevelChange');
        } else {
          this.finishGame(true);
        }
      }
      return;
    }

    // Active timer countdown
    if (!this.untimed && this.totalTime > 0 && (this.phase === 'playing' || this.phase === 'checking' || this.phase === 'sneak')) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      this.updateStatus();
      if (this.timeLeft <= 0) {
        this.finishGame(false);
        return;
      }
    }

    // Sneak peek bonus tile spawning (only expire if time runs out while untouched or already matched)
    if ((this.phase === 'playing' || this.phase === 'checking') && this.sneakTokens < 3) {
      if (this.sneakTileIdx >= 0) {
        const st = this.tiles[this.sneakTileIdx];
        if (!st || st.state === 'matched') {
          if (st) st.sneakIcon = false;
          this.sneakTileIdx = -1;
          this.sneakCooldown = 14;
        } else if (st.state === 'down') {
          this.sneakTileTimer -= dt;
          if (this.sneakTileTimer <= 0) {
            st.sneakIcon = false;
            this.sneakTileIdx = -1;
            this.sneakCooldown = 14;
          }
        }
      } else if (this.phase === 'playing') {
        this.sneakCooldown -= dt;
        if (this.sneakCooldown <= 0) {
          const candidates = this.tiles.filter((t) => t.state === 'down');
          if (candidates.length > 2) {
            const pick = candidates[Math.floor(Math.random() * candidates.length)];
            pick.sneakIcon = true;
            pick.sparkAge = 0;
            this.sneakTileIdx = pick.index;
            this.sneakTileTimer = 11;
          } else {
            this.sneakCooldown = 10;
          }
        }
      }
    }

    if (this.phase === 'sneak') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.phase = 'playing';
      }
      return;
    }

    if (this.phase === 'checking') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.resolveFlippedPair();
      }
    }
  }

  private resolveFlippedPair(): void {
    const [i1, i2] = this.flipped;
    const t1 = this.tiles[i1];
    const t2 = this.tiles[i2];
    this.flipped = [];

    if (!t1?.card || !t2?.card) {
      this.phase = 'playing';
      return;
    }

    if (this.checkMismatch) {
      t1.state = 'down';
      t2.state = 'down';
      this.phase = 'playing';
      return;
    }

    // Handle Joker match with non-Joker card
    if ((t1.card.type === 8 || t2.card.type === 8) && t1.card.id !== t2.card.id) {
      const regular = t1.card.type === 8 ? t2 : t1;
      const joker = t1.card.type === 8 ? t1 : t2;
      const partner = this.tiles.find(
        (t) => t.index !== regular.index && t.state !== 'matched' && t.card?.id === regular.card?.id
      );
      this.awardSneakBonusIfPresent([joker, regular, partner]);
      joker.state = 'matched';
      regular.state = 'matched';
      if (partner) partner.state = 'matched';
      this.onPairMatched(regular.card!);
      this.showTipKey('JokerFlip');
      this.checkBoardDone();
      return;
    }

    // Regular match
    this.awardSneakBonusIfPresent([t1, t2]);
    t1.state = 'matched';
    t2.state = 'matched';
    this.onPairMatched(t1.card);
    this.checkBoardDone();
    this.saveProgress();
  }

  private awardSneakBonusIfPresent(matchedTiles: (Tile | undefined)[]): void {
    const hadSneak = matchedTiles.some((t) => t?.sneakIcon);
    if (!hadSneak) return;
    for (const t of matchedTiles) {
      if (t) t.sneakIcon = false;
    }
    this.sneakTileIdx = -1;
    this.sneakCooldown = 14;
    if (this.sneakTokens < 3) {
      this.sneakTokens += 1;
      sound.play('Con_SneakPeek_Get');
      this.showTipKey('SneakFlip');
    }
  }

  private onPairMatched(card: PairsCardDef): void {
    this.score += 10;
    this.totalPairsFound += 1;
    this.addJarToken();

    // Special tile powers
    if (card.type === 6) {
      // Time Bonus
      if (!this.untimed && this.totalTime > 0) {
        this.timeLeft = Math.min(this.totalTime, this.timeLeft + Math.round(this.totalTime * 0.25));
      }
      sound.play('Con_TimeDelay');
      this.showTipKey('ClockFlip');
    } else if (card.type === 1) {
      // Purble Chef removes an unmatched cake pair
      sound.play('Con_PurbleChef');
      this.showTipKey('ChefFlip');
      const cakeTile = this.tiles.find((t) => t.state === 'down' && t.card?.chef);
      if (cakeTile) {
        const partner = this.tiles.find(
          (t) => t.index !== cakeTile.index && t.state === 'down' && t.card?.id === cakeTile.card?.id
        );
        cakeTile.state = 'matched';
        if (partner) partner.state = 'matched';
        this.score += 10;
      }
    } else if (card.type === 3) {
      // Blender mixes unmatched tiles
      sound.play('Con_Mixer');
      this.showTipKey('MixerFlip');
      const down = this.tiles.filter((t) => t.state === 'down');
      const cards = this.shuffle(down.map((t) => t.card));
      down.forEach((t, idx) => {
        t.card = cards[idx];
      });
    } else {
      sound.play('Con_Correct');
    }
    this.updateStatus();
  }

  private checkBoardDone(): void {
    const remaining = this.tiles.filter((t) => t.state !== 'matched');
    // If somehow a lone Joker remains, clear it cleanly
    if (remaining.length === 1 && remaining[0].card?.type === 8) {
      remaining[0].state = 'matched';
    }
    const stillLeft = this.tiles.some((t) => t.state !== 'matched');
    if (!stillLeft) {
      sound.play('Con_BoardCleared');
      this.phase = 'board_clear';
      this.phaseTimer = 1.4;
      this.rebuildStaticCache();
      this.movie.reset(this.data.movies['UI/CONCENTRATION/PRO_WIN.XML'], false);
    } else {
      this.phase = 'playing';
    }
  }

  private finishGame(won: boolean): void {
    clearSavedGame('pairs');
    this.phase = won ? 'won' : 'lost';
    let finalScore = this.score;
    let timeBonus = 0;
    let flipBonus = 0;

    if (won) {
      sound.play('Con_Win');
      this.rebuildStaticCache();
      this.movie.reset(this.data.movies['UI/CONCENTRATION/PRO_WIN.XML'], true);
      if (!this.untimed && this.totalTime > 0) {
        const pct = Math.round((this.timeLeft / this.totalTime) * 100);
        const tb = this.data.ranks.timeBonus.find((r) => pct >= r.floor && pct < r.ceil);
        if (tb) {
          timeBonus = this.difficulty === 'advanced' ? tb.advanced : this.difficulty === 'intermediate' ? tb.intermediate : 0;
        }
      }
      const mult = this.totalPairsFound > 0 ? this.turns / (this.totalPairsFound * 2) : 99;
      const fb = this.data.ranks.flipBonus.find((r) => mult <= r.mult) ?? this.data.ranks.flipBonus[this.data.ranks.flipBonus.length - 1];
      flipBonus = fb[this.difficulty];
      finalScore += timeBonus + flipBonus;
      this.score = finalScore;
      this.updateStatus();
    } else {
      sound.play('Con_GameOver');
      this.movie.reset(this.data.movies['UI/CONCENTRATION/PRO_LOSE.XML'], false);
    }

    const stats = recordGameResult('pairs', this.difficulty, won, finalScore, this.turns);
    const cur = stats.pairs[this.difficulty];
    const pctWon = cur.played > 0 ? Math.round((cur.won / cur.played) * 100) : 0;
    const rankIdx = Math.min(this.data.ranks.titles.length - 1, Math.floor(finalScore / 1500));

    this.ctx.modals.showGameEnd({
      won,
      title: won ? 'Purble Pairs — You Won!' : 'Purble Pairs — Time Up!',
      subtitle: won
        ? 'Congratulations! You cleared all boards!'
        : 'Sorry, you ran out of time. Better luck next time!',
      rows: [
        ['Tiles Turned', String(this.turns)],
        ...(won && !this.untimed ? [['Time Remaining Bonus', String(timeBonus)] as [string, string]] : []),
        ...(won ? [['Low Turns Bonus', String(flipBonus)] as [string, string]] : []),
        ['Final Score', String(finalScore)],
        ['High Score', String(cur.highScore)],
        ['Win Rate', `${pctWon}% (${cur.won}/${cur.played})`],
      ],
      rank: won ? this.data.ranks.titles[rankIdx] : undefined,
      onPlayAgain: () => this.startNewGame(),
      onMainMenu: () => this.ctx.goTown(),
    });
  }

  render(g: CanvasRenderingContext2D): void {
    const sp = this.data.sprites;
    g.drawImage(this.bgCache, 0, 0, 800, 496);

    // Card back style by current level (Shamrock -> Heart -> Smiley -> Gumdrop)
    const backIdx = Math.min(this.levelIdx, Math.max(0, this.data.cardBacks.length - 2));
    const backDef = this.data.cardBacks[backIdx];

    // Timer bar (1 drawImage call via pre-baked bar cache)
    if (!this.untimed && this.totalTime > 0) {
      const ratio = Math.max(0, Math.min(1, this.timeLeft / this.totalTime));
      const rows = Math.round(ratio * 226);
      if (rows > 0) {
        const barCanvas = ratio > 0.25 ? this.greenBarCache : this.redBarCache;
        const srcY = 226 - rows;
        g.drawImage(barCanvas, 0, srcY, 72, rows, 63, 232 - rows, 72, rows);
      }
    }

    // Jar collected tokens + glass foreground
    g.drawImage(this.jarCache, 15, 315, 120, 120);
    assets.drawSprite(g, sp, 'UI/CONCENTRATION/JAR_FOREGROUND.XML', 0, 0, 15, 315);

    // Sneak Peek coins
    for (let i = 0; i < this.sneakTokens; i++) {
      const tx = i * 44;
      const ty = 445;
      const animIdx = this.hoveredToken === i ? 1 : 0;
      assets.drawSprite(g, sp, 'UI/CONCENTRATION/SNEAKPEAKBUTTON.XML', animIdx, 0, tx, ty);
    }

    // Return to Main Menu button (x=700, y=440)
    assets.drawSprite(
      g,
      assets.shared!.sprites,
      'UI/PURBLEPLACE/RETURNTOMAINMENU.XML',
      this.pressedMenu ? 2 : this.hoveredMenu ? 1 : 0,
      0,
      700,
      440
    );

    // Tiles
    for (const t of this.tiles) {
      if (t.state === 'matched') {
        assets.drawSprite(g, sp, 'UI/CONCENTRATION/BLANKCARDBUTTON.XML', 0, 0, t.x, t.y, {
          scaleX: t.size / 144,
          scaleY: t.size / 150,
          alpha: 0.45,
          applyReg: false,
        });
        continue;
      }

      const scaleFactor = Math.abs(Math.cos(t.flip * Math.PI));
      const drawFace = t.flip >= 0.5;
      const cx = t.x + t.size / 2;
      const cy = t.y + t.size / 2;

      if (this.hoveredTile === t.index && t.state === 'down' && this.phase === 'playing') {
        assets.drawSprite(g, sp, 'UI/CONCENTRATION/CARD_GLOW.XML', 0, 0, t.x - 3, t.y - 3, {
          scaleX: (t.size + 6) / 150,
          scaleY: (t.size + 6) / 150,
          applyReg: false,
        });
      }

      if (scaleFactor > 0.995) {
        if (drawFace && t.card) {
          const cardSp = sp[t.card.sprite];
          if (cardSp) {
            assets.drawSprite(g, sp, t.card.sprite, 0, 0, t.x, t.y, {
              scaleX: t.size / cardSp.w,
              scaleY: t.size / cardSp.h,
              applyReg: false,
            });
          }
        } else {
          const bSp = sp[backDef.button];
          const animIdx = this.hoveredTile === t.index ? 1 : 0;
          if (bSp) {
            assets.drawSprite(g, sp, backDef.button, animIdx, 0, t.x, t.y, {
              scaleX: t.size / bSp.w,
              scaleY: t.size / bSp.h,
              applyReg: false,
            });
          }
        }
      } else {
        g.save();
        g.translate(cx, cy);
        g.scale(Math.max(0.05, scaleFactor), 1);
        if (drawFace && t.card) {
          const cardSp = sp[t.card.sprite];
          if (cardSp) {
            assets.drawSprite(g, sp, t.card.sprite, 0, 0, -t.size / 2, -t.size / 2, {
              scaleX: t.size / cardSp.w,
              scaleY: t.size / cardSp.h,
              applyReg: false,
            });
          }
        } else {
          const bSp = sp[backDef.button];
          const animIdx = this.hoveredTile === t.index ? 1 : 0;
          if (bSp) {
            assets.drawSprite(g, sp, backDef.button, animIdx, 0, -t.size / 2, -t.size / 2, {
              scaleX: t.size / bSp.w,
              scaleY: t.size / bSp.h,
              applyReg: false,
            });
          }
        }
        g.restore();
      }

      // Sneak Peek bonus sparkle overlay stays visible until matched or expired
      if (t.sneakIcon) {
        const pulse = 0.85 + 0.2 * Math.sin(t.sparkAge * 7);
        assets.drawSprite(
          g,
          sp,
          'UI/CONCENTRATION/SNEAKPEAKMINIICON.XML',
          0,
          0,
          t.x + t.size - 28,
          t.y + 4,
          { scaleX: 0.7 * pulse, scaleY: 0.7 * pulse, applyReg: false }
        );
      }
    }

    // Professor intro / board clear / win / lose overlay
    if (this.phase === 'intro' || this.phase === 'board_clear' || this.phase === 'won' || this.phase === 'lost') {
      this.movie.draw(g);
    }
    if (this.phase === 'won') {
      this.fireworks.draw(g);
    }
  }

  onPointerMove(x: number, y: number): string {
    this.hoveredMenu = x >= 700 && x <= 795 && y >= 440 && y <= 492;
    this.hoveredToken = -1;
    for (let i = 0; i < this.sneakTokens; i++) {
      const tx = i * 44;
      const ty = 445;
      if (x >= tx && x <= tx + 44 && y >= ty && y <= ty + 46) {
        this.hoveredToken = i;
        break;
      }
    }
    this.hoveredTile = -1;
    if (this.phase === 'playing') {
      for (const t of this.tiles) {
        if (t.state === 'down' && x >= t.x && x <= t.x + t.size && y >= t.y && y <= t.y + t.size) {
          this.hoveredTile = t.index;
          break;
        }
      }
    }
    return this.hoveredMenu || this.hoveredToken >= 0 || this.hoveredTile >= 0 ? 'pointer' : 'default';
  }

  onPointerDown(x: number, y: number, button: number): void {
    if (button !== 0) return;
    if (x >= 700 && x <= 795 && y >= 440 && y <= 492) {
      this.pressedMenu = true;
    }
  }

  onPointerUp(x: number, y: number, button: number): void {
    if (button !== 0) return;
    const wasMenu = this.pressedMenu;
    this.pressedMenu = false;
    if (wasMenu && x >= 700 && x <= 795 && y >= 440 && y <= 492) {
      sound.play('UI_BUTTON');
      this.ctx.goTown();
      return;
    }

    // Sneak Peek coin click
    if (this.phase === 'playing') {
      for (let i = 0; i < this.sneakTokens; i++) {
        const tx = i * 44;
        const ty = 445;
        if (x >= tx && x <= tx + 44 && y >= ty && y <= ty + 46) {
          this.sneakTokens -= 1;
          if (!this.untimed && this.totalTime > 0) {
            this.timeLeft = Math.max(1, this.timeLeft - 5);
          }
          this.phase = 'sneak';
          this.phaseTimer = 3.2;
          sound.play('Con_SneakPeek_Click');
          this.showTipKey('SneakPeak');
          return;
        }
      }
    }

    if (this.phase !== 'playing') return;

    // Tile click
    const hit = this.tiles.find(
      (t) => x >= t.x && x <= t.x + t.size && y >= t.y && y <= t.y + t.size
    );
    if (!hit) return;
    if (hit.state === 'matched') {
      this.showTipKey('BlankCard', true, 3);
      return;
    }
    if (hit.state !== 'down' || this.flipped.includes(hit.index)) return;

    hit.state = 'up';
    this.turns += 1;
    this.flipped.push(hit.index);
    sound.play('Con_TileFlip');

    if (this.flipped.length === 2) {
      const a = this.tiles[this.flipped[0]].card!;
      const b = this.tiles[this.flipped[1]].card!;
      const isMatch = a.id === b.id || a.type === 8 || b.type === 8;
      this.checkMismatch = !isMatch;
      this.phase = 'checking';
      this.phaseTimer = isMatch ? 0.52 : 0.85;
      if (!isMatch) {
        setTimeout(() => sound.play('Con_TileFlip_Incorrect'), 180);
      }
    }
  }
}
