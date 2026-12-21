import type { Difficulty, DiffStats, GameOptions, MiniGameId, StatsStore } from '../types/purble';

const OPTIONS_KEY = 'purble_place_options_v1';
const STATS_KEY = 'purble_place_stats_v1';

const emptyDiff = (): DiffStats => ({
  played: 0,
  won: 0,
  highScore: 0,
  highDate: '',
  metricSum: 0,
  metricCount: 0,
});

const emptyGameStats = (): Record<Difficulty, DiffStats> => ({
  beginner: emptyDiff(),
  intermediate: emptyDiff(),
  advanced: emptyDiff(),
});

export const defaultOptions = (): GameOptions => ({
  soundEnabled: true,
  showTips: true,
  pairsUntimed: false,
  cakesOneAtATime: false,
  difficulties: {
    pairs: 'beginner',
    cakes: 'beginner',
    shop: 'beginner',
  },
});

export function loadOptions(): GameOptions {
  try {
    const raw = localStorage.getItem(OPTIONS_KEY);
    if (!raw) return defaultOptions();
    const parsed = JSON.parse(raw) as Partial<GameOptions>;
    const def = defaultOptions();
    return {
      soundEnabled: parsed.soundEnabled ?? def.soundEnabled,
      showTips: parsed.showTips ?? def.showTips,
      pairsUntimed: parsed.pairsUntimed ?? def.pairsUntimed,
      cakesOneAtATime: parsed.cakesOneAtATime ?? def.cakesOneAtATime,
      difficulties: {
        ...def.difficulties,
        ...(parsed.difficulties || {}),
      },
    };
  } catch {
    return defaultOptions();
  }
}

export function saveOptions(opts: GameOptions): void {
  try {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(opts));
  } catch {
    // ignore storage quota errors
  }
}

export function loadStats(): StatsStore {
  const base: StatsStore = {
    pairs: emptyGameStats(),
    cakes: emptyGameStats(),
    shop: emptyGameStats(),
  };
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<StatsStore>;
    (['pairs', 'cakes', 'shop'] as MiniGameId[]).forEach((g) => {
      (['beginner', 'intermediate', 'advanced'] as Difficulty[]).forEach((d) => {
        if (parsed[g]?.[d]) {
          base[g][d] = { ...emptyDiff(), ...parsed[g][d] };
        }
      });
    });
    return base;
  } catch {
    return base;
  }
}

export function recordGameResult(
  game: MiniGameId,
  diff: Difficulty,
  won: boolean,
  score: number,
  metricValue?: number
): StatsStore {
  const stats = loadStats();
  const s = stats[game][diff];
  s.played += 1;
  if (won) {
    s.won += 1;
    if (score >= s.highScore) {
      s.highScore = score;
      s.highDate = new Date().toISOString().slice(0, 10);
    }
  }
  if (typeof metricValue === 'number') {
    s.metricSum += metricValue;
    s.metricCount += 1;
  }
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {
    // ignore
  }
  return stats;
}

export function resetAllStats(): StatsStore {
  const fresh: StatsStore = {
    pairs: emptyGameStats(),
    cakes: emptyGameStats(),
    shop: emptyGameStats(),
  };
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(fresh));
  } catch {
    // ignore
  }
  return fresh;
}
