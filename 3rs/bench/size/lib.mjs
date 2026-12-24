// build an app bundle from <tree> with options; returns {js,min,gz,br}
import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url'; import zlib from 'node:zlib'; import path from 'node:path'; import fs from 'node:fs';
export const T=process.env.TREE;
const req = createRequire( T + '/package.json' );
const { rollup } = await import( pathToFileURL( fs.realpathSync(req.resolve( 'rollup' )) ).href ); export const { minify } = req( 'terser' );
export const { ENTRIES } = await import( T + '/3rs/gate/lib/bundle-entries.mjs' );
export const gz = s => zlib.gzipSync( s, { level: 9 } ).length, br = s => zlib.brotliCompressSync( s, { params: { [ zlib.constants.BROTLI_PARAM_QUALITY ]: 11, [ zlib.constants.BROTLI_PARAM_LGWIN ]: 22 } } ).length;
export async function build( tree, entry, { transform = null, post = null, min = {}, plugins = [], raw = false } = {} ) {
  const src = ( ENTRIES[ entry ] || entry ).replace( /SRC\//g, tree + '/src/' );
  const b = await rollup( { input: '\0e', plugins: [ { name: 'e', resolveId: i => i === '\0e' ? i : null, load: i => i === '\0e' ? src : null, transform: transform ? ( c, id ) => { const r = transform( c, id.replace( tree + '/src/', '' ) ); return r === null || r === undefined || r === c ? null : { code: r, map: null }; } : undefined }, ...plugins ], onwarn() {} } );
  let js = ( await b.generate( { format: 'esm' } ) ).output[ 0 ].code; if ( post ) js = post( js );
  const m = ( await minify( js, { module: true, compress: true, mangle: true, ...min } ) ).code;
  return { js, code: m, min: m.length, gz: gz( m ), br: br( m ) };
}
