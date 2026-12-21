import { copyFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const dist = resolve('dist');
const idx = resolve(dist, 'index.html');

copyFileSync(idx, resolve(dist, '404.html'));
mkdirSync(resolve(dist, 'Purble-Place'), { recursive: true });
copyFileSync(idx, resolve(dist, 'Purble-Place', 'index.html'));
console.log('Generated dist/404.html and dist/Purble-Place/index.html');
