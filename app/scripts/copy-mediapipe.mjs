// Copies MediaPipe's WebAssembly runtime into public/ so it is served from the app itself.
import fs from 'fs';
import path from 'path';
const src = path.resolve('node_modules/@mediapipe/tasks-vision/wasm');
const dst = path.resolve('public/mediapipe');
fs.mkdirSync(dst, { recursive: true });
for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dst, f));
console.log(`copied ${fs.readdirSync(dst).length} MediaPipe files`);

// onnxruntime-web (AI eraser): the plain WebAssembly build, single-threaded (no cross-origin isolation needed)
const ortSrc = path.resolve('node_modules/onnxruntime-web/dist');
const ortDst = path.resolve('public/ort');
fs.mkdirSync(ortDst, { recursive: true });
for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) fs.copyFileSync(path.join(ortSrc, f), path.join(ortDst, f));
console.log('copied onnxruntime-web WebAssembly');
