// 3rs render seam S8 (3rs/reports/render-s8.md): which VAO a draw needs, and whether three's attribute setup would do
// anything for it. Readers: WebGLBindingStates.setup (every draw three's own code makes, main and shadow) and the
// submit organ's replay.
//
// three's bindingStates.setup, per draw: four dictionary lookups ( geometry.id, object id, program.id, wireframe ), then
// needsUpdate: a for-in over the program's attributes comparing geometry.attributes[ name ] (and its .data) and the index
// with what the VAO was last set up from, then attributes.update( index ) (a WeakMap lookup and a version compare).
// Nearly always the answer is "bind this VAO, nothing else". Here the same comparison is made against a record of
// fixed fields kept with the state, found through the geometry's resource-space handle:
//
//   handle.b    the binding records of this geometry, one per program that drew it (any renderer: program ids are
//               global). On the seam's handle, not on the geometry; it lives and dies with the geometry. A record has the list and not the
//               handle: three keeps the state of a geometry that was dropped without dispose(), and the handle's collection
//               is what frees the geometry's slot.
//   record      { state, pid, list, p, n, u, c, t, u1, u2, u3, il, index, ib }: the eight attributes a program may use, the
//               index, and ib, three's own buffer record of the index ( attributes.get( index ) ).
//
// Exact, with no validity rule: every comparison is made live at the draw, on what three compares. An attribute the
// program does not use is compared too (a miss costs three's setup, which then finds nothing to do). ib.version is what
// attributes.update( index ) compares; WebGLAttributes.remove sets it to - 1. three's release functions drop the
// record ( bindDrop ). A record that failed the comparison is void until three's setup has run and it is written again.
// Not exact, by choice: a `.data` property that user code adds to a plain BufferAttribute after the record was made.
// Not kept (three's setup every time, as before): a program with an active attribute outside the
// eight (instancing, skinning, custom shaders), an InstancedMesh (its VAO is per object), RawShaderMaterial (its program can be
// shared with an InstancedMesh), an interleaved index, wireframe ( setup does not ask ).

import { G } from './render.js';

/** kept: records written after three's setup. found: draws answered from a record. */
export const bindStats = { kept: 0, found: 0 };

const kPlain = Symbol( '3rs_bindPlain' ); // on three's WebGLProgram: its active attributes are all among the eight
const MAX_RECORDS = 8;
const NAMES = [ 'position', 'normal', 'uv', 'color', 'tangent', 'uv1', 'uv2', 'uv3' ];

function plainProgram( program ) {

	const a = program.getAttributes(), cfg = globalThis.__3RS;
	let plain = true;
	if ( cfg !== undefined && cfg !== null ) cfg.bindStats = bindStats; // tests and benches: only when the page set __3RS up

	for ( const name in a ) {

		if ( a[ name ].location >= 0 && NAMES.includes( name ) === false ) plain = false;

	}

	return program[ kPlain ] = plain;

}

const data = a => a ? a.data : undefined; // needsUpdate: `geometryAttribute && cached.data !== geometryAttribute.data`

/** The record's comparison: would three's needsUpdate say false, and its attributes.update( index ) do nothing? */
function bindHolds( r, geometry, index ) {

	const a = geometry.attributes;
	if ( r.index !== index || r.p !== a.position || r.n !== a.normal || r.u !== a.uv || r.c !== a.color || r.t !== a.tangent || r.u1 !== a.uv1 || r.u2 !== a.uv2 || r.u3 !== a.uv3 ) return false;
	if ( index !== null && r.ib.version < index.version ) return false;
	return r.il === null || holdsData( r.il, a );

}

function holdsData( d, a ) {

	for ( let i = 0; i < 8; i ++ ) if ( d[ i ] !== data( a[ NAMES[ i ] ] ) ) return false;
	return true;

}

// a void record names no attribute: three has let go of the ones it was made from
function clear( r ) {

	r.index = undefined;
	r.p = r.n = r.u = r.c = r.t = r.u1 = r.u2 = r.u3 = r.il = r.ib = null;

}

/** The binding state three's setup would end with for this draw if it had nothing else to do; null: call three's. */
export function bindFind( program, geometry, index ) {

	const sp = G.space;
	if ( sp === null ) return null;
	const h = sp.handles.of( geometry );
	if ( h === undefined ) return null;
	const b = h.b;
	if ( b === undefined ) return null;
	const pid = program.id;

	for ( let i = 0; i < b.length; i ++ ) {

		const r = b[ i ];

		if ( r.pid === pid ) {

			if ( bindHolds( r, geometry, index ) ) { bindStats.found ++; return r.state; }
			clear( r ); // void: three's setup is about to change what the state was set up from
			return null;

		}

	}

	return null;

}

/** three's setup has just run for this draw: `state` is set up from the geometry as it is now, if no user code ran in it ( `quiet` ). */
export function bindKeep( state, object, material, program, geometry, index, attributes, quiet ) {

	// What the state's record said is over, whoever's it was: three finds its states by geometry.id, and two copies of three.js
	// count their geometries alike, so this draw's geometry may not be the one the record was made for.
	if ( state.b !== null ) clear( state.b );
	if ( quiet === false ) return;

	let h, ib = null;
	const sp = G.space;
	let keep = sp !== null && object.isInstancedMesh !== true && material.isRawShaderMaterial !== true && ( index === null || index.isInterleavedBufferAttribute !== true ) &&
		( h = sp.handles.of( geometry ) ) !== undefined && h.slot !== 0;
	if ( keep ) { const plain = program[ kPlain ]; keep = plain === undefined ? plainProgram( program ) : plain; }
	if ( keep && index !== null ) { ib = attributes.get( index ); keep = ib !== undefined; }
	// the state may have a record of another geometry: a Proxy, an Object.create( geometry ) have the id of their source, by which three finds states
	if ( keep === false ) { if ( state.b !== null ) clear( state.b ); return; }

	let r = state.b;

	if ( r === null ) {

		if ( h.b === undefined ) h.b = [];
		if ( h.b.length >= MAX_RECORDS ) h.b.shift().state.b = null; // the oldest goes back to three's setup
		r = state.b = { state, pid: program.id, list: h.b, p: null, n: null, u: null, c: null, t: null, u1: null, u2: null, u3: null, il: null, index: undefined, ib: null };
		h.b.push( r );

	}

	const a = geometry.attributes;
	r.p = a.position; r.n = a.normal; r.u = a.uv; r.c = a.color; r.t = a.tangent; r.u1 = a.uv1; r.u2 = a.uv2; r.u3 = a.uv3;
	r.index = index; r.ib = ib;
	const d = NAMES.map( name => data( a[ name ] ) );
	r.il = d.every( x => x === undefined ) ? null : d;
	bindStats.kept ++;

}

/** three releases a binding state (geometry, program or object disposed): it is never found again. */
export function bindDrop( state ) {

	const r = state.b;

	if ( r !== null ) {

		state.b = null;
		const i = r.list.indexOf( r );
		if ( i !== - 1 ) r.list.splice( i, 1 );

	}

	return state;

}
