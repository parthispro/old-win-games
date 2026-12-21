import { assetUrl, sound } from './audio';
import type {
  CakesManifest,
  PairsManifest,
  SharedManifest,
  ShopManifest,
  SpriteDef,
} from '../types/purble';

export class AssetStore {
  public shared: SharedManifest | null = null;
  public pairs: PairsManifest | null = null;
  public cakes: CakesManifest | null = null;
  public shop: ShopManifest | null = null;

  private images = new Map<string, HTMLImageElement>();
  private imgPromises = new Map<string, Promise<HTMLImageElement | null>>();
  private sharedPromise: Promise<SharedManifest> | null = null;
  private modulePromises = new Map<string, Promise<unknown>>();

  loadImage(rel: string): Promise<HTMLImageElement | null> {
    const cached = this.images.get(rel);
    if (cached) return Promise.resolve(cached);
    const inflight = this.imgPromises.get(rel);
    if (inflight) return inflight;

    const p = new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.images.set(rel, img);
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = assetUrl(`purble-assets/${rel}`);
    }).finally(() => {
      this.imgPromises.delete(rel);
    });
    this.imgPromises.set(rel, p);
    return p;
  }

  getImage(rel: string): HTMLImageElement | undefined {
    return this.images.get(rel);
  }

  async loadShared(): Promise<SharedManifest> {
    if (this.shared) return this.shared;
    if (this.sharedPromise) return this.sharedPromise;

    this.sharedPromise = fetch(assetUrl('purble-assets/data/shared.json'))
      .then((r) => {
        if (!r.ok) throw new Error('Failed to load shared.json');
        return r.json() as Promise<SharedManifest>;
      })
      .then(async (manifest) => {
        this.shared = manifest;
        sound.init(manifest);
        await Promise.all([
          this.loadImage(manifest.bg.purble_bg),
          this.loadImage(manifest.bg.purble_fg),
          this.loadImage(manifest.sheets.purbleplacebuttonsheet18),
          this.loadImage(manifest.sheets.tipssheet34),
        ]);
        sound.preload(['UI_BUTTON', 'UI_SELECT', 'BAD_MOVE']);
        return manifest;
      });
    return this.sharedPromise;
  }

  private async preloadSprites(sprites: Record<string, SpriteDef>, extraBgs: string[]): Promise<void> {
    const shared = await this.loadShared();
    const toLoad = new Set<string>(extraBgs);
    for (const sp of Object.values(sprites)) {
      for (const a of sp.a) {
        const sheetRel = shared.sheets[a.s];
        if (sheetRel) toLoad.add(sheetRel);
      }
    }
    await Promise.all([...toLoad].map((rel) => this.loadImage(rel)));
  }

  async loadPairs(): Promise<PairsManifest> {
    if (this.pairs) return this.pairs;
    const key = 'pairs';
    if (!this.modulePromises.has(key)) {
      this.modulePromises.set(
        key,
        fetch(assetUrl('purble-assets/data/pairs.json'))
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status} loading pairs.json`);
            return r.json() as Promise<PairsManifest>;
          })
          .then(async (data) => {
            const shared = await this.loadShared();
            await this.preloadSprites(data.sprites, [
              shared.bg.pairs_bg,
              shared.bg.pairs_board,
              shared.bg.mini_star,
              shared.bg.sparkle_y,
            ]);
            this.pairs = data;
            return data;
          })
          .catch((err) => {
            this.modulePromises.delete(key);
            throw err;
          })
      );
    }
    return this.modulePromises.get(key) as Promise<PairsManifest>;
  }

  async loadCakes(): Promise<CakesManifest> {
    if (this.cakes) return this.cakes;
    const key = 'cakes';
    if (!this.modulePromises.has(key)) {
      this.modulePromises.set(
        key,
        fetch(assetUrl('purble-assets/data/cakes.json'))
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status} loading cakes.json`);
            return r.json() as Promise<CakesManifest>;
          })
          .then(async (data) => {
            const shared = await this.loadShared();
            await this.preloadSprites(data.sprites, [shared.bg.cakes_bg]);
            this.cakes = data;
            return data;
          })
          .catch((err) => {
            this.modulePromises.delete(key);
            throw err;
          })
      );
    }
    return this.modulePromises.get(key) as Promise<CakesManifest>;
  }

  async loadShop(): Promise<ShopManifest> {
    if (this.shop) return this.shop;
    const key = 'shop';
    if (!this.modulePromises.has(key)) {
      this.modulePromises.set(
        key,
        fetch(assetUrl('purble-assets/data/shop.json'))
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status} loading shop.json`);
            return r.json() as Promise<ShopManifest>;
          })
          .then(async (data) => {
            const shared = await this.loadShared();
            await this.preloadSprites(data.sprites, [shared.bg.shop_bg]);
            this.shop = data;
            return data;
          })
          .catch((err) => {
            this.modulePromises.delete(key);
            throw err;
          })
      );
    }
    return this.modulePromises.get(key) as Promise<ShopManifest>;
  }

  resolveSheetImage(sheetKey: string): HTMLImageElement | undefined {
    const shared = this.shared;
    if (!shared) return undefined;
    const rel = shared.sheets[sheetKey];
    if (rel) return this.images.get(rel);
    return undefined;
  }

  drawBg(ctx: CanvasRenderingContext2D, bgKey: string, x = 0, y = 0, w?: number, h?: number): void {
    const rel = this.shared?.bg[bgKey];
    if (!rel) return;
    const img = this.images.get(rel);
    if (!img) return;
    if (w !== undefined && h !== undefined) {
      ctx.drawImage(img, x, y, w, h);
    } else {
      ctx.drawImage(img, x, y);
    }
  }

  drawSprite(
    ctx: CanvasRenderingContext2D,
    sprites: Record<string, SpriteDef>,
    key: string,
    animIdx: number,
    frameIdx: number,
    x: number,
    y: number,
    opts?: { scaleX?: number; scaleY?: number; alpha?: number; applyReg?: boolean }
  ): void {
    const sp = sprites[key] ?? this.shared?.sprites[key];
    if (!sp || sp.a.length === 0) return;
    const anim = sp.a[Math.max(0, Math.min(animIdx, sp.a.length - 1))];
    const img = this.resolveSheetImage(anim.s);
    if (!img) return;

    const f = Math.max(0, Math.min(Math.floor(frameIdx), anim.fc - 1));
    const col = f % anim.fpr;
    const row = Math.floor(f / anim.fpr);
    const sx = anim.x + col * (sp.w + 2);
    const sy = anim.y + row * (sp.h + 2);

    const applyReg = opts?.applyReg ?? true;
    const dx = applyReg ? x - sp.rx : x;
    const dy = applyReg ? y - sp.ry : y;
    const sxScale = opts?.scaleX ?? 1;
    const syScale = opts?.scaleY ?? 1;
    const alpha = opts?.alpha;

    if (alpha === undefined || alpha >= 1) {
      ctx.drawImage(img, sx, sy, sp.w, sp.h, dx, dy, sp.w * sxScale, sp.h * syScale);
      return;
    }
    if (alpha <= 0) return;

    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * alpha;
    ctx.drawImage(img, sx, sy, sp.w, sp.h, dx, dy, sp.w * sxScale, sp.h * syScale);
    ctx.globalAlpha = prevAlpha;
  }
}

export const assets = new AssetStore();
