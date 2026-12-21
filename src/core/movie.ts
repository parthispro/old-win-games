import type { MovieDef, SpriteDef } from '../types/purble';
import { assets } from './assets';

interface FrameState {
  x: number;
  y: number;
  xs: number;
  ys: number;
  rot: number;
  alpha: number;
}

interface CompiledInstance {
  spKey: string;
  sp: SpriteDef;
  imgKey: string;
  // Dense per-frame lookup built once so draw() is O(1)
  timeline: (FrameState | null)[];
}

export class MoviePlayer {
  public elapsed = 0;
  public finished = false;
  public loop = true;
  private movie!: MovieDef;
  private sprites: Record<string, SpriteDef>;
  private compiled: CompiledInstance[] = [];
  private lastFrameDrawn = -1;

  constructor(movie: MovieDef, sprites: Record<string, SpriteDef>, loop = true) {
    this.sprites = sprites;
    this.reset(movie, loop);
  }

  reset(movie?: MovieDef, loop?: boolean): void {
    if (movie) {
      this.movie = movie;
      this.compile();
    }
    if (loop !== undefined) this.loop = loop;
    this.elapsed = 0;
    this.finished = false;
    this.lastFrameDrawn = -1;
  }

  private compile(): void {
    const fc = Math.max(1, this.movie.fc);
    this.compiled = [];
    for (const inst of this.movie.inst) {
      const spKey = this.movie.imgs[inst.i];
      if (!spKey) continue;
      const sp = this.sprites[spKey] ?? assets.shared?.sprites[spKey];
      if (!sp || sp.a.length === 0) continue;

      const timeline: (FrameState | null)[] = new Array(fc).fill(null);
      const cur: FrameState = { x: 0, y: 0, xs: 100, ys: 100, rot: 0, alpha: 100 };
      let started = false;
      let kfIdx = 0;
      const kfs = inst.f;

      for (let f = 0; f < fc; f++) {
        while (kfIdx < kfs.length && (kfs[kfIdx][0] ?? 0) <= f) {
          const fr = kfs[kfIdx];
          started = true;
          if (fr[1] !== undefined && fr[1] !== null) cur.x = fr[1];
          if (fr[2] !== undefined && fr[2] !== null) cur.y = fr[2];
          if (fr[3] !== undefined && fr[3] !== null) cur.xs = fr[3];
          if (fr[4] !== undefined && fr[4] !== null) cur.ys = fr[4];
          if (fr[5] !== undefined && fr[5] !== null) cur.rot = fr[5];
          if (fr[6] !== undefined && fr[6] !== null) cur.alpha = fr[6];
          kfIdx++;
        }
        if (started && cur.alpha > 0.5) {
          timeline[f] = { ...cur };
        }
      }

      this.compiled.push({
        spKey,
        sp,
        imgKey: sp.a[0].s,
        timeline,
      });
    }
  }

  update(dt: number): boolean {
    if (this.finished) return false;
    this.elapsed += dt;
    const fps = this.movie.fps || 12;
    const duration = this.movie.fc / fps;
    if (duration <= 0) {
      this.finished = true;
      return false;
    }
    if (this.elapsed >= duration) {
      if (this.loop) {
        this.elapsed %= duration;
      } else {
        this.elapsed = duration;
        this.finished = true;
      }
    }
    const cf = this.currentFrame;
    const changed = cf !== this.lastFrameDrawn;
    return changed;
  }

  get currentFrame(): number {
    const f = Math.floor(this.elapsed * (this.movie.fps || 12));
    return Math.min(this.movie.fc - 1, Math.max(0, f));
  }

  draw(
    ctx: CanvasRenderingContext2D,
    offsetX = 0,
    offsetY = 0,
    transformY?: (y: number, h: number) => number
  ): void {
    const frame = this.currentFrame;
    this.lastFrameDrawn = frame;

    for (const item of this.compiled) {
      const state = item.timeline[frame];
      if (!state) continue;
      const img = assets.resolveSheetImage(item.imgKey);
      if (!img) continue;

      const sp = item.sp;
      const anim = sp.a[0];
      const drawY = transformY ? transformY(state.y, sp.h) : state.y;

      if (state.rot === 0 && state.xs === 100 && state.ys === 100 && state.alpha >= 99.5) {
        ctx.drawImage(
          img,
          anim.x,
          anim.y,
          sp.w,
          sp.h,
          offsetX + state.x - sp.rx,
          offsetY + drawY - sp.ry,
          sp.w,
          sp.h
        );
        continue;
      }

      ctx.save();
      if (state.alpha < 99.5) {
        ctx.globalAlpha *= state.alpha / 100;
      }
      ctx.translate(offsetX + state.x, offsetY + drawY);
      if (state.rot !== 0) {
        ctx.rotate((state.rot * Math.PI) / 180);
      }
      if (state.xs !== 100 || state.ys !== 100) {
        ctx.scale(state.xs / 100, state.ys / 100);
      }
      ctx.drawImage(img, anim.x, anim.y, sp.w, sp.h, -sp.rx, -sp.ry, sp.w, sp.h);
      ctx.restore();
    }
  }
}
