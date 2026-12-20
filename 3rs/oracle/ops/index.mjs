// The op registry: op name -> { run(inputs) -> expected, tol, sig }. Both dump.mjs and verify.mjs replay through this.
import * as math from './math.mjs';
import * as geometry from './geometry.mjs';
import * as scene from './scene.mjs';
import * as raycast from './raycast.mjs';
import * as camera from './camera.mjs';

export const modules = [ math, geometry, scene, raycast, camera ];
export const ops = {};
for ( const m of modules ) for ( const [ k, v ] of Object.entries( m.ops ) ) { if ( ops[ k ] ) throw new Error( 'duplicate op ' + k ); ops[ k ] = v; }
