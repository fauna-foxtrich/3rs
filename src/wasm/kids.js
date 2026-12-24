// 3rs: object.children and object.parent, as three's own code reads them (and slab.js, whose cached orders depend on them).
//
// `children` of a slab-backed Object3D is an accessor on the prototype. An array that user code never read cannot have been
// edited by it, and add() / remove() report what they do; so only the arrays somebody did read are compared with the cached
// order before the order is used (slab.js, holdKids / kidsMoved). Three's own loops read them with kidsOf(), which does not
// count as reading: a page that only uses add, remove and traverse pays nothing at all, one that holds an array pays for
// comparing its elements by identity, without touching the objects (3rs/reports/children.md has the numbers).
// This file imports nothing, so that Box3 and the like stay as small as they were.

export const kChildren = Symbol( '3rs_children' );
export const kParent = Symbol( '3rs_parent' );

/** The object three's own code is reading or writing right now; its accessors then stay quiet. */
export let QUIET = null;

/**
 * object.children without handing it out. Reads the public name, so that a stock object, a plain one with a children
 * array, or a class field `children = []` in a subclass (an own property over the accessor) gives what stock would read.
 */
export function kidsOf( o ) {

	QUIET = o;
	const children = o.children; // if this throws, only `o` stays quiet, until the next call
	QUIET = null;
	return children;

}

/** Lets go of an object whose `children` threw. */
export function unquiet() { QUIET = null; }

/** object.parent = parent, by three's own code, which reports the change itself. */
export function setParent( o, parent ) {

	QUIET = o;
	o.parent = parent;
	QUIET = null;

}
