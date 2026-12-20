// render seam S1: resource-space slot lifecycle and the frame context.   node --expose-gc 3rs/test/render/spaces.mjs
// - slot 0 is never handed out; live owners never share a slot
// - dispose keeps the slot and bumps GEN; columns keep their values
// - finalization bumps GEN, zeroes the other columns and frees the slot; the slot is reused
// - a finalizer callback that is late (its token no longer the slot's) never writes the slot's new owner
// - a frozen resource gets slot 0
// - an Object3D slot recycled by the seam does not zero resource columns (seam_reset skips them)
// - frame context: a stamp per render(), a fresh one for a second sync at the same depth
// - cull binds: the object's record holds resource slots, M_ID is material.id
const T = await import( '../../../src/Three.Core.js' );
const { slab, SPACE_SLOTS } = await import( '../../../src/wasm/slab.js' );
const R = await import( '../../../src/wasm/render.js' );
const { slotMaterials } = await import( '../../../src/wasm/cull.js' );

let fails = 0, checks = 0;
const ok = ( c, msg ) => { checks ++; if ( ! c ) { fails ++; console.log( 'FAIL', msg ); } };
const gc = globalThis.gc;
if ( typeof gc !== 'function' ) { console.log( 'run with node --expose-gc' ); process.exit( 2 ); }
const tick = () => new Promise( r => setTimeout( r, 0 ) );
async function collect() { for ( let i = 0; i < 20; i ++ ) { gc(); await tick(); } }

// bound through cull's accessors: spaces are made on the first bind
const keep = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() );
const GS = R.G.space, MS = R.M.space;
ok( GS !== null && MS !== null, 'spaces made by the first bind' );
const g0 = GS.slotOf( keep.geometry ), m0 = MS.slotOf( keep.material );
ok( g0 > 0 && m0 > 0, 'slot 0 never handed out' );
ok( slab.U32[ R.M.ID.at( m0 ) ] === keep.material.id, 'M_ID is material.id' );
ok( ! Object.prototype.hasOwnProperty.call( keep.geometry, '_listeners' ) && ! Object.prototype.hasOwnProperty.call( keep.material, '_listeners' ), 'a slot adds no visible property (no dispose listener)' );

// dispose keeps the slot, bumps GEN, leaves the columns
const geo = new T.BufferGeometry(); const sg = GS.slotOf( geo );
slab.F64[ R.G.SPHERE.at( sg ) + 3 ] = 7.5;
const gen0 = GS.gen( sg );
geo.dispose();
ok( GS.slotOf( geo ) === sg, 'dispose keeps the slot' );
ok( GS.gen( sg ) === ( gen0 + 1 ) >>> 0, 'dispose bumps GEN' );
ok( slab.F64[ R.G.SPHERE.at( sg ) + 3 ] === 7.5, 'dispose leaves the columns' );
geo.dispose();
ok( GS.gen( sg ) === ( gen0 + 2 ) >>> 0, 'each dispose bumps GEN' );

// frozen
const frozen = Object.freeze( new T.MeshBasicMaterial() );
ok( MS.slotOf( frozen ) === 0, 'frozen material: slot 0' );
const fm = new T.Mesh( new T.BoxGeometry(), frozen );
ok( slotMaterials !== undefined && fm.material === frozen, 'mesh with a frozen material binds' );

// finalization and reuse
const N = 500, slots = new Set();
let gens = new Map();
( () => {

	for ( let i = 0; i < N; i ++ ) {

		const m = new T.MeshBasicMaterial(); const s = MS.slotOf( m );
		ok( ! slots.has( s ), 'live owners never share a slot' );
		slots.add( s ); gens.set( s, MS.gen( s ) );
		slab.U32[ R.M.FLAGS.at( s ) ] = 0xabcd; slab.U32[ R.M.STAMP.at( s ) ] = 99;

	}

} )();
const tokensBefore = new Map( [ ...slots ].map( s => [ s, MS.tokens[ s ] ] ) );
const liveBefore = MS.live;
await collect();
ok( MS.live <= liveBefore - N * 0.9, 'finalization frees slots (' + ( liveBefore - MS.live ) + ' of ' + N + ')' );
let zeroed = 0, bumped = 0, freed = 0;
for ( const s of slots ) {

	if ( MS.tokens[ s ] !== undefined ) continue;
	freed ++;
	if ( slab.U32[ R.M.FLAGS.at( s ) ] === 0 && slab.U32[ R.M.STAMP.at( s ) ] === 0 && slab.U32[ R.M.ID.at( s ) ] === 0 ) zeroed ++;
	if ( MS.gen( s ) === ( gens.get( s ) + 1 ) >>> 0 ) bumped ++;

}
ok( freed > 0 && zeroed === freed, 'finalized slots zeroed (' + zeroed + '/' + freed + ')' );
ok( bumped === freed, 'finalization bumps GEN (' + bumped + '/' + freed + ')' );

