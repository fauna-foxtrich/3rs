// How attach.js comes by gpu.js. This is for the source tree, served file by file; a build puts in its place the table of what the two sides share ( utils/build/auto.js ).
// No import() that a bundler sees: one output file, as Rollup makes for an iife, must stay possible for an app that bundles three/src. There the file is not found, and WebGL draws everything.
const at = './gpu.js';

export function fetchGPU() { return Promise.resolve().then( () => import( /* webpackIgnore: true */ /* @vite-ignore */ new URL( at, import.meta.url ).href ) ); }
