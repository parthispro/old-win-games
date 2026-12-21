import type { Difficulty, GameOptions, MiniGameId, SavedGameEnvelope } from '../types/purble';
import { loadStats, resetAllStats } from '../core/storage';

const DIFF_META: Record<MiniGameId, { title: string; opts: { id: Difficulty; label: string; desc: string }[] }> = {
  pairs: {
    title: 'Purble Pairs',
    opts: [
      { id: 'beginner', label: 'Beginner', desc: '5×5 grid, easy images, untimed' },
      { id: 'intermediate', label: 'Intermediate', desc: '6×6 grid, 2 boards, challenging images' },
      { id: 'advanced', label: 'Advanced', desc: '8×8 grid, 4 boards, very challenging' },
    ],
  },
  cakes: {
    title: 'Comfy Cakes',
    opts: [
      { id: 'beginner', label: 'Beginner', desc: 'Easy 1-layer recipes, one cake at a time' },
      { id: 'intermediate', label: 'Intermediate', desc: 'Harder 2-layer recipes, multiple cakes' },
      { id: 'advanced', label: 'Advanced', desc: 'Hardest 3-layer recipes, multiple cakes' },
    ],
  },
  shop: {
    title: 'Purble Shop',
    opts: [
      { id: 'beginner', label: 'Beginner', desc: '3 features, 3 colors, unlimited guesses' },
      { id: 'intermediate', label: 'Intermediate', desc: '4 features, 4 colors, 7 guesses' },
      { id: 'advanced', label: 'Advanced', desc: '5 features, 5 colors, 13 guesses + color clues' },
    ],
  },
};

export class ModalHost {
  private container: HTMLElement;
  private activeModal: HTMLElement | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  close(): void {
    this.activeModal?.remove();
    this.activeModal = null;
  }

  get isOpen(): boolean {
    return this.activeModal !== null;
  }

