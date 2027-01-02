// How attach.js comes by gpu.js. This is for the source tree; a build puts in its place the table of what the two sides share ( utils/build/auto.js )
export function fetchGPU() { return import( './gpu.js' ); }