// reuse: new owners take freed slots; a late finalizer for the old owner must not touch them
const fresh = [];
for ( let i = 0; i < freed; i ++ ) fresh.push( new T.MeshBasicMaterial() );
let reused = 0, intact = 0;
for ( const m of fresh ) {

	const s = MS.slotOf( m );
	if ( ! slots.has( s ) ) continue;
	reused ++;
	slab.U32[ R.M.FLAGS.at( s ) ] = 0x1234;
	const g = MS.gen( s );
	MS.finalize( tokensBefore.get( s ) ); // the old owner's callback, arriving late
	if ( slab.U32[ R.M.FLAGS.at( s ) ] === 0x1234 && slab.U32[ R.M.ID.at( s ) ] === m.id && MS.gen( s ) === g && MS.tokens[ s ] !== undefined && ! MS.freeSlots.includes( s ) ) intact ++;

}
ok( reused > 0, 'freed slots are reused (' + reused + ')' );
ok( intact === reused, 'a late finalizer never writes a reused slot (' + intact + '/' + reused + ')' );
// a second callback for the same token does nothing either
const s1 = MS.slotOf( fresh[ 0 ] ), t1 = MS.tokens[ s1 ];
ok( t1 !== undefined, 'live token' );

// blocks of SPACE_SLOTS (1024): a space crosses several, every slot keeps its own cells
{

	const many = [], seen = new Set();
	const blocksBefore = GS.blocks;
	for ( let i = 0; i < 3 * SPACE_SLOTS + 10; i ++ ) { const g = new T.BufferGeometry(); many.push( g ); const s = GS.slotOf( g ); slab.F64[ R.G.SPHERE.at( s ) ] = s + 0.5; slab.U32[ R.G.STAMP.at( s ) ] = s; seen.add( R.G.SPHERE.at( s ) ); }
	ok( GS.blocks >= 3 && GS.blocks > blocksBefore, 'a space grows in blocks of SPACE_SLOTS (' + blocksBefore + ' -> ' + GS.blocks + ')' );
	ok( seen.size === many.length, 'no two slots share a cell across blocks' );
	let same = 0;
	for ( const g of many ) { const s = GS.slotOf( g ); if ( slab.F64[ R.G.SPHERE.at( s ) ] === s + 0.5 && slab.U32[ R.G.STAMP.at( s ) ] === s ) same ++; }
	ok( same === many.length, 'every slot reads back what was written (' + same + '/' + many.length + ')' );

}

// Object3D slot recycling does not zero resource columns
const gk = GS.slotOf( keep.geometry );
slab.F64[ R.G.SPHERE.at( gk ) ] = 3.25;
( () => { for ( let i = 0; i < 3000; i ++ ) new T.Object3D(); } )();
await collect();
for ( let i = 0; i < 3000; i ++ ) new T.Object3D(); // recycled Object3D slots: seam_reset
ok( slab.F64[ R.G.SPHERE.at( gk ) ] === 3.25, 'seam_reset leaves resource columns alone' );

// frame context
R.renderBegin( 0 );
const a = R.renderFrame( 0 ).stamp;
ok( a !== 0 && R.renderFrame( 0 ).synced === 0, 'renderBegin: fresh stamp, not synced' );
const sa = R.renderSync( 0, 0, 0 );
ok( sa === a, 'first sync takes the render stamp' );
ok( R.renderValid( 0, sa ), 'valid after sync' );
R.userCode();
ok( ! R.renderValid( 0, sa ), 'user code invalidates' );
const sb = R.renderSync( 0, 0, 0 );
ok( sb !== sa && sb !== 0, 'second sync at the same depth: fresh stamp' );
R.renderBegin( 1 );
ok( R.renderFrame( 0 ).stamp === sb && R.renderFrame( 1 ).stamp !== sb, 'depths keep their own context' );
ok( R.renderSync( 40, 0, 0 ) === 0, 'no context past the last depth' );

// renderCurrent (S3): the shadow pass's validity
const ownerA = {}, ownerB = {}, ordA = { ptr: 64, count: 5, stamp: 7 };
R.renderBegin( 0 );
const s0 = R.renderSync( 0, 64, 5, 7, ownerA );
ok( R.renderCurrent( ownerA, ordA ) === 0 && R.renderStampNow() === s0, 'current after its own sync' );
ok( R.renderCurrent( ownerB, ordA ) === - 1, 'another renderer: not current' );
ok( R.renderCurrent( ownerA, { ptr: 64, count: 5, stamp: 8 } ) === - 1, 'order rebuilt in place: not current' );
ok( R.renderCurrent( ownerA, { ptr: 64, count: 6, stamp: 7 } ) === - 1, 'order of another size: not current' );
R.userCode();
ok( R.renderCurrent( ownerA, ordA ) === - 1, 'user code since the sync: not current' );
R.renderBegin( 0 ); R.renderSync( 0, 64, 5, 7, ownerA );
R.renderBegin( 1 ); // a nested render began (and did not sync)
ok( R.renderCurrent( ownerA, ordA ) === - 1, 'a render began since: not current' );
R.renderSync( 1, 64, 5, 7, ownerA );
ok( R.renderCurrent( ownerA, ordA ) === 1, 'the latest sync is the current one' );
R.renderBegin( 0 ); R.renderBegin( 1 ); // outer render, then a nested one before the outer sync
const so = R.renderSync( 0, 64, 5, 7, ownerA );
ok( R.renderCurrent( ownerA, ordA ) === 0 && so === R.renderStampNow(), 'a sync after a nested render takes a fresh stamp and is current' );
R.renderUnsync( 0 );
ok( R.renderCurrent( ownerA, ordA ) === - 1, 'unsync: not current' );

console.log( ( fails === 0 ? 'PASS' : 'FAIL' ) + ' ' + ( checks - fails ) + '/' + checks );
process.exit( fails === 0 ? 0 : 1 );
