import type { SharedManifest, SoundEntry } from '../types/purble';

export function assetUrl(relPath: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${relPath.replace(/^\/+/, '')}`;
}

export class SoundManager {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<AudioBuffer | null>>();
  private sounds: Record<string, SoundEntry> = {};
  private soundList: (SoundEntry | null)[] = [];
  public enabled = true;

  init(manifest: SharedManifest): void {
    this.sounds = manifest.sounds;
    this.soundList = manifest.soundList;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  preload(tags: string[]): void {
    for (const t of tags) {
      const entry = this.sounds[t];
      if (entry) void this.loadFile(entry.f);
    }
  }

  private loadFile(rel: string): Promise<AudioBuffer | null> {
    const existing = this.buffers.get(rel);
    if (existing) return Promise.resolve(existing);
    const inflight = this.loading.get(rel);
    if (inflight) return inflight;
    const ctx = this.ensureContext();
    if (!ctx) return Promise.resolve(null);

    const p = fetch(assetUrl(`purble-assets/${rel}`))
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('audio fetch failed'))))
      .then((buf) => ctx.decodeAudioData(buf))
      .then((decoded) => {
        this.buffers.set(rel, decoded);
        return decoded;
      })
      .catch(() => null)
      .finally(() => {
        this.loading.delete(rel);
      });
    this.loading.set(rel, p);
    return p;
  }

  play(tag: string, volumeScale = 1): void {
    const entry = this.sounds[tag];
    if (entry) void this.playEntry(entry, volumeScale);
  }

  playId(id: number, volumeScale = 1): void {
    const entry = this.soundList[id];
    if (entry) void this.playEntry(entry, volumeScale);
  }

  private async playEntry(entry: SoundEntry, volumeScale: number): Promise<void> {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const buffer = await this.loadFile(entry.f);
    if (!buffer || !this.enabled) return;
    try {
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      gain.gain.value = Math.min(1, Math.max(0.02, entry.v * volumeScale));
      src.buffer = buffer;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(0);
    } catch {
      // ignore playback issues when tab is backgrounded
    }
  }
}

export const sound = new SoundManager();
