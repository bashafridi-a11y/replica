// Copies MediaPipe's WebAssembly runtime into public/ so it is served from the app itself.
import fs from 'fs';
import path from 'path';
const src = path.resolve('node_modules/@mediapipe/tasks-vision/wasm');
const dst = path.resolve('public/mediapipe');
fs.mkdirSync(dst, { recursive: true });
for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dst, f));
console.log(`copied ${fs.readdirSync(dst).length} MediaPipe files`);
