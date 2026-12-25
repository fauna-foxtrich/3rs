// render seam S2: the DrawItem table.   node 3rs/test/render/drawitems.mjs
// cullProject against real WebGLRenderLists (WebGLObjects stubbed, as 3rs/bench/cull/micro.mjs), seeded scenes from
// 3rs/bench/cull/scenes.js (every kind projectObject sees: sprites, lights, material arrays, instanced, LODs,
// overrides, NaN keys), mutated between frames. After each pass (and the JS sort, and an unshift, where the
// renderer would make them) the table must describe the lists exactly:
// - for each list l and position j, row PERM[ l ][ j ] is that item: LIST l; id, groupOrder, renderOrder, z,
//   materialVariant equal; a kernel row names the item's object (order position and slot), geometry and material
//   slots, no group; a stock row (FL_ESC) has the item in the side array and the group's index
// - every row that is an item (LIST < 3) is in PERM exactly once; lens are the list lengths; the header in memory
//   agrees with the JS mirror
// Also: the table grows (rows beyond 256, the kernel continues where it stopped), shrinks after a quiet window,
// a pass that goes to stock leaves the table invalid, nested lists keep their own tables, a resume (user code
// inside objects.update) keeps the table exact.
const T = await import( '../../../src/Three.js' );
const { WebGLRenderList } = await import( '../../../src/renderers/webgl/WebGLRenderLists.js' );
const { cullProject, cullStats } = await import( '../../../src/wasm/cull.js' );
const R = await import( '../../../src/wasm/render.js' );
const { slab, orderOf, kI } = await import( '../../../src/wasm/slab.js' );
const S = await import( '../../bench/cull/scenes.js' );

let fails = 0, checks = 0;
const ok = ( c, msg ) => { checks ++; if ( ! c ) { fails ++; if ( fails < 40 ) console.log( 'FAIL', msg ); } };
const same = ( a, b ) => a === b || ( a !== a && b !== b );

let userHook = null;
const objects = { next: null, update( o ) { if ( userHook !== null ) userHook( o ); return o.geometry; } };
const state = { pushLight() {}, pushShadow() {} };
const frustum = new T.Frustum(), psm = new T.Matrix4();
const opaqueSort = ( a, b ) => a.z - b.z || a.id - b.id; // a custom sort: the JS sort path

function check( t, list, scene, tag ) {

	ok( t !== null, tag + ': table valid' );
	if ( t === null ) return;
	ok( t.perm === true, tag + ': PERM final' );
	const F64 = slab.F64, U32 = slab.U32, I32 = slab.I32, U8 = slab.U8;
	const lists = [ list.opaque, list.transmissive, list.transparent ];
	const objs = orderOf( scene ).objs;
	const used = new Uint8Array( t.n );
	let off = 0, items = 0, bad = 0;

	for ( let l = 0; l < 3; l ++ ) {

		ok( t.len[ l ] === lists[ l ].length, `${tag}: len[${l}] ${t.len[ l ]} = ${lists[ l ].length}` );

		for ( let j = 0; j < lists[ l ].length; j ++ ) {

			const it = lists[ l ][ j ], r = U32[ t.PERM + off + j ];
			let good = r < t.n && used[ r ] === 0 && ( U8[ t.LF + r ] & R.LF_LIST ) === l && U32[ t.OID + r ] === it.id &&
				same( F64[ t.GO + r ], it.groupOrder ) && same( F64[ t.RO + r ], it.renderOrder ) && same( F64[ t.Z + r ], it.z ) &&
				( it.z !== it.z || Object.is( F64[ t.Z + r ], it.z ) ) && U8[ t.VAR + r ] === it.materialVariant;
			if ( r < t.n ) used[ r ] = 1;

			if ( good && ( U8[ t.LF + r ] & R.FL_ESC ) !== 0 ) {

				good = t.side[ r ] === it && I32[ t.GROUP + r ] === ( it.group === null ? - 1 : it.geometry.groups.indexOf( it.group ) );

			} else if ( good ) { // LF 64 (cull's FL_KIND: sprites, material arrays, ...): the row names no geometry slot, but for a plain object's group, with the group's range

				good = objs[ U32[ t.OPOS + r ] ] === it.object && U32[ t.OSLOT + r ] === it.object[ kI ] && I32[ t.GROUP + r ] === ( it.group === null ? - 1 : it.geometry.groups.indexOf( it.group ) ) &&
					( it.group === null ? U32[ t.GEO + r ] === ( ( U8[ t.LF + r ] & 64 ) !== 0 ? 0 : R.G.space.slotOf( it.geometry ) )
						: [ 0, R.G.space.slotOf( it.geometry ) ][ + ( it.object.isSkinnedMesh !== true && it.object.isInstancedMesh !== true ) ] === U32[ t.GEO + r ] &&
							U32[ t.GS + r ] === R.wholeNumber( it.group.start ) && U32[ t.GC + r ] === R.wholeNumber( it.group.count ) ) && U32[ t.MAT + r ] === R.M.space.slotOf( it.material );

			}

			if ( ! good && bad ++ < 3 ) console.log( `  ${tag}: list ${l} item ${j} (id ${it.id}) row ${r} lf ${U8[ t.LF + r ]} oid ${U32[ t.OID + r ]} z ${F64[ t.Z + r ]}/${it.z}` );
			ok( good, `${tag}: list ${l} item ${j} described by its row` );

		}

		off += lists[ l ].length; items += lists[ l ].length;

	}

	let itemRows = 0;
	for ( let r = 0; r < t.n; r ++ ) if ( ( U8[ t.LF + r ] & R.LF_LIST ) < 3 ) { itemRows ++; if ( used[ r ] === 0 ) ok( false, `${tag}: row ${r} is an item but not in PERM` ); }
	ok( itemRows === items, `${tag}: ${itemRows} item rows = ${items} items` );
	const h = t.h >>> 2;
	ok( U32[ h + 1 ] === t.n && U32[ h + 6 ] === t.len[ 0 ] && U32[ h + 7 ] === t.len[ 1 ] && U32[ h + 8 ] === t.len[ 2 ] && U32[ h + 9 ] === ( R.DI_LIVE | R.DI_PERM ) && U32[ h ] === t.cap, `${tag}: header in memory` );

}

