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
//           slot, u32 items (material slot, or first entry of the groups block), u32 n, u32 list | materialVariant << 8
//   x.gptr  8 bytes per visible group of each distinct (geometry, material array): u32 group index | list << 30, u32
//           material slot
//   writes: kindsCollect ( pos, geometry, variant ), kindsSync ( the rest )      reads: kernel (cull_run)

import { slab, MEM_F64, MEM_U32 } from './slab.js';

const X_OK = 1, X_SPHERE = 2, X_OWN = 4, X_SPRITE = 8, X_GROUPS = 16, X_EACH = 32;
const EXT_BYTES = 56;

/** The kinds state of a scene (one per scene cache; no memory until something is added). */
export function kindsNew() {

	return { n: 0, objs: [], fl: [], mats: [], slots: [], geoms: [], gslots: [], pair: [], pairs: [], byArray: null, ptr: 0, cap: 0, gptr: 0, gcap: 0, ng: 0, pos: [], vari: [] };

}

export function kindsClear( x ) {

	x.n = 0; x.pairs.length = 0; x.byArray = null;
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
		if ( pair === undefined ) { pair = x.pairs.length; m.set( geometry, pair ); x.pairs.push( { geometry, material, at: 0, n: 0, ok: false } ); }

	}

	const inst = o.isInstancedMesh ? 2 : 0, skin = o.isSkinnedMesh ? 1 : 0; // WebGLRenderLists materialVariant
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
		const cap = n + ( n >> 2 );
		x.ptr = own( owner, cap * EXT_BYTES );
		if ( x.ptr === 0 ) return false;
		x.cap = cap;

	}

	for ( let j = 0, q = x.ptr >>> 2; j < n; j ++, q += EXT_BYTES / 4 ) { MEM_U32[ q ] = x.pos[ j ]; MEM_U32[ q + 1 ] = 0; }
	return true;

}

function own( owner, bytes ) {

	try { return slab.mallocFor( owner, bytes ); } catch ( e ) { if ( e instanceof slab.OutOfMemory ) return 0; throw e; }

}

// the list three pushes an item with this material to
function listOf( m ) { return m.transmission > 0.0 ? 1 : ( m.transparent === true ? 2 : 0 ); }

// The visible groups of every distinct (geometry, material array), as projectObject walks them. False: memory full.
function syncGroups( x, owner, materialRecord ) {

	x.ng = 0;

	for ( let j = 0, l = x.pairs.length; j < l; j ++ ) {

		const p = x.pairs[ j ], groups = p.geometry.groups, material = p.material;
		p.at = x.ng; p.ok = Array.isArray( groups );
		if ( p.ok === false ) { p.n = 0; continue; }

		for ( let i = 0, il = groups.length; i < il; i ++ ) {

			const group = groups[ i ];
			if ( group === null || group === undefined ) { p.ok = false; break; } // stock throws there
			const m = material[ group.materialIndex ];

			if ( m && m.visible ) {

				const slot = materialRecord( m ), list = listOf( m );
				if ( slot === 0 ) { p.ok = false; break; }

				if ( x.ng === x.gcap ) {

					const cap = Math.max( 64, x.gcap * 2 ), b = own( owner, cap * 8 );
					if ( b === 0 ) return false;
					if ( x.gptr !== 0 ) { slab.U8.copyWithin( b, x.gptr, x.gptr + x.ng * 8 ); slab.free( x.gptr ); }
					x.gptr = b; x.gcap = cap;

				}

				const q = ( x.gptr >>> 2 ) + 2 * x.ng;
				MEM_U32[ q ] = ( i | list << 30 ) >>> 0; MEM_U32[ q + 1 ] = slot;
				x.ng ++;

			}

		}

		p.n = x.ng - p.at;

	}

	return true;

}

/**
 * The records for the render under way. Reads user-reachable fields and may allocate (a material's first slot): run
 * it before any typed array is fetched. The stores go through the live MEM_* bindings, each after its value was read.
 * False if the memory is full.
 */
export function kindsSync( x, owner, geometryRecord, materialRecord ) {

	if ( x.pairs.length > 0 && syncGroups( x, owner, materialRecord ) === false ) return false;

	const objs = x.objs, fls = x.fl, mats = x.mats, slots = x.slots, geoms = x.geoms, gslots = x.gslots;

	for ( let j = 0, l = x.n, q = x.ptr >>> 2; j < l; j ++, q += EXT_BYTES / 4 ) {

		const d = ( q >>> 1 ) + 1;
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

			if ( ( fl & X_GROUPS ) !== 0 ) {

				const p = x.pairs[ x.pair[ j ] ];
				if ( p.ok === true ) { items = p.at; n = p.n; fl |= X_OK; }

			} else if ( slots[ j ] !== 0 ) {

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
