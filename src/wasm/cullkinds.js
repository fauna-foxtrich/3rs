// 3rs organ "cull", second part: the objects the kernel decides from a record of their own (kernel: `Ext` and
// `special` in 3rs/kernel/src/cull.rs), because the object column alone does not say enough about them:
//
//   Sprite                      its test sphere depends on `center`, a plain Vector2; its geometry and material are
//                               plain fields; z is its origin's
//   an object-level sphere      SkinnedMesh, InstancedMesh, BatchedMesh, any Mesh / Line / Points born with a
//                               `boundingSphere` of its own. three computes that sphere once, when it is null and
//                               needed, and reuses it whatever the pose does until user code computes, replaces or
//                               nulls it. So: a sphere that is there is read (every render, in place edits included);
//                               a null one sends the object to stock for that render, which computes it.
//   a material array            one item per group with a visible material
//
// None of these reports its changes, so the fields are read at every render ( kindsSync ): about what stock reads of
// the same objects. Nothing is written to them.
//
// Memory, per scene (owned by the scene: slab.mallocFor, made when the first such object turns up):
//   x.ptr   56 bytes per object, ascending by order position: u32 pos, u32 fl (X_*), f64 sphere[ 4 ], u32 geometry
//           slot, u32 items (material slot, or index of the pair), u32 n, u32 list | materialVariant << 8
//   x.pptr  8 bytes per distinct (geometry, material array) pair: u32 first entry in the groups block, u32 entries
//           ( NOT_OK: stock decides the objects with this pair )
//   x.gptr  16 bytes per visible group of each pair: u32 group index | list << 30, u32 material slot, u32 start, u32
//           count (render.js wholeNumber); x.gmats its material
//   writes: kindsCollected ( what is constant until the next collect ), kindsSync ( the rest )      reads: kernel (cull_run)

import { slab, MEM_F64, MEM_U32 } from './slab.js';
import { G, M, materialFlags, wholeNumber } from './render.js';

const X_OK = 1, X_SPHERE = 2, X_OWN = 4, X_SPRITE = 8, X_GROUPS = 16, X_EACH = 32;
const EXT_BYTES = 56, NOT_OK = 0xffffffff;

/** The kinds state of a scene (one per scene cache; no memory until something is added). */
export function kindsNew() {

	return { n: 0, objs: [], fl: [], mats: [], slots: [], geoms: [], gslots: [], pair: [], live: [], pgeom: [], pmat: [], byArray: null, ptr: 0, cap: 0, pptr: 0, pcap: 0, gptr: 0, gcap: 0, ng: 0, gmats: [], pos: [], vari: [], cm: [], cs: [] };

}

export function kindsClear( x ) {

	x.n = x.ng = x.gmats.length = 0; x.byArray = null; x.live.length = x.pgeom.length = x.pmat.length = x.cm.length = x.cs.length = 0;
	x.objs.length = x.fl.length = x.mats.length = x.slots.length = x.geoms.length = x.gslots.length = x.pair.length = x.pos.length = x.vari.length = 0;

}

/**
 * Adds the object at order position `pos` (ascending). `sprite`: a Sprite; `own`: an object-level sphere; `material` /
 * `ms`, `geometry` / `gs`: what its accessors bound, and their slots (for a Sprite: read at every render).
 */
export function kindsAdd( x, pos, o, sprite, own, geometry, gs, material, ms ) {

	let pair = - 1;

	if ( sprite === false && Array.isArray( material ) ) {

		if ( x.byArray === null ) x.byArray = new Map();
		let m = x.byArray.get( material );
		if ( m === undefined ) x.byArray.set( material, m = new Map() );
		pair = m.get( geometry );
		if ( pair === undefined ) { pair = x.pgeom.length; m.set( geometry, pair ); x.pgeom.push( geometry ); x.pmat.push( material ); }

	}

	const inst = o.isInstancedMesh ? 2 : 0, skin = o.isSkinnedMesh ? 1 : 0; // WebGLRenderLists materialVariant
	if ( pair < 0 || own ) x.live.push( x.n ); // the others are their pair's: nothing of their own to read
	x.objs.push( o );
	x.fl.push( ( sprite ? X_SPRITE : 0 ) | ( own ? X_OWN : 0 ) | ( pair >= 0 ? X_GROUPS : 0 ) | ( inst + skin > 0 ? X_EACH : 0 ) );
	x.mats.push( sprite ? null : material ); x.slots.push( ms );
	x.geoms.push( sprite ? null : geometry ); x.gslots.push( gs );
	x.pair.push( pair ); x.pos.push( pos ); x.vari.push( inst + skin );
	x.n ++;

}

