// 3rs: a note on an object that belongs to that object alone.
//
// What an organ keeps for a geometry or a material (its slot, a copy of its triangles) must not follow the user's copies of
// it. A symbol property does: Object.assign and spread copy it, Object.create inherits it, and the copy was then drawn as
// its source. A private field is neither copied nor inherited, does not show up on the object, and holds nothing alive but
// the note. JavaScript lets a class add one to an object it did not make: the base constructor returns that object.
//
// Measured on the M1, 10,000 owners of two shapes: 10.2 ns a read against 6.9 for the symbol (a WeakMap: 16.2), 142 ns to
// add one against 76. Nothing reads one per object and frame but bind.js, once per draw that changes geometry.
//
// reserve( owner ) adds it empty, early. Safari's engine gives an object that already has more than 64 properties a hidden
// class of its own when a private field is added to it. A material has a hundred: with 10,000 of them noted after they were
// made, three's reads of `material.*` found 10,000 classes, and a frame took 34 ms where stock takes 21.

/** A new kind of note: `of( owner )` gives the owner's, undefined if it has none; `put( owner, note )` once, false if it cannot have one; `reserve( owner )` in the constructor of a class with many properties. */
export function stamps() {

	const Owner = function ( owner ) { return owner; };

	return class Stamp extends Owner {

		#note;

		constructor( owner, note ) { super( owner ); this.#note = note; }

		static of( owner ) { return #note in owner ? owner.#note : undefined; }

		static put( owner, note ) {

			if ( Object.isExtensible( owner ) === false ) return false; // frozen, sealed: some engines would take a private field, others throw
			if ( #note in owner ) owner.#note = note; else new Stamp( owner, note );
			return true;

		}

		static reserve( owner ) { new Stamp( owner, undefined ); }

	};

}