  private open(title: string, bodyHtml: string, actionsHtml = ''): HTMLElement {
    this.close();
    const wrap = document.createElement('div');
    wrap.className = 'pp-modal-backdrop';
    wrap.innerHTML = `
      <div class="pp-modal" role="dialog" aria-modal="true" aria-label="${title}">
        <div class="pp-modal-head">
          <span>${title}</span>
          <button class="pp-tip-close" data-close-modal aria-label="Close">✕</button>
        </div>
        <div class="pp-modal-body">${bodyHtml}</div>
        ${actionsHtml ? `<div class="pp-modal-actions">${actionsHtml}</div>` : ''}
      </div>
    `;
    const openedAt = performance.now();
    let sawInteractionInside = false;
    const markInside = () => {
      sawInteractionInside = true;
    };
    wrap.addEventListener('pointerdown', markInside, true);
    wrap.addEventListener('mousedown', markInside, true);
    wrap.addEventListener('keydown', markInside, true);
    // Block orphaned click events from a canvas pointerup that opened this modal
    wrap.addEventListener(
      'click',
      (e) => {
        if (!sawInteractionInside && (e.detail > 0 || performance.now() - openedAt < 120)) {
          e.stopPropagation();
          e.preventDefault();
        }
      },
      true
    );
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap || (e.target as HTMLElement).closest('[data-close-modal]')) {
        this.close();
      }
    });
    this.container.appendChild(wrap);
    this.activeModal = wrap;
    return wrap;
  }

  showContinueOrNew(
    game: MiniGameId,
    saved: SavedGameEnvelope,
    alwaysContinue: boolean,
    onContinue: (setAlways: boolean) => void,
    onNew: (setAlways: boolean) => void
  ): void {
    const meta = DIFF_META[game];
    const diffLabel = saved.difficulty.charAt(0).toUpperCase() + saved.difficulty.slice(1);
    const el = this.open(
      `${meta.title} — Saved Game Found`,
      `<p style="margin:0 0 8px">You have a saved game in cache. What do you want to do?</p>
       <div class="pp-choice-list">
         <button class="pp-choice-btn selected" id="cont-saved">
           <span class="pp-choice-title">Continue Saved Game</span>
           <span class="pp-choice-sub">${diffLabel} &bull; ${saved.summary}</span>
         </button>
         <button class="pp-choice-btn" id="cont-new">
           <span class="pp-choice-title">Play New Game</span>
           <span class="pp-choice-sub">Ignore the saved game and start fresh</span>
         </button>
       </div>
       <label class="pp-check-row" style="margin-top:12px">
         <input type="checkbox" id="cont-always" ${alwaysContinue ? 'checked' : ''} />
         Always continue saved games automatically
       </label>`,
      `<button class="pp-secondary-btn" data-close-modal>Cancel</button>`
    );

    const getAlways = () => (el.querySelector('#cont-always') as HTMLInputElement).checked;
    el.querySelector('#cont-saved')?.addEventListener('click', () => {
      const always = getAlways();
      this.close();
      onContinue(always);
    });
    el.querySelector('#cont-new')?.addEventListener('click', () => {
      const always = getAlways();
      this.close();
      onNew(always);
    });
  }

  showDifficulty(
    game: MiniGameId,
    current: Difficulty,
    onSelect: (diff: Difficulty) => void
  ): void {
    const meta = DIFF_META[game];
    const buttons = meta.opts
      .map(
        (o) => `
      <button class="pp-choice-btn ${o.id === current ? 'selected' : ''}" data-diff="${o.id}">
        <span class="pp-choice-title">${o.label}</span>
        <span class="pp-choice-sub">${o.desc}</span>
      </button>`
      )
      .join('');

    const el = this.open(
      `${meta.title} — Select Difficulty`,
      `<p style="margin:0 0 8px">What difficulty level would you like to play?</p>
       <div class="pp-choice-list">${buttons}</div>`,
      `<button class="pp-secondary-btn" data-close-modal>Cancel</button>`
    );

    el.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const diff = btn.dataset.diff as Difficulty;
        this.close();
        onSelect(diff);
      });
    });
  }

  showOptions(
    activeGame: MiniGameId | null,
    options: GameOptions,
    onSave: (next: GameOptions, restartNeeded: boolean) => void
  ): void {
    const g = activeGame ?? 'pairs';
    const meta = DIFF_META[g];
    const curDiff = options.difficulties[g];
    const radios = meta.opts
      .map(
        (o) => `
      <label class="pp-choice-btn ${o.id === curDiff ? 'selected' : ''}" style="flex-direction:row;align-items:center;gap:10px;cursor:pointer">
        <input type="radio" name="opt-diff" value="${o.id}" ${o.id === curDiff ? 'checked' : ''} />
        <div>
          <div class="pp-choice-title">${o.label}</div>
          <div class="pp-choice-sub">${o.desc}</div>
        </div>
      </label>`
      )
      .join('');

    const extraCheck =
      g === 'pairs'
        ? `<label class="pp-check-row"><input type="checkbox" id="opt-untimed" ${options.pairsUntimed ? 'checked' : ''} /> Play with timer off in Intermediate &amp; Advanced</label>`
        : g === 'cakes'
          ? `<label class="pp-check-row"><input type="checkbox" id="opt-onecake" ${options.cakesOneAtATime ? 'checked' : ''} /> One cake at a time in Intermediate &amp; Advanced</label>`
          : '';

    const el = this.open(
      `${activeGame ? meta.title + ' ' : ''}Options`,
      `
      ${activeGame ? `<div style="font-weight:700;margin-bottom:4px">Difficulty</div><div class="pp-choice-list">${radios}</div><hr style="border:none;border-top:1px solid #c9ddf2;margin:12px 0" />` : ''}
      <div style="font-weight:700;margin-bottom:4px">Game Options</div>
      <label class="pp-check-row"><input type="checkbox" id="opt-sound" ${options.soundEnabled ? 'checked' : ''} /> Play sounds</label>
      <label class="pp-check-row"><input type="checkbox" id="opt-tips" ${options.showTips ? 'checked' : ''} /> Show gameplay tips</label>
      <label class="pp-check-row"><input type="checkbox" id="opt-always-cont" ${options.alwaysContinue ? 'checked' : ''} /> Always continue saved games</label>
      ${extraCheck}
      `,
      `
      <button class="pp-secondary-btn" data-close-modal>Cancel</button>
      <button class="pp-primary-btn" id="opt-ok">OK</button>
      `
    );

    el.querySelectorAll<HTMLInputElement>('input[name="opt-diff"]').forEach((r) => {
      r.addEventListener('change', () => {
        el.querySelectorAll('label.pp-choice-btn').forEach((l) => l.classList.remove('selected'));
        r.closest('label')?.classList.add('selected');
      });
    });

    el.querySelector('#opt-ok')?.addEventListener('click', () => {
      const next: GameOptions = {
        ...options,
        difficulties: { ...options.difficulties },
      };
      next.soundEnabled = (el.querySelector('#opt-sound') as HTMLInputElement).checked;
      next.showTips = (el.querySelector('#opt-tips') as HTMLInputElement).checked;
      next.alwaysContinue = (el.querySelector('#opt-always-cont') as HTMLInputElement).checked;
      const untimed = el.querySelector('#opt-untimed') as HTMLInputElement | null;
      if (untimed) next.pairsUntimed = untimed.checked;
      const onecake = el.querySelector('#opt-onecake') as HTMLInputElement | null;
      if (onecake) next.cakesOneAtATime = onecake.checked;

      let diffChanged = false;
      const chosen = el.querySelector<HTMLInputElement>('input[name="opt-diff"]:checked');
      if (activeGame && chosen && chosen.value !== curDiff) {
        next.difficulties[activeGame] = chosen.value as Difficulty;
        diffChanged = true;
      }
      this.close();
      onSave(next, diffChanged);
    });
  }

  showStats(initialGame: MiniGameId = 'pairs'): void {
    let selectedGame: MiniGameId = initialGame;
    let selectedDiff: Difficulty = 'beginner';

    const renderBody = () => {
      const stats = loadStats();
      const s = stats[selectedGame][selectedDiff];
      const pct = s.played > 0 ? Math.round((s.won / s.played) * 100) : 0;
      const avg = s.metricCount > 0 ? (s.metricSum / s.metricCount).toFixed(1) : '0';
      const metricName =
        selectedGame === 'pairs'
          ? 'Average tiles turned'
          : selectedGame === 'cakes'
            ? 'Average wrong cakes'
            : 'Average guesses';

      return `
        <div class="pp-tabs">
          <button class="pp-tab ${selectedGame === 'pairs' ? 'active' : ''}" data-g="pairs">Purble Pairs</button>
          <button class="pp-tab ${selectedGame === 'cakes' ? 'active' : ''}" data-g="cakes">Comfy Cakes</button>
          <button class="pp-tab ${selectedGame === 'shop' ? 'active' : ''}" data-g="shop">Purble Shop</button>
        </div>
        <div class="pp-tabs">
          <button class="pp-tab ${selectedDiff === 'beginner' ? 'active' : ''}" data-d="beginner">Beginner</button>
          <button class="pp-tab ${selectedDiff === 'intermediate' ? 'active' : ''}" data-d="intermediate">Intermediate</button>
          <button class="pp-tab ${selectedDiff === 'advanced' ? 'active' : ''}" data-d="advanced">Advanced</button>
        </div>
        <div class="pp-stat-grid">
          <span>Games played</span><span class="pp-stat-val">${s.played}</span>
          <span>Games won</span><span class="pp-stat-val">${s.won}</span>
          <span>Win percentage</span><span class="pp-stat-val">${pct}%</span>
          <span>High score</span><span class="pp-stat-val">${s.highScore}${s.highDate ? ` (${s.highDate})` : ''}</span>
          <span>${metricName}</span><span class="pp-stat-val">${avg}</span>
        </div>
      `;
    };

    const el = this.open(
      'Purble Place Statistics',
      renderBody(),
      `<button class="pp-secondary-btn" id="stats-reset">Reset All</button>
       <button class="pp-primary-btn" data-close-modal>Close</button>`
    );

    const bind = () => {
      const body = el.querySelector('.pp-modal-body')!;
      body.innerHTML = renderBody();
      body.querySelectorAll<HTMLButtonElement>('[data-g]').forEach((b) =>
        b.addEventListener('click', () => {
          selectedGame = b.dataset.g as MiniGameId;
          bind();
        })
      );
      body.querySelectorAll<HTMLButtonElement>('[data-d]').forEach((b) =>
        b.addEventListener('click', () => {
          selectedDiff = b.dataset.d as Difficulty;
          bind();
        })
      );
    };
    bind();

    el.querySelector('#stats-reset')?.addEventListener('click', () => {
      resetAllStats();
      bind();
    });
  }

  showHelp(activeGame: MiniGameId | null): void {
    const sections = `
      <p style="margin-top:0"><strong>Purble Place</strong> includes three classic puzzle and skill games:</p>
      <ul style="padding-left:18px;margin:8px 0">
        <li><strong>Purble Pairs (Schoolhouse):</strong> Flip tiles to find matching pairs before time runs out. Watch for special tiles: <em>Purble Chef</em> clears a cake pair, <em>Mixer</em> shuffles tiles, <em>Clock</em> adds time, <em>Wild Card</em> matches any tile, and <em>Sneak Peek</em> coins briefly reveal the board.</li>
        <li><strong>Comfy Cakes (Bakery):</strong> Watch the order on the TV screen and use the belt stations (Pan &rarr; Batter &rarr; Filling &rarr; Icing &rarr; Decoration &rarr; Final Touch) using the arrows or Left/Right keyboard keys. Match the exact cake and move it to the shipping platform!</li>
        <li><strong>Purble Shop (Shop):</strong> Deduce the hidden Purble behind the curtain! Click items on the shelves to dress your guess Purble, use the small checkboxes under items to mark Green Checks or Red X's, and press the green checkmark button to evaluate your guess. Press <strong>H</strong> or click Hint if stuck.</li>
      </ul>
      ${activeGame ? `<p style="margin-bottom:0;font-size:12px;color:#4a6080">Tip: Keyboard shortcuts &mdash; <strong>F2</strong> New Game, <strong>F3</strong> Main Menu, <strong>F4</strong> Statistics, <strong>F5</strong> Options.</p>` : ''}
    `;
    this.open('How to Play Purble Place', sections, `<button class="pp-primary-btn" data-close-modal>Got it</button>`);
  }

  showGameEnd(opts: {
    won: boolean;
    title: string;
    subtitle: string;
    rows: [string, string][];
    rank?: string;
    onPlayAgain: () => void;
    onMainMenu: () => void;
  }): void {
    const rowsHtml = opts.rows
      .map(([k, v]) => `<span>${k}</span><span class="pp-stat-val">${v}</span>`)
      .join('');
    const rankHtml = opts.rank
      ? `<div style="margin-top:10px;padding:8px 12px;border-radius:8px;background:#fff4d1;border:1px solid #ecc663;font-weight:700;text-align:center;color:#6c4b00">${opts.rank}</div>`
      : '';

    const el = this.open(
      opts.title,
      `<p style="margin:0 0 8px;font-weight:600">${opts.subtitle}</p>
       <div class="pp-stat-grid">${rowsHtml}</div>
       ${rankHtml}`,
      `<button class="pp-secondary-btn" id="end-menu">Main Menu</button>
       <button class="pp-primary-btn" id="end-again">Play Again</button>`
    );

    el.querySelector('#end-again')?.addEventListener('click', () => {
      this.close();
      opts.onPlayAgain();
    });
    el.querySelector('#end-menu')?.addEventListener('click', () => {
      this.close();
      opts.onMainMenu();
    });
  }
}
