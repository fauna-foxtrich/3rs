// 3rs organ "batch": a count for each object of changes that its draw record does not see ( src/wasm/batch.js ). Written by the setters of geometry, material,
// castShadow, receiveShadow, callbacks and count; null until a WebGPURenderer first draws objects together.

import { kSlot, MEM_U32 } from './slab.js';

export let touchColumn = null;
export function setTouchColumn( c ) { touchColumn = c; }

export function touched( object ) {

	if ( touchColumn === null ) return;
	const h = object[ kSlot ];
	if ( h !== undefined ) MEM_U32[ touchColumn.at( h.i ) ] ++;

}

// `count`, a field of each mesh that stays one among its keys. Defined while the mesh is made it costs 0.2 us and nothing later; put over a field that is there it would
// turn the mesh into a slow object ( a dictionary ), for the application too. So: for meshes made after the first WebGPURenderer; the others are looked at ( batch.js, LOOK ).

const kCount = Symbol( '3rs_count' );
const count = { configurable: true, enumerable: true, get() { const n = this[ kCount ]; return n === undefined ? 1 : n; }, set( v ) { if ( v !== this[ kCount ] ) { this[ kCount ] = v; touched( this ); } } };
let counting = false;

export function countMeshes() { counting = true; }
export function newCount( mesh ) { if ( counting ) Object.defineProperty( mesh, 'count', count ); else mesh.count = 1; }
