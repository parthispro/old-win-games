import { assets } from '../core/assets';
import { sound } from '../core/audio';
import { loadOptions, saveOptions } from '../core/storage';
import { ModalHost } from '../game/ModalManager';
import type { GameScene, SceneContext } from '../game/SceneTypes';
import { TownHub } from '../game/TownHub';
import type { Difficulty, GameOptions, MiniGameId } from '../types/purble';

export async function mountPurblePlacePage(
  root: HTMLElement,
  onGoHome: () => void
): Promise<() => void> {
  let options: GameOptions = loadOptions();
  sound.enabled = options.soundEnabled;

  root.innerHTML = `
    <div class="pp-page">
      <div class="pp-frame" id="pp-frame">
        <div class="pp-menubar">
          <div class="pp-menu-left">
            <span class="pp-brand">Purble Place</span>
            <button class="pp-btn" id="pp-main" style="display:none">Main Menu</button>
            <button class="pp-btn pp-btn-accent" id="pp-new" style="display:none">New Game</button>
            <button class="pp-btn" id="pp-hint" style="display:none">Hint (H)</button>
            <button class="pp-btn" id="pp-opts">Options</button>
            <button class="pp-btn" id="pp-stats">Statistics</button>
            <button class="pp-btn" id="pp-help">Help</button>
          </div>
          <div class="pp-menu-right">
            <span class="pp-status-pill" id="pp-status">Loading...</span>
            <button class="pp-btn" id="pp-sound">${options.soundEnabled ? 'Sound: On' : 'Sound: Off'}</button>
            <button class="pp-btn" id="pp-fs" title="Toggle Fullscreen">Fullscreen</button>
            <button class="pp-btn" id="pp-exit">Home</button>
          </div>
        </div>
        <div class="pp-stage-wrap" id="pp-stage">
          <canvas class="pp-canvas" id="pp-canvas" width="1600" height="992"></canvas>
          <div class="pp-loading-overlay" id="pp-loading">
            <div class="pp-spinner"></div>
            <span id="pp-loading-text">Loading Purble Place...</span>
          </div>
        </div>
      </div>
    </div>
  `;

  const frameEl = root.querySelector('#pp-frame') as HTMLElement;
  const stage = root.querySelector('#pp-stage') as HTMLElement;
  const canvas = root.querySelector('#pp-canvas') as HTMLCanvasElement;
  const loadingEl = root.querySelector('#pp-loading') as HTMLElement;
  const loadingText = root.querySelector('#pp-loading-text') as HTMLElement;
  const statusEl = root.querySelector('#pp-status') as HTMLElement;
  const btnMain = root.querySelector('#pp-main') as HTMLButtonElement;
  const btnNew = root.querySelector('#pp-new') as HTMLButtonElement;
  const btnHint = root.querySelector('#pp-hint') as HTMLButtonElement;
  const btnOpts = root.querySelector('#pp-opts') as HTMLButtonElement;
  const btnStats = root.querySelector('#pp-stats') as HTMLButtonElement;
  const btnHelp = root.querySelector('#pp-help') as HTMLButtonElement;
  const btnSound = root.querySelector('#pp-sound') as HTMLButtonElement;
  const btnFs = root.querySelector('#pp-fs') as HTMLButtonElement;
  const btnExit = root.querySelector('#pp-exit') as HTMLButtonElement;

  // Native 2x HD backing resolution (1600x992) matching the X2 artwork
  const RENDER_SCALE = 2;
  canvas.width = 800 * RENDER_SCALE;
  canvas.height = 496 * RENDER_SCALE;
  const g = canvas.getContext('2d', { alpha: false })!;
  g.scale(RENDER_SCALE, RENDER_SCALE);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';

  const fitCanvas = () => {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (w <= 0 || h <= 0) return;
    const scale = Math.min(w / 800, h / 496);
    canvas.style.width = `${Math.floor(800 * scale)}px`;
    canvas.style.height = `${Math.floor(496 * scale)}px`;
  };
  const ro = new ResizeObserver(fitCanvas);
  ro.observe(stage);
  fitCanvas();

  const modals = new ModalHost(stage);
  let activeGameId: MiniGameId | null = null;
  let currentScene: GameScene | null = null;
  let tipEl: HTMLElement | null = null;
  let tipTimeout: number | null = null;
  let destroyed = false;
  let rafId = 0;

  const clearTip = () => {
    if (tipTimeout !== null) {
      window.clearTimeout(tipTimeout);
      tipTimeout = null;
    }
    tipEl?.remove();
    tipEl = null;
  };

  const showTip = (title: string, msg: string, isError = false, durationSec = 5) => {
    if (!options.showTips && !isError) return;
    clearTip();
    const div = document.createElement('div');
    div.className = `pp-tip-toast${isError ? ' error' : ''}`;
    div.innerHTML = `
      <div><span class="pp-tip-title">${title}:</span>${msg}</div>
      <button class="pp-tip-close" aria-label="Close tip">✕</button>
    `;
    div.addEventListener('click', clearTip);
    stage.appendChild(div);
    tipEl = div;
    if (durationSec > 0) {
      tipTimeout = window.setTimeout(clearTip, durationSec * 1000);
    }
  };

  const ctx: SceneContext = {
    get options() {
      return options;
    },
    modals,
    showTip,
    clearTip,
    setStatus: (text) => {
      statusEl.textContent = text;
    },
    setToolbar: ({ canNewGame, canHint, gameId }) => {
      activeGameId = gameId;
      btnMain.style.display = gameId ? '' : 'none';
      btnNew.style.display = canNewGame ? '' : 'none';
      btnHint.style.display = canHint ? '' : 'none';
    },
    setAlwaysContinue: (val) => {
      options = { ...options, alwaysContinue: val };
      saveOptions(options);
    },
    openGame: async (gameId, diff, saved) => {
      if (diff && options.difficulties[gameId] !== diff) {
        options.difficulties[gameId] = diff;
        saveOptions(options);
      }
      clearTip();
      modals.close();
      loadingText.textContent =
        gameId === 'pairs'
          ? 'Loading Purble Pairs...'
          : gameId === 'cakes'
            ? 'Loading Comfy Cakes...'
            : 'Loading Purble Shop...';
      loadingEl.style.display = 'flex';
      try {
        const chosenDiff: Difficulty = saved?.difficulty ?? diff ?? options.difficulties[gameId];
        currentScene?.saveProgress?.();
        currentScene?.saveProgress?.();
    currentScene?.destroy?.();
    window.removeEventListener('beforeunload', onBeforeUnload);
        if (gameId === 'pairs') {
          const [data, mod] = await Promise.all([assets.loadPairs(), import('../game/PairsGame')]);
          if (destroyed) return;
          currentScene = new mod.PairsGame(ctx, data, chosenDiff, saved as never);
        } else if (gameId === 'cakes') {
          const [data, mod] = await Promise.all([assets.loadCakes(), import('../game/CakesGame')]);
          if (destroyed) return;
          currentScene = new mod.CakesGame(ctx, data, chosenDiff, saved as never);
        } else {
          const [data, mod] = await Promise.all([assets.loadShop(), import('../game/ShopGame')]);
          if (destroyed) return;
          currentScene = new mod.ShopGame(ctx, data, chosenDiff, saved as never);
        }
      } catch (err) {
        console.error('Failed to open game:', gameId, err);
        if (!destroyed) {
          showTip('Load Error', 'Could not open this game. Please refresh the page and try again.', true, 6);
        }
      } finally {
        if (!destroyed) loadingEl.style.display = 'none';
      }
    },
    goTown: () => {
      clearTip();
      modals.close();
      currentScene?.saveProgress?.();
      currentScene?.saveProgress?.();
    currentScene?.destroy?.();
    window.removeEventListener('beforeunload', onBeforeUnload);
      currentScene = new TownHub(ctx);
    },
    goHome: () => {
      currentScene?.saveProgress?.();
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      onGoHome();
    },
  };

  await assets.loadShared();
  if (destroyed) return () => {};

  loadingEl.style.display = 'none';
  currentScene = new TownHub(ctx);

  const toStageCoords = (e: PointerEvent): [number, number] => {
    const rect = canvas.getBoundingClientRect();
    return [((e.clientX - rect.left) / rect.width) * 800, ((e.clientY - rect.top) / rect.height) * 496];
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!currentScene || modals.isOpen) return;
    const [x, y] = toStageCoords(e);
    canvas.style.cursor = currentScene.onPointerMove(x, y);
  };
  const onPointerDown = (e: PointerEvent) => {
    if (!currentScene || modals.isOpen) return;
    const [x, y] = toStageCoords(e);
    currentScene.onPointerDown(x, y, e.button);
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!currentScene || modals.isOpen) return;
    e.preventDefault();
    const [x, y] = toStageCoords(e);
    currentScene.onPointerUp(x, y, e.button);
  };
  const onBeforeUnload = () => {
    currentScene?.saveProgress?.();
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  const onContextMenu = (e: MouseEvent) => e.preventDefault();

  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('contextmenu', onContextMenu);

  btnMain.addEventListener('click', () => {
    sound.play('UI_BUTTON');
    ctx.goTown();
  });
  btnNew.addEventListener('click', () => {
    sound.play('UI_BUTTON');
    currentScene?.newGame?.();
  });
  btnHint.addEventListener('click', () => {
    currentScene?.hint?.();
  });
  btnOpts.addEventListener('click', () => {
    sound.play('UI_BUTTON');
    modals.showOptions(activeGameId, options, (next, diffChanged) => {
      options = next;
      saveOptions(options);
      sound.enabled = options.soundEnabled;
      btnSound.textContent = options.soundEnabled ? 'Sound: On' : 'Sound: Off';
      currentScene?.onOptionsChanged?.();
      if (diffChanged && activeGameId) {
        currentScene?.newGame?.();
      }
    });
  });
  btnStats.addEventListener('click', () => {
    sound.play('UI_BUTTON');
    modals.showStats(activeGameId ?? 'pairs');
  });
  btnHelp.addEventListener('click', () => {
    sound.play('UI_BUTTON');
    modals.showHelp(activeGameId);
  });
  btnSound.addEventListener('click', () => {
    options = { ...options, soundEnabled: !options.soundEnabled };
    saveOptions(options);
    sound.enabled = options.soundEnabled;
    btnSound.textContent = options.soundEnabled ? 'Sound: On' : 'Sound: Off';
    if (options.soundEnabled) sound.play('UI_BUTTON');
  });

  const syncFsLabel = () => {
    btnFs.textContent = document.fullscreenElement ? 'Exit Full' : 'Fullscreen';
  };
  btnFs.addEventListener('click', () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void (frameEl.requestFullscreen?.() ?? document.documentElement.requestFullscreen?.())?.catch(() => {});
    }
  });
  document.addEventListener('fullscreenchange', syncFsLabel);

  btnExit.addEventListener('click', () => {
    sound.play('UI_BUTTON');
    ctx.goHome();
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'F2' && activeGameId) {
      e.preventDefault();
      currentScene?.newGame?.();
    } else if (e.key === 'F3' && activeGameId) {
      e.preventDefault();
      ctx.goTown();
    } else if (e.key === 'F4') {
      e.preventDefault();
      modals.showStats(activeGameId ?? 'pairs');
    } else if (e.key === 'F5') {
      e.preventDefault();
      btnOpts.click();
    } else if (e.key === 'F1') {
      e.preventDefault();
      modals.showHelp(activeGameId);
    } else if (e.key === 'F11') {
      e.preventDefault();
      btnFs.click();
    } else if (!modals.isOpen) {
      currentScene?.onKeyDown?.(e);
    }
  };
  window.addEventListener('keydown', onKeyDown);

  let last = performance.now();
  const frame = (now: number) => {
    if (destroyed) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (currentScene) {
      currentScene.update(dt);
      currentScene.render(g);
    }
    rafId = window.requestAnimationFrame(frame);
  };
  rafId = window.requestAnimationFrame(frame);

  return () => {
    destroyed = true;
    ro.disconnect();
    window.cancelAnimationFrame(rafId);
    clearTip();
    modals.close();
    currentScene?.saveProgress?.();
    currentScene?.destroy?.();
    window.removeEventListener('beforeunload', onBeforeUnload);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('contextmenu', onContextMenu);
    document.removeEventListener('fullscreenchange', syncFsLabel);
    window.removeEventListener('keydown', onKeyDown);
  };
}
