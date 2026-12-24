// gate entry for animation work outside the mixer: keyframe tracks, AnimationUtils, Skeleton.pose, skin weights (scenarios/clips.js)
import { gateRun } from './gate.mjs';
export const name = 'clips';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'clips.js', 'clips-async.js' ], seeds: 8 } );