/** Memory for the records and their fixed fields. False if the memory is full. */
export function kindsCollected( x, owner ) {

	const n = x.n;
	x.byArray = null;
	if ( n === 0 ) return true;

	if ( n > x.cap ) {

		if ( x.ptr !== 0 ) slab.free( x.ptr );
		x.ptr = 0; x.cap = 0;
		const cap = n + ( n >>> 2 );
		x.ptr = own( owner, cap * EXT_BYTES );
		if ( x.ptr === 0 ) return false;
		x.cap = cap;

	}

	const np = x.pgeom.length;

	if ( np > x.pcap ) {

		if ( x.pptr !== 0 ) slab.free( x.pptr );
		x.pptr = 0; x.pcap = 0;
		const cap = np + ( np >>> 2 );
		x.pptr = own( owner, cap * 8 );
		if ( x.pptr === 0 ) return false;
		x.pcap = cap;

	}

	for ( let j = 0, q = x.ptr >>> 2; j < n; j ++, q += EXT_BYTES / 4 ) {

		const pair = x.pair[ j ];
		MEM_U32[ q ] = x.pos[ j ]; MEM_U32[ q + 1 ] = pair >= 0 ? x.fl[ j ] | X_OK : 0;
		MEM_U32[ q + 10 ] = x.gslots[ j ]; MEM_U32[ q + 11 ] = Math.max( pair, 0 ); MEM_U32[ q + 12 ] = 0; MEM_U32[ q + 13 ] = x.vari[ j ] << 8;

	}

	return true;

}

function own( owner, bytes ) {

	try { return slab.mallocFor( owner, bytes ); } catch ( e ) { if ( e instanceof slab.OutOfMemory ) return 0; throw e; }

}

// the list WebGLRenderer pushes an item with this material to
function listOfWebGL( m ) { return m.transmission > 0.0 ? 1 : ( m.transparent === true ? 2 : 0 ); }

// The visible groups of every distinct (geometry, material array), as projectObject walks them. False: memory full.
function syncGroups( x, owner, materialRecord, listOf ) {

	x.ng = x.gmats.length = 0;
	// cm / cs: the material last met at each visible group (counted over all pairs, in order) and its slot. A material's
	// slot is its for life ( slotOf: the handle is never taken from a live owner ), so the same material needs no lookup
	// (o3dv-building: one a group, every render). A slot of 0 is not kept: materialRecord says 0 for what is not a material
	const cm = x.cm, cs = x.cs;
	let k = 0;

	for ( let j = 0, l = x.pgeom.length; j < l; j ++ ) {

		const groups = x.pgeom[ j ].groups, material = x.pmat[ j ], at = x.ng;
		let ok = Array.isArray( groups );

		for ( let i = 0, il = ok ? groups.length : 0; i < il; i ++ ) {

			const group = groups[ i ];
			if ( group === null || group === undefined ) { ok = false; break; } // stock throws there
			const m = material[ group.materialIndex ];

			if ( m && m.visible ) {

				let slot = cs[ k ];

				if ( cm[ k ] !== m ) {

					slot = materialRecord( m );
					cm[ k ] = slot !== 0 ? m : undefined;
					cs[ k ] = slot;

				}

				k ++;
				const list = listOf( m );
				if ( slot === 0 ) { ok = false; break; }

				if ( x.ng === x.gcap ) {

					const cap = Math.max( 64, x.gcap * 2 ), b = own( owner, cap * 16 );
					if ( b === 0 ) return false;
					if ( x.gptr !== 0 ) { slab.U8.copyWithin( b, x.gptr, x.gptr + x.ng * 16 ); slab.free( x.gptr ); }
					x.gptr = b; x.gcap = cap;

				}

				const start = wholeNumber( group.start ), count = wholeNumber( group.count ), q = ( x.gptr >>> 2 ) + 4 * x.ng;
				MEM_U32[ q ] = ( i | list << 30 ) >>> 0; MEM_U32[ q + 1 ] = slot; MEM_U32[ q + 2 ] = start; MEM_U32[ q + 3 ] = count;
				x.gmats.push( m );
				x.ng ++;

			}

		}

		const q = ( x.pptr >>> 2 ) + 2 * j;
		MEM_U32[ q ] = at; MEM_U32[ q + 1 ] = ok ? x.ng - at : NOT_OK;

	}

	if ( cm.length > k ) cm.length = cs.length = k; // no material held past its last group
	return true;

}

/**
 * The records for the render under way. Reads user-reachable fields and may allocate (a material's first slot): run
 * it before any typed array is fetched. The stores go through the live MEM_* bindings, each after its value was read.
 * False if the memory is full.
 */
