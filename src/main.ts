import './styles.css';
import { renderHomePage } from './pages/HomePage';

const app = document.getElementById('app')!;
const rawBase = import.meta.env.BASE_URL || '/';
const BASE = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

let cleanup: (() => void) | null = null;
let routeSeq = 0;

function getRoute(): '/' | '/Purble-Place' {
  let path = window.location.pathname;
  if (BASE !== '/' && path.startsWith(BASE.slice(0, -1))) {
    path = path.slice(BASE.length - 1) || '/';
  }
  const clean = path.replace(/\/+$/, '') || '/';
  if (clean.toLowerCase() === '/purble-place') {
    return '/Purble-Place';
  }
  return '/';
}

async function renderRoute(): Promise<void> {
  const seq = ++routeSeq;
  cleanup?.();
  cleanup = null;

  const route = getRoute();
  if (route === '/Purble-Place') {
    document.title = 'Purble Place — Old Windows Games';
    const { mountPurblePlacePage } = await import('./pages/PurblePlacePage');
    if (seq !== routeSeq) return;
    cleanup = await mountPurblePlacePage(app, () => navigate('/'));
  } else {
    document.title = 'Old Windows Games — Choose a Game';
    cleanup = renderHomePage(app, navigate);
  }
}

function navigate(route: '/' | '/Purble-Place' | string): void {
  const target = route === '/Purble-Place' ? `${BASE}Purble-Place` : BASE;
  if (window.location.pathname !== target) {
    window.history.pushState(null, '', target);
  }
  void renderRoute();
}

window.addEventListener('popstate', () => {
  void renderRoute();
});

void renderRoute();
