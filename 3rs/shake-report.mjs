// node 3rs/shake-report.mjs [tree ...]   What a bundler keeps of three for a few small apps: rollup, tree-shaking on,
// entry importing from <tree>/src/Three.Core.js. Prints bytes (unminified) and which embedded wasm modules survive.
// Writes one temporary entry file into each tree's root and removes it.
import { rollup } from 'rollup';
import fs from 'node:fs';
for ( const tree of process.argv.length > 2 ? process.argv.slice( 2 ) : [ new URL( "..", import.meta.url ).pathname ] ) { console.log( tree );
const cases = { 'Object3D only': "import { Object3D } from 'SRC/Three.Core.js'; console.log( new Object3D() );",
  'Scene+Mesh+BoxGeometry+camera': "import { Scene, Mesh, BoxGeometry, MeshBasicMaterial, PerspectiveCamera } from 'SRC/Three.Core.js'; const s = new Scene(); s.add( new Mesh( new BoxGeometry(), new MeshBasicMaterial() ) ); s.add( new PerspectiveCamera() ); s.updateMatrixWorld(); console.log( s );",
  '+Raycaster': "import { Scene, Mesh, BoxGeometry, MeshBasicMaterial, Raycaster } from 'SRC/Three.Core.js'; const s = new Scene(); s.add( new Mesh( new BoxGeometry(), new MeshBasicMaterial() ) ); console.log( new Raycaster().intersectObject( s ) );",
  '+AnimationMixer': "import { Scene, AnimationMixer } from 'SRC/Three.Core.js'; console.log( new AnimationMixer( new Scene() ) );" };
for ( const [ name, code ] of Object.entries( cases ) ) {
  const entry = tree + '/__shake_entry.mjs'; fs.writeFileSync( entry, code.replace( 'SRC', './src' ) );
  try { const b = await rollup( { input: entry, onwarn: () => {} } ); const out = ( await b.generate( { format: 'esm' } ) ).output[ 0 ].code;
    const has = [ 'KERNEL', 'ANIM', 'BATCHED', 'GEOM', 'RAYCAST', 'SHAPE', 'SOLIDS' ].filter( n => new RegExp( n + '_WASM_(BASE64|HEX) = "' ).test( out ) );
    console.log( name.padEnd( 32 ), String( out.length ).padStart( 8 ), 'B  wasm kept:', has.join( ' ' ) || 'none' ); }
  finally { fs.unlinkSync( entry ); }
}
}
