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
//               global). On the seam's handle, not on the geometry; it lives and dies with the geometry.
//   record      { state, pid, p, n, u, c, t, u1, u2, u3, il, index, ib }: the eight attributes a program may use, the
//               index, and ib, three's own buffer record of the index ( attributes.get( index ) ).
//
// Exact, with no validity rule: every comparison is made live at the draw, on what three compares. An attribute the
// program does not use is compared too (a miss costs three's setup, which then finds nothing to do). ib.version is what
// attributes.update( index ) compares; WebGLAttributes.remove sets it to - 1. three's release functions drop the
// record ( bindDrop ). A record that failed the comparison is void until three's setup has run and it is written again.
// Not exact, by choice: a `.data` property that user code adds to a plain BufferAttribute after the record was made. Not kept (three's setup every time, as before): a program with an active attribute outside the
// eight (instancing, skinning, custom shaders), an InstancedMesh (its VAO is per object), RawShaderMaterial (its program can be
// shared with an InstancedMesh), an interleaved index, wireframe ( setup does not ask ).

import { G } from './render.js';

/** kept: records written after three's setup. found: draws answered from a record. */
export const bindStats = { kept: 0, found: 0 };

const kPlain = Symbol( '3rs_bindPlain' ); // on three's WebGLProgram: its active attributes are all among the eight
const MAX_RECORDS = 8;

function plainProgram( program ) {

	const a = program.getAttributes(), cfg = globalThis.__3RS;
	let plain = true;
	if ( cfg !== undefined && cfg !== null ) cfg.bindStats = bindStats; // tests and benches: only when the page set __3RS up

	for ( const name in a ) {

		if ( a[ name ].location < 0 ) continue;
		if ( name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color' && name !== 'tangent' && name !== 'uv1' && name !== 'uv2' && name !== 'uv3' ) plain = false;

	}

	return program[ kPlain ] = plain;

}

const data = a => a ? a.data : undefined; // needsUpdate: `geometryAttribute && cached.data !== geometryAttribute.data`

/** The record's comparison: would three's needsUpdate say false, and its attributes.update( index ) do nothing? */
export function bindHolds( r, geometry, index ) {

	const a = geometry.attributes;
	if ( r.index !== index || r.p !== a.position || r.n !== a.normal || r.u !== a.uv || r.c !== a.color || r.t !== a.tangent || r.u1 !== a.uv1 || r.u2 !== a.uv2 || r.u3 !== a.uv3 ) return false;
	if ( index !== null && r.ib.version < index.version ) return false;
	return r.il === null || holdsData( r.il, a );

}

function holdsData( d, a ) {

	return d[ 0 ] === data( a.position ) && d[ 1 ] === data( a.normal ) && d[ 2 ] === data( a.uv ) && d[ 3 ] === data( a.color ) &&
		d[ 4 ] === data( a.tangent ) && d[ 5 ] === data( a.uv1 ) && d[ 6 ] === data( a.uv2 ) && d[ 7 ] === data( a.uv3 );

}

/** The binding state three's setup would end with for this draw if it had nothing else to do; null: call three's. */
export function bindFind( program, geometry, index ) {

	const sp = G.space;
	if ( sp === null ) return null;
	const h = geometry[ sp.key ];
	if ( h === undefined ) return null;
	const b = h.b;
	if ( b === undefined ) return null;
	const pid = program.id;

	for ( let i = 0; i < b.length; i ++ ) {

		const r = b[ i ];

		if ( r.pid === pid ) {

			if ( bindHolds( r, geometry, index ) ) { bindStats.found ++; return r.state; }
			r.index = undefined; // void: three's setup is about to change what the state was set up from
			return null;

		}

	}

	return null;

}

/** three's setup has just run for this draw: `state` is set up from the geometry as it is now, if no user code ran in it ( `quiet` ). */
export function bindKeep( state, object, material, program, geometry, index, attributes, quiet ) {

	if ( quiet === false ) { if ( state.b !== null ) state.b.index = undefined; return; }

	const sp = G.space;
	if ( sp === null || object.isInstancedMesh === true || material.isRawShaderMaterial === true || ( index !== null && index.isInterleavedBufferAttribute === true ) ) return;
	const h = geometry[ sp.key ];
	if ( h === undefined || h.slot === 0 ) return;
	let plain = program[ kPlain ];
	if ( plain === undefined ) plain = plainProgram( program );
	if ( plain === false ) return;

	const ib = index === null ? null : attributes.get( index );
	if ( ib === undefined ) return;

	let r = state.b;

	if ( r === null ) {

		if ( h.b === undefined ) h.b = [];
		if ( h.b.length >= MAX_RECORDS ) h.b.shift().state.b = null; // the oldest goes back to three's setup
		r = state.b = { state, pid: program.id, h, p: null, n: null, u: null, c: null, t: null, u1: null, u2: null, u3: null, il: null, index: undefined, ib: null };
		h.b.push( r );

	}

	const a = geometry.attributes;
	r.p = a.position; r.n = a.normal; r.u = a.uv; r.c = a.color; r.t = a.tangent; r.u1 = a.uv1; r.u2 = a.uv2; r.u3 = a.uv3;
	r.index = index; r.ib = ib;
	const d = [ data( a.position ), data( a.normal ), data( a.uv ), data( a.color ), data( a.tangent ), data( a.uv1 ), data( a.uv2 ), data( a.uv3 ) ];
	r.il = d.every( x => x === undefined ) ? null : d;
	bindStats.kept ++;

}

/** three releases a binding state (geometry, program or object disposed): it is never found again. */
export function bindDrop( state ) {

	const r = state.b;

	if ( r !== null ) {

		state.b = null;
		const b = r.h.b, i = b.indexOf( r );
		if ( i !== - 1 ) b.splice( i, 1 );

	}

	return state;

}
