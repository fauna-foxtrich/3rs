// 3rs organ "batch": a count for each object of changes that its draw record does not see ( src/wasm/batch.js ). Written by the setters of geometry, material,
// receiveShadow, callbacks and count; null until a WebGPURenderer first draws objects together.

import { kSlot, MEM_U32 } from './slab.js';

export let touchColumn = null;
export function setTouchColumn( c ) { touchColumn = c; }

export function touched( object ) {

	if ( touchColumn === null ) return;
	const h = object[ kSlot ];
	if ( h !== undefined ) MEM_U32[ touchColumn.at( h.i ) ] ++;

}