export function kindsSync( x, owner, geometryRecord, materialRecord, how = null ) {

	const listOf = how === null ? listOfWebGL : how.listOf;
	if ( x.pgeom.length > 0 && syncGroups( x, owner, materialRecord, listOf ) === false ) return false;

	const live = x.live, objs = x.objs, fls = x.fl, mats = x.mats, slots = x.slots, geoms = x.geoms, gslots = x.gslots;

	for ( let h = 0, l = live.length, q0 = x.ptr >>> 2; h < l; h ++ ) {

		const j = live[ h ], q = q0 + j * ( EXT_BYTES / 4 ), d = ( q >>> 1 ) + 1;
		let fl = fls[ j ], items = 0, n = 0, list = x.vari[ j ] << 8;

		if ( ( fl & X_SPRITE ) !== 0 ) {

			const o = objs[ j ], m = o.material, g = o.geometry, c = o.center;
			if ( m !== mats[ j ] ) { slots[ j ] = materialRecord( m ); mats[ j ] = m; }
			if ( g !== geoms[ j ] ) { gslots[ j ] = geometryRecord( g ); geoms[ j ] = g; }

			if ( slots[ j ] !== 0 && gslots[ j ] !== 0 && c !== null && c !== undefined ) {

				// Frustum.intersectsSprite: 0.7071067811865476 + ( 0.5, 0.5 ).distanceTo( center )
				const dx = 0.5 - c.x, dy = 0.5 - c.y, r = 0.7071067811865476 + Math.sqrt( dx * dx + dy * dy );
				MEM_F64[ d ] = 0; MEM_F64[ d + 1 ] = 0; MEM_F64[ d + 2 ] = 0; MEM_F64[ d + 3 ] = r;
				if ( m.visible ) { n = 1; list |= listOf( m ); }
				items = slots[ j ];
				fl |= X_OK | X_SPHERE;

			}

		} else {

			if ( ( fl & X_OWN ) !== 0 ) {

				const s = objs[ j ].boundingSphere;

				if ( s !== null && s !== undefined ) {

					const c = s.center, cx = c.x, cy = c.y, cz = c.z, r = s.radius;
					MEM_F64[ d ] = cx; MEM_F64[ d + 1 ] = cy; MEM_F64[ d + 2 ] = cz; MEM_F64[ d + 3 ] = r;
					fl |= X_SPHERE;

				}

			}

			if ( ( fl & X_GROUPS ) !== 0 ) { items = x.pair[ j ]; fl |= X_OK; } else if ( slots[ j ] !== 0 ) {

				const m = mats[ j ];
				if ( m.visible ) { n = 1; list |= listOf( m ); }
				items = slots[ j ];
				fl |= X_OK;

			}

		}

		MEM_U32[ q + 1 ] = fl;
		MEM_U32[ q + 10 ] = gslots[ j ]; MEM_U32[ q + 11 ] = items; MEM_U32[ q + 12 ] = n; MEM_U32[ q + 13 ] = list;

	}

	return true;

}

/** WebGPURenderer takes the depth of an object that has a sphere of its own from its geometry's all the same: those spheres, for `stamp`. */
export function kindsGeometry( x, stamp ) {

	for ( let j = 0; j < x.n; j ++ ) {

		const g = x.gslots[ j ];
		if ( ( x.fl[ j ] & X_OWN ) === 0 || g === 0 ) continue;
		const s = x.geoms[ j ].boundingSphere;
		if ( s === null || s === undefined ) continue; // three computes it for the first object that needs it
		const c = s.center, cx = c.x, cy = c.y, cz = c.z, r = s.radius, p = G.SPHERE.at( g );
		MEM_F64[ p ] = cx; MEM_F64[ p + 1 ] = cy; MEM_F64[ p + 2 ] = cz; MEM_F64[ p + 3 ] = r;
		MEM_U32[ G.STAMP.at( g ) ] = stamp;

	}

}

/** The submit organ's facts of the materials in arrays ( cull.js syncInputs has those of the single ones ). */
export function kindsFacts( x, stamp ) {

	for ( let i = 0, l = x.ng, q = x.gptr >>> 2; i < l; i ++ ) {

		const slot = MEM_U32[ q + 4 * i + 1 ];
		if ( MEM_U32[ M.STAMP.at( slot ) ] === stamp ) continue; // one met before
		const f = materialFlags( x.gmats[ i ] );
		MEM_U32[ M.FLAGS.at( slot ) ] = f; MEM_U32[ M.STAMP.at( slot ) ] = stamp;

	}

}
