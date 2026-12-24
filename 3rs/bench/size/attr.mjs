// node attr.mjs <tree> [entry]  per module: minified bytes and marginal gzip in the bundle
import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url'; import zlib from 'node:zlib'; import path from 'node:path';
const tree = path.resolve( process.argv[ 2 ] ), req = createRequire( path.join( tree, 'package.json' ) );
const { ENTRIES } = await import( process.env.TREE + '/3rs/gate/lib/bundle-entries.mjs' );
const { rollup } = await import( pathToFileURL( req.resolve( 'rollup' ) ).href ); const { minify } = req( 'terser' );
const { SourceMapConsumer } = req( '@jridgewell/source-map' );
const gz = s => zlib.gzipSync( s, { level: 9 } ).length;
const res = {};
for ( const [ name, code ] of Object.entries( ENTRIES ) ) {
  if ( process.argv[ 3 ] && name !== process.argv[ 3 ] ) continue;
  const src = code.replace( /SRC\//g, tree + '/src/' );
  const b = await rollup( { input: '\0e', plugins: [ { name: 'e', resolveId: i => i === '\0e' ? i : null, load: i => i === '\0e' ? src : null } ], onwarn() {} } );
  const o = ( await b.generate( { format: 'esm', sourcemap: true } ) ).output[ 0 ];
  const m = await minify( o.code, { module: true, compress: true, mangle: true, sourceMap: { content: o.map } } );
  const min = m.code, map = JSON.parse( m.map ), c = new SourceMapConsumer( map );
  const lines = min.split( '\n' ); const off = []; let a = 0; for ( const l of lines ) { off.push( a ); a += l.length + 1; }
  const segs = []; c.eachMapping( e => segs.push( [ off[ e.generatedLine - 1 ] + e.generatedColumn, e.source ] ) );
  segs.sort( ( x, y ) => x[ 0 ] - y[ 0 ] );
  const own = new Array( min.length ); let cur = null, k = 0;
  const parts = {}; let prev = 0, ps = null;
  const add = ( s, f, t ) => { if ( s && t > f ) ( parts[ s ] ||= [] ).push( [ f, t ] ); };
  for ( const [ p, s ] of segs ) { add( ps, prev, p ); prev = p; ps = s; } add( ps, prev, min.length );
  const total = gz( min ); const rows = [];
  for ( const [ s, r ] of Object.entries( parts ) ) { let out = '', q = 0, n = 0; for ( const [ f, t ] of r ) { out += min.slice( q, f ); q = t; n += t - f; } out += min.slice( q );
    rows.push( { f: s.replace( /^.*?src\//, '' ), min: n, gz: total - gz( out ) } ); }
  rows.sort( ( x, y ) => y.gz - x.gz ); res[ name ] = { min: min.length, gzip: total, br: zlib.brotliCompressSync( min ).length, rows };
}
console.log( JSON.stringify( res ) );