function pass( scene, camera, list, o, depth = 0 ) {

	scene.updateMatrixWorld(); camera.updateMatrixWorld();
	psm.multiplyMatrices( camera.projectionMatrix, camera.matrixWorldInverse );
	frustum.setFromProjectionMatrix( psm, T.WebGLCoordinateSystem, camera.reversedDepth );
	list.init();
	const sortObjects = o.sort !== false, custom = o.custom === true;
	R.renderBegin( depth );
	const r = cullProject( scene, camera, sortObjects, custom, list, state, objects, frustum, psm, undefined, depth );
	ok( r !== 0, 'kernel took the pass' );
	list.finish();
	if ( sortObjects && r !== 2 ) list.sort( custom ? opaqueSort : null, null ); // as WebGLRenderer.render
	return r;

}

// ---- seeded scenes ------------------------------------------------------------------------------
const rets = [ 0, 0, 0 ];
let seed = 900;
const cases = [];
for ( let i = 0; i < 24; i ++ ) cases.push( { n: 300 + i * 113, seed: seed ++, frames: 6, transmission: i % 2 === 0, sort: i % 5 !== 4, custom: i % 7 === 3, reversed: i % 4 === 1, edge: i % 6 === 0, pure: i % 3 === 1, flat: i % 4 === 2, extent: i % 4 === 2 ? 25 : undefined } );
cases.push( { n: 2000, seed: seed ++, frames: 4, nan: true, transmission: true } );
cases.push( { n: 3000, seed: seed ++, frames: 4, flat: true, extent: 25, pure: true, calm: true } );
cases.push( { n: 3000, seed: seed ++, frames: 4, flat: true, extent: 25, pure: true, calm: true, reversed: true, ortho: true } );

for ( const o of cases ) {

	const { scene, camera, mutate } = S.diffScene( T, o );
	const list = new WebGLRenderList();

	for ( let f = 0; f < o.frames; f ++ ) {

		const r = pass( scene, camera, list, o );
		rets[ r ] ++;
		const t = R.drawItemsOf( list );
		check( t, list, scene, `seed ${o.seed} frame ${f} ret ${r}` );

		if ( f === 1 && t !== null ) {

			// background.addToRenderList: an item at the front of a list, after the sort
			const bg = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial( { transparent: f % 2 === 1 } ) );
			list.unshift( bg, bg.geometry, bg.material, 0, 0, null );
			check( R.drawItemsOf( list ), list, scene, `seed ${o.seed} frame ${f} after unshift` );

		}

		mutate( f );

	}

}

