// seeded random rigs shared by the differential tests and the benchmark (see rig-core.js)
import * as THREE from 'three';
import { rigFor } from './rig-core.js';

export const { randTRS, makeRig } = rigFor( THREE );
