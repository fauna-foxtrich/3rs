// 3rs render seam: the 'dispose' hook of the resource spaces (3rs/RENDER-SEAM.md §3), kept apart from slab.js so
// that BufferGeometry and Material can call it without importing the slab. A space registers itself here when
// slab.space() creates it; until then the hook is one empty loop.
//
// Why a hook and not a 'dispose' event listener: a listener creates the resource's `_listeners` own property
// before stock would (three's unit tests compare clones property by property and see it). The cost: a
// `dispatchEvent( { type: 'dispose' } )` made by hand, without dispose(), does not bump GEN (nothing reads GEN
// yet; S8's cross-render caches must keep this in mind).

import { stamps } from './stamp.js';

const _spaces = [];

/** The notes of the 'material' space: Material's constructor reserves its place in them (stamp.js). */
export const materialNotes = /*@__PURE__*/ stamps();

/** slab.js: a new resource space, `{ handles, bump( slot ) }`. */
export function disposeRegister( space ) { _spaces.push( space ); }

/** 3RS-HOOK: first statement of BufferGeometry.dispose / Material.dispose. The slot is kept, its GEN bumped. */
export function spaceDispose( owner ) {

	for ( let i = 0; i < _spaces.length; i ++ ) {

		const s = _spaces[ i ], h = s.handles.of( owner );
		if ( h !== undefined && h.slot !== 0 ) s.bump( h.slot );

	}

}