console.log( `PERM from the kernel ${cullStats.permKernel}, from push order ${cullStats.permPush}, after a JS sort ${cullStats.permSort}; passes: stock ${rets[ 0 ]}, unsorted or JS-sorted ${rets[ 1 ]}, kernel-sorted ${rets[ 2 ]}; table grows ${cullStats.grows}` );
ok( cullStats.permKernel > 10 && cullStats.permPush > 10 && cullStats.permSort > 10, 'every way to PERM exercised' );

// ---- growth, shrink, stock pass, nested lists, resume --------------------------------------------
{

	const { scene, camera } = S.speedScene( T, { n: 5000, inside: 1 } );
	scene.traverse( x => { if ( x.geometry ) x.geometry.computeBoundingSphere(); } );
	const list = new WebGLRenderList(), inner = new WebGLRenderList();
	const g0 = cullStats.grows, x0 = cullStats.crossings;
	pass( scene, camera, list, {} );
	const t = R.drawItemsOf( list );
	check( t, list, scene, 'growth' );
	ok( cullStats.grows - g0 >= 4 && cullStats.crossings - x0 === cullStats.grows - g0 + 1, `the kernel continued after each growth (${cullStats.grows - g0} grows, ${cullStats.crossings - x0} calls)` );
	const x1 = cullStats.crossings;
	pass( scene, camera, list, {} );
	ok( cullStats.crossings - x1 === 1, 'one crossing once the table has room' );
	check( R.drawItemsOf( list ), list, scene, 'second pass' );
	
	// a nested list (render depth 1) has its own table; the outer one stays valid
	pass( scene, camera, inner, {}, 1 );
	ok( R.drawItemsOf( inner ) !== t && R.drawItemsOf( list ) === t, 'nested list: own table, outer untouched' );
	check( R.drawItemsOf( inner ), inner, scene, 'nested' );
	check( R.drawItemsOf( list ), list, scene, 'outer after nested' );

	// a pass that goes to stock code leaves the table invalid
	globalThis.__3RS = { off: [ 'cull' ] };
	list.init(); cullProject( scene, camera, true, false, list, state, objects, frustum, psm, undefined, 0 );
	globalThis.__3RS = undefined;
	ok( R.drawItemsOf( list ) === null && slab.U32[ ( t.h >>> 2 ) + 3 ] === 0, 'organ off: table not valid, header stamp 0' );

	// user code inside objects.update changes a later object: the rest is stock's (resume); the table stays exact
	const meshes = []; scene.traverse( x => { if ( x.isMesh ) meshes.push( x ); } );
	let fired = false;
	userHook = o => { if ( ! fired && o === meshes[ 100 ] ) { fired = true; meshes[ 4000 ].renderOrder = 3; } };
	scene.traverse( x => { if ( x.isMesh && x.geometry ) x.geometry = x.geometry; } );
	const res0 = cullStats.resumes;
	// a fresh geometry for mesh 100 makes it a first user (objects.update is called for it)
	meshes[ 100 ].geometry = meshes[ 100 ].geometry.clone(); meshes[ 100 ].geometry.computeBoundingSphere();
	pass( scene, camera, list, {} );
	userHook = null;
	ok( cullStats.resumes > res0, 'resume happened' );
	check( R.drawItemsOf( list ), list, scene, 'after resume' );

	const big = t.cap;
	// shrink: a quiet window of small passes gives the rows back
	camera.position.set( 0, 0, - 1e6 ); camera.lookAt( 0, 0, - 2e6 );
	for ( let f = 0; f < 300; f ++ ) pass( scene, camera, list, {} ); // two windows: the first may still hold the big pass
	ok( t.cap < big, `shrunk after a quiet window (${big} -> ${t.cap} rows)` );
	check( R.drawItemsOf( list ), list, scene, 'after shrink' );

}

// ---- the shadow pass's table: the structure exists (S3 adopts it) ----------------------------------
{

	const light = new T.PointLight(); light.castShadow = true;
	const a = R.shadowDrawItems( light.shadow, 0 ), b = R.shadowDrawItems( light.shadow, 5 );
	ok( a !== b && a === R.shadowDrawItems( light.shadow, 0 ) && a.begin() && a.reserve( 100 ) && a.cap >= 100, 'shadow (light, viewport) tables' );

}

console.log( fails === 0 ? `PASS ${checks}/${checks}` : `FAIL ${fails} of ${checks}` );
process.exit( fails === 0 ? 0 : 1 );
