import { assetUrl } from '../core/audio';

export function renderHomePage(root: HTMLElement, onNavigate: (path: string) => void): () => void {
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const targetHref = `${normalizedBase}Purble-Place`;

  root.innerHTML = `
    <main class="home-shell">
      <header class="home-header">
        <h1 class="home-title">Choose a Game</h1>
      </header>

      <section class="home-grid" aria-label="Available Games">
        <a class="game-tile" href="${targetHref}" id="purble-place-card" aria-label="Play Purble Place">
          <div class="game-tile-img-wrap">
            <img
              class="game-tile-img"
              src="${assetUrl('purble-place.png')}"
              alt="Purble Place"
              width="256"
              height="256"
            />
          </div>
          <h2 class="game-tile-title">Purble Place</h2>
          <p class="game-tile-desc">Purble Pairs &bull; Comfy Cakes &bull; Purble Shop</p>
          <span class="game-tile-cta">Play Now</span>
        </a>
      </section>
    </main>
  `;

  const card = root.querySelector('#purble-place-card');
  const onClick = (e: Event) => {
    e.preventDefault();
    onNavigate('/Purble-Place');
  };
  card?.addEventListener('click', onClick);

  return () => {
    card?.removeEventListener('click', onClick);
  };
}
