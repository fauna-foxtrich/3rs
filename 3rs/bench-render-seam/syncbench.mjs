// How much does a per-render JS sync of distinct materials / geometries into SoA tables cost?
const R = new URL( '../../src/', import.meta.url ).href; // run: node 3rs/bench-render-seam/syncbench.mjs [N]
const { MeshStandardMaterial } = await import( R + 'materials/MeshStandardMaterial.js' );
const { MeshLambertMaterial } = await import( R + 'materials/MeshLambertMaterial.js' );
const { BoxGeometry } = await import( R + 'geometries/BoxGeometry.js' );
const { FrontSide, DoubleSide, BackSide } = await import( R + 'constants.js' );
const N = +( process.argv[ 2 ] || 10000 );
const mats = [], geos = [];
for ( let i = 0; i < N; i ++ ) {
	const m = i % 2 ? new MeshStandardMaterial( { color: i } ) : new MeshLambertMaterial( { color: i } );
	if ( i % 7 === 0 ) m.transparent = true; if ( i % 11 === 0 ) m.side = DoubleSide;
	m.__slot = i; mats.push( m );
	const g = new BoxGeometry( 1, 1, 1 ); g.__slot = i; g.__seen = { pos: null, nrm: null, uv: null, idx: null }; geos.push( g );
}
// SoA tables
const M_ID = new Uint32Array( N ), M_STAMP = new Uint32Array( N ), M_FLAGS = new Uint32Array( N ), M_STATE = new Uint32Array( N * 4 );
const G_STAMP = new Uint32Array( N ), G_FLAGS = new Uint32Array( N ), G_SHAPEV = new Uint32Array( N ), G_RANGE = new Float64Array( N * 4 );
const DEF_OBR = MeshStandardMaterial.prototype.onBeforeRender, DEF_OBC = MeshStandardMaterial.prototype.onBeforeCompile;
function syncMaterial( m, stamp ) {
	const s = m.__slot;
	if ( M_STAMP[ s ] === stamp ) return;
	M_STAMP[ s ] = stamp; M_ID[ s ] = m.id;
	let f = ( m.visible ? 1 : 0 ) | ( m.transparent === true ? 2 : 0 ) | ( m.transmission > 0 ? 4 : 0 ) | ( m.side << 3 ) |
		( m.forceSinglePass ? 32 : 0 ) | ( m.wireframe === true ? 64 : 0 ) | ( m.allowOverride ? 128 : 0 ) |
		( m.onBeforeRender !== DEF_OBR ? 256 : 0 ) | ( m.onBeforeCompile !== DEF_OBC ? 512 : 0 ) | ( m.alphaToCoverage ? 1024 : 0 ) |
		( m.vertexColors ? 2048 : 0 ) | ( m.normalMap !== null ? 4096 : 0 ) | ( m.anisotropy > 0 ? 8192 : 0 );
	M_FLAGS[ s ] = f;
	const b = s * 4; // packed render state: blending, depth, colorWrite, stencil, polygonOffset
	M_STATE[ b ] = m.blending | ( m.blendEquation << 4 ) | ( m.blendSrc << 12 ) | ( m.blendDst << 20 );
	M_STATE[ b + 1 ] = m.depthFunc | ( m.depthTest ? 16 : 0 ) | ( m.depthWrite ? 32 : 0 ) | ( m.colorWrite ? 64 : 0 ) | ( m.stencilWrite ? 128 : 0 ) | ( m.polygonOffset ? 256 : 0 ) | ( m.premultipliedAlpha ? 512 : 0 );
	M_STATE[ b + 2 ] = m.version; M_STATE[ b + 3 ] = m.shadowSide === null ? 255 : m.shadowSide;
}
function syncGeometry( g, stamp ) {
	const s = g.__slot;
	if ( G_STAMP[ s ] === stamp ) return;
	G_STAMP[ s ] = stamp;
	const a = g.attributes, seen = g.__seen, idx = g.index;
	if ( seen.pos !== a.position || seen.nrm !== a.normal || seen.uv !== a.uv || seen.idx !== idx ) { // identity changed: new shape version
		seen.pos = a.position; seen.nrm = a.normal; seen.uv = a.uv; seen.idx = idx; G_SHAPEV[ s ] ++;
	}
	const c = a.color;
	G_FLAGS[ s ] = ( idx !== null ? ( idx.array.BYTES_PER_ELEMENT === 4 ? 2 : 1 ) : 0 ) | ( c !== undefined && c.itemSize === 4 ? 4 : 0 ) |
		( a.tangent !== undefined ? 8 : 0 ) | ( g.morphAttributes.position !== undefined || g.morphAttributes.normal !== undefined || g.morphAttributes.color !== undefined ? 16 : 0 ) |
		( g.groups.length !== 0 ? 32 : 0 ) | ( g.isInstancedBufferGeometry === true ? 64 : 0 );
	const r = s * 4;
	G_RANGE[ r ] = g.drawRange.start; G_RANGE[ r + 1 ] = g.drawRange.count; G_RANGE[ r + 2 ] = idx !== null ? idx.count : -1; G_RANGE[ r + 3 ] = a.position !== undefined ? a.position.count : -1;
}
// shuffled visit order (render lists are sorted by material, not by allocation)
const order = Array.from( { length: N }, ( _, i ) => i ); for ( let i = N - 1; i > 0; i -- ) { const j = ( Math.random() * ( i + 1 ) ) | 0; [ order[ i ], order[ j ] ] = [ order[ j ], order[ i ] ]; }
const frames = 400, tm = [], tg = [];
for ( let f = 1; f <= frames; f ++ ) {
	let t0 = performance.now();
	for ( let k = 0; k < N; k ++ ) syncMaterial( mats[ order[ k ] ], f );
	let t1 = performance.now();
	for ( let k = 0; k < N; k ++ ) syncGeometry( geos[ order[ k ] ], f );
	let t2 = performance.now();
	if ( f > 100 ) { tm.push( t1 - t0 ); tg.push( t2 - t1 ); }
}
const med = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ];
console.log( `N=${N} material sync median ${med( tm ).toFixed( 3 )} ms (${( med( tm ) * 1e6 / N ).toFixed( 0 )} ns each); geometry sync median ${med( tg ).toFixed( 3 )} ms (${( med( tg ) * 1e6 / N ).toFixed( 0 )} ns each); node ${process.version}` );
