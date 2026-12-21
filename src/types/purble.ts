export type Difficulty = 'beginner' | 'intermediate' | 'advanced';
export type MiniGameId = 'pairs' | 'cakes' | 'shop';

export interface SpriteAnim {
  s: string;
  x: number;
  y: number;
  fc: number;
  fpr: number;
}

export interface SpriteDef {
  w: number;
  h: number;
  rx: number;
  ry: number;
  a: SpriteAnim[];
}

export interface MovieInstance {
  i: string;
  // [frameNum, x?, y?, xscale?, yscale?, rotation?, alpha?]
  f: (number | null)[][];
}

export interface MovieDef {
  fc: number;
  fps: number;
  imgs: Record<string, string>;
  inst: MovieInstance[];
}

export interface SoundEntry {
  f: string;
  v: number;
}

export interface TipEntry {
  title: string;
  msg: string;
}

export interface SharedManifest {
  sheets: Record<string, string>;
  bg: Record<string, string>;
  sounds: Record<string, SoundEntry>;
  soundList: (SoundEntry | null)[];
  sprites: Record<string, SpriteDef>;
  clouds: MovieDef;
}

export interface PairsCardDef {
  id: number;
  type: number; // 0 normal, 1 happyChef, 2 sadChef, 3 blender, 4 tricky, 5 superTricky, 6 clock, 8 joker
  chef: boolean;
  sprite: string;
  desc: string;
}

export interface PairsBackDef {
  button: string;
  image: string;
  prog: string;
  movie: string;
  desc: string;
}

export interface PairsModeCfg {
  cols: number;
  rows: number;
  xSpacing: number;
  ySpacing: number;
  startTokens: number;
  numTricky: number;
  numSuperTricky: number;
  levels: { totalTime: number; cardPairs: string }[];
}

export interface PairsManifest {
  sprites: Record<string, SpriteDef>;
  cards: PairsCardDef[];
  cardBacks: PairsBackDef[];
  ranks: {
    titles: string[];
    timeBonus: { floor: number; ceil: number; advanced: number; intermediate: number }[];
    flipBonus: { mult: number; advanced: number; intermediate: number; beginner: number }[];
  };
  modes: Record<Difficulty, PairsModeCfg>;
  movies: Record<string, MovieDef>;
  tips: Record<string, TipEntry>;
}

export interface CakesToolButton {
  name: string;
  x: number;
  y: number;
  type: number;
  sprite: string;
  label: string;
}

export interface CakesManifest {
  sprites: Record<string, SpriteDef>;
  vars: Record<string, string>;
  layers: { delta: number; sprite: string }[][];
  glazeLayers: { delta: number; sprite: string }[][];
  decCoords: Record<string, Record<string, { x: number; y: number }[]>>;
  tools: { path: string; buttons: CakesToolButton[] }[];
  movies: Record<string, MovieDef>;
  tips: Record<string, TipEntry>;
}

export interface ShopFeatureInfo {
  x: number;
  y: number;
  sprite: string;
  icon: string;
  sound: number;
}

export interface ShopTemplate {
  id: number;
  body: {
    x: number;
    y: number;
    stageX: number;
    stageY: number;
    sprite: string;
    mysteryX: number;
    mysteryY: number;
    mysterySprite: string;
  };
  features: Record<string, ShopFeatureInfo>;
}

export interface ShopCabinetBtn {
  x: number;
  y: number;
  cbx: number;
  cby: number;
  button: string;
  glow: string;
}

export interface ShopManifest {
  sprites: Record<string, SpriteDef>;
  constants: Record<string, number>;
  cabinet: {
    stones: { name: string; x: number; y: number; sprite: string }[];
    shelves: {
      name: string;
      x: number;
      y: number;
      itemsY: number;
      sprite: string;
      items: Record<string, number>;
    }[];
    buttons: Record<string, ShopCabinetBtn>;
  };
  templates: ShopTemplate[];
  winMovie: MovieDef;
  tips: Record<string, TipEntry>;
}

export interface GameOptions {
  soundEnabled: boolean;
  showTips: boolean;
  pairsUntimed: boolean;
  cakesOneAtATime: boolean;
  alwaysContinue: boolean;
  difficulties: Record<MiniGameId, Difficulty>;
}

export interface SavedGameEnvelope<T = unknown> {
  game: MiniGameId;
  difficulty: Difficulty;
  summary: string;
  updatedAt: string;
  state: T;
}

export interface DiffStats {
  played: number;
  won: number;
  highScore: number;
  highDate: string;
  metricSum: number; // total turns / incorrect cakes / guesses across completed games
  metricCount: number;
}

export type StatsStore = Record<MiniGameId, Record<Difficulty, DiffStats>>;
