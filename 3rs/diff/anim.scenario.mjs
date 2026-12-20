// gate entry for organ/anim (Skeleton.update, skinned bounds, AnimationMixer): see gate.mjs
import { gateRun } from './gate.mjs';
export const name = 'anim';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'anim-skeleton.js', 'anim-mixer.js' ], seeds: 4 } );
