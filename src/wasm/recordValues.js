// 3rs organ "record", third part: the plain values of materials ( numbers, colors, vectors, texture matrices ) in wasm memory. Contract: 3rs/WEBGPU-SEAM.md, "Values of materials".
//
// three reads them from the material for every object it refreshes, and compares each with the object's uniform block. Here they are read once per material,
// builder state and user epoch ( record.js ), into a row; the kernel ( record.rs, `compare` ) compares the row with what each object's block shows, in the
// call that runs the list, and writes what differs into the pool's page, in the call that puts the matrices there.
// The kernel only says what three's refresh would write. Whether three would refresh the object at all is decided as before, by three's own notes.
//
//   valuesFind( r, renderObject, facts )   three has just refreshed the object: the row whose values its block shows, or null ( three's way, with notes of the material )
//   valuesLearn( r, row )                  the record is known from here: take over what the block shows
//   valuesSame( r )                        is nothing else of the material changed, and the row read at this epoch?
//   valuesTurn( r )                        the kernel answers for this refresh: has it compared with the row as it is now?
//   valuesSwap( r, due ), valuesCatchUp()  what differs is what the block shows; `binding.values` and `binding.buffer` are asked for
//   valuesList( list )                     before the kernel runs a list: read the rows that were needed the last time
//   valuesLent( material )                 Renderer.renderObject lends an override material values of an object's own
//
// Switch: 'record-materials'. Nothing runs on import. Memory: 8 bytes a number and row, 48 + 16 a number for each record, reused and not given back.

import { slab, MEM_U32, MEM_F64 } from './slab.js';
import { epoch, kernel, current, partCoverage, recordSettle } from './record.js';
import { materialRefractionRatio } from '../nodes/accessors/MaterialProperties.js';
import { Texture } from '../textures/Texture.js';
import { Matrix3 } from '../math/Matrix3.js';

// u32 words, see record.rs: struct Values; a row is its number and, from word 2, the values
const V_ROW = 0, V_LAYOUT = 1, V_SEEN = 2, V_BASE = 3, V_CHANGED = 4, V_DUE = 6, V_BEHIND = 8, V_HALF = 10, V_WORDS = 12;
export const R_VALUES = 136; // of a record

const NUMBER = 1, VECTOR2 = 2, COLOR = 3, MATRIX3 = 9; // how many numbers
const MOST = 64, CHUNK = 32;

/** `rows`: rows read; `odd`: of these, with something in them that is not for the kernel; `again`: compared at the turn; `none`: builder states with a uniform we do not know. */
export const valueCoverage = { rows: 0, odd: 0, again: 0, none: 0 };

// ---- memory --------------------------------------------------------------------------------------

const free = new Map(); // bytes -> addresses ( u32 index )

function take( bytes ) {

	let list = free.get( bytes );
	if ( list === undefined ) free.set( bytes, list = [] );

	if ( list.length === 0 ) {

		const at = slab.tryMalloc( CHUNK * bytes ) >>> 2;
		if ( at === 0 ) return 0;
		for ( let i = CHUNK - 1; i >= 0; i -- ) list.push( at + i * bytes / 4 );

	}

	return list.pop();

}

/** `mem`: { values, bytes } of a record. */
export function valuesFree( mem ) { if ( mem.values !== 0 ) free.get( mem.bytes ).push( mem.values ); mem.values = 0; }

const left = /*@__PURE__*/ new FinalizationRegistry( ( { at, bytes } ) => free.get( bytes ).push( at ) ); // rows nobody has any more

// ---- what a builder state reads of a material ------------------------------------------------------

const _layouts = /*@__PURE__*/ new Map(); // the kernel's part, by content: never given back, since a record that was dropped may still name it

class Layout {

	constructor() {

		this.at = 0;
		this.size = 0; // numbers
		this.block = null; // the uniforms it was made from: all blocks of a builder state share them
		this.uniforms = []; // of these, the material's
		this.reads = null; this.textureReads = null; // functions, one for each property
		this.kinds = []; this.properties = []; // where each comes from
		this.textures = []; // properties with a texture of the block
		this.environment = false; // it has the environment's values, which are the scene's or the material's
		this.rows = new WeakMap(); // material -> Row

	}

}

function makeLayout( facts, binding, world, normal, numbers, state ) {

	const l = new Layout(), entries = [], { uniforms } = binding, { updateNodes } = state;
	l.block = uniforms; l.environment = facts.environment;

	for ( const u of uniforms ) {

		if ( u === world || u === normal || numbers.includes( u ) ) continue;

		const { node } = u.nodeUniform;
		let p = node === materialRefractionRatio ? 'refractionRatio' : facts.propertyOf.get( node ), kind = 0;

		if ( p !== undefined ) kind = u.isNumberUniform === true ? NUMBER : u.isVector2Uniform === true ? VECTOR2 : u.isColorUniform === true ? COLOR : 0;
		else if ( node._textureOf !== undefined ) {

			// of a texture of the material, which is in its node before the matrix is asked for

			const from = updateNodes.find( n => n.node !== undefined && n.node !== null && n.node === node._textureNode );
			p = facts.propertyOf.get( node._textureNode );
			if ( p !== undefined && u.isMatrix3Uniform === true && updateNodes.indexOf( from ) < updateNodes.indexOf( node ) ) kind = MATRIX3;

		} else if ( facts.uniforms.has( node ) && ( facts.environment || facts.center ) && facts.matrices.includes( node ) === false ) continue; // the environment's, a sprite's center: looked at apart

		if ( kind === 0 || ( kind === NUMBER && u.getType() !== 'float' ) || ( kind === VECTOR2 && u.getType() !== 'vec2' ) ) return null;

		l.uniforms.push( u ); l.kinds.push( kind ); l.properties.push( p );
		l.size += kind;
		entries.push( kind | u.offset << 8 );

	}

	if ( entries.length === 0 || entries.length > MOST ) return null;
	for ( const [ node, p ] of facts.propertyOf ) if ( node.isTextureNode === true ) l.textures.push( p );

	const key = entries.join();
	l.at = _layouts.get( key ) ?? 0;

	if ( l.at === 0 ) {

		l.at = slab.tryMalloc( 8 + entries.length * 4 ) >>> 2;
		if ( l.at === 0 ) return null;
		MEM_U32.set( [ entries.length, l.size, ...entries ], l.at );
		_layouts.set( key, l.at );

	}

	return l;

}

// ---- rows ----------------------------------------------------------------------------------------

let numbers = 0; // of contents: no two rows, and no two contents of one, have the same
let fresh = false; // the row being read has other values than before

class Row {

	constructor( at, layout, material, observer ) {

		this.at = at; // u32 index
		this.layout = layout;
		this.material = material;
		this.observer = observer;
		this.epoch = NaN;
		this.number = 0; // as in wasm memory
		this.good = false;
		this.structure = 1; // moves with everything of the material that is not in the row, and that a refresh would show
		this.textures = layout.textures.map( () => null ); this.versions = layout.textures.map( () => 0 );
		this.wireframe = undefined;
		this.autos = 0; this.autosWere = 0; // which textures make their matrix themselves: three does not notice when that changes, so the new one shows with an object's next refresh, whenever that is
		this.env = layout.environment ? [] : null;
		this.late = null; // textures whose `matrix` three would have brought up to date by now
		this.pass = 0; // the list that has it among its rows

	}

}

/** The same number, a -0 and a 0 told apart? ( the kernel takes them for equal, as three does; but a vector is written with the sign it has ) */
function put( i, v ) {

	if ( typeof v !== 'number' || v !== v ) return false;
	if ( Object.is( MEM_F64[ i ], v ) === false ) { MEM_F64[ i ] = v; fresh = true; }
	return true;

}

const _uv = /*@__PURE__*/ new Matrix3();

function readMatrix( row, t, i ) {

	if ( ! t || t.isTexture !== true || t.updateMatrix !== Texture.prototype.updateMatrix ) return false;
	let e = t.matrix.elements;
	row.autos = row.autos * 2 + ( t.matrixAutoUpdate === true ? 1 : 0 );

	if ( t.matrixAutoUpdate === true ) { // as Texture.updateMatrix(), which three calls when it refreshes an object

		const { offset, repeat, center } = t, was = e;
		e = _uv.setUvTransform( offset.x, offset.y, repeat.x, repeat.y, t.rotation, center.x, center.y ).elements;
		for ( let k = 0; k < 9; k ++ ) if ( Object.is( was[ k ], e[ k ] ) === false ) { if ( row.late === null ) row.late = [ t ]; else if ( row.late.includes( t ) === false ) row.late.push( t ); break; }

	}

	for ( let k = 0; k < 9; k ++ ) if ( put( i + k, e[ k ] ) === false ) return false;
	return true;

}

// m[ name ] with a name that changes from one field to the next is several times slower than m.name, and this runs for every material in every frame
const READ = { color: m => m.color, emissive: m => m.emissive, specular: m => m.specular, opacity: m => m.opacity, roughness: m => m.roughness, metalness: m => m.metalness, emissiveIntensity: m => m.emissiveIntensity,
	shininess: m => m.shininess, reflectivity: m => m.reflectivity, alphaTest: m => m.alphaTest, normalScale: m => m.normalScale, bumpScale: m => m.bumpScale, aoMapIntensity: m => m.aoMapIntensity, lightMapIntensity: m => m.lightMapIntensity,
	map: m => m.map, normalMap: m => m.normalMap, roughnessMap: m => m.roughnessMap, metalnessMap: m => m.metalnessMap, aoMap: m => m.aoMap, emissiveMap: m => m.emissiveMap, alphaMap: m => m.alphaMap, lightMap: m => m.lightMap, bumpMap: m => m.bumpMap,
	clearcoat: m => m.clearcoat, clearcoatRoughness: m => m.clearcoatRoughness, ior: m => m.ior, specularIntensity: m => m.specularIntensity, specularColor: m => m.specularColor };
const readers = names => names.map( p => Object.hasOwn( READ, p ) ? READ[ p ] : m => m[ p ] );

function readValues( row, m ) {

	const { layout } = row, { kinds } = layout, properties = layout.reads ??= readers( layout.properties );

	for ( let n = 0, i = row.at + 2 >>> 1; n < kinds.length; n ++ ) {

		const v = properties[ n ]( m ), kind = kinds[ n ];
		if ( kind === NUMBER ) { if ( put( i, v ) === false ) return false; }
		else if ( kind === COLOR ) { if ( ! v || v.isColor !== true || put( i, v.r ) === false || put( i + 1, v.g ) === false || put( i + 2, v.b ) === false ) return false; }
		else if ( kind === VECTOR2 ) { if ( ! v || v.isVector2 !== true || put( i, v.x ) === false || put( i + 1, v.y ) === false ) return false; }
		else if ( readMatrix( row, v, i ) === false ) return false;
		i += kind;

	}

	return true;

}

function readRest( row, m ) {

	const { layout, textures, versions, env } = row, reads = layout.textureReads ??= readers( layout.textures );
	let same = row.wireframe === m.wireframe && row.autos === row.autosWere;
	row.wireframe = m.wireframe; row.autosWere = row.autos;

	for ( let i = 0; i < textures.length; i ++ ) {

		const t = reads[ i ]( m ), version = t ? t.version : 0;
		if ( t !== textures[ i ] || version !== versions[ i ] ) { textures[ i ] = t; versions[ i ] = version; same = false; }

	}

	if ( env !== null ) { // as NodeMaterialObserver.equalsMaterialData

		const { envMap: t, envMapIntensity, envMapRotation: e } = m, map = !! t && t.isTexture === true;
		const version = map ? t.version : 0, bound = map ? row.observer.getTextureData( t )._version : 0, x = e ? e.x : 0, y = e ? e.y : 0, z = e ? e.z : 0, order = e ? e.order : '';

		if ( env[ 0 ] !== t || env[ 1 ] !== version || env[ 2 ] !== bound || env[ 3 ] !== envMapIntensity || env[ 4 ] !== x || env[ 5 ] !== y || env[ 6 ] !== z || env[ 7 ] !== order ) {

			same = false;
			env[ 0 ] = t; env[ 1 ] = version; env[ 2 ] = bound; env[ 3 ] = envMapIntensity; env[ 4 ] = x; env[ 5 ] = y; env[ 6 ] = z; env[ 7 ] = order;

		}

	}

	if ( same === false ) row.structure ++;

}

function read( row ) {

	row.epoch = epoch; valueCoverage.rows ++;
	fresh = false; row.late = null; row.autos = 0;
	let good = false;

	try { good = readValues( row, row.material ); readRest( row, row.material ); } catch ( e ) { good = false; } // ( an accessor of the user's: three meets it at the object's turn )

	if ( fresh ) MEM_U32[ row.at ] = row.number = numbers = ( numbers + 1 >>> 0 ) || 1; // ( also if it was given up half way )
	if ( good === false ) valueCoverage.odd ++;
	row.good = good;

}

/** Is the row as the material is now, and for the kernel? ( src/wasm/batch.js ) */
export function rowRead( row ) {

	if ( row.epoch !== epoch ) read( row );
	return row.good;

}


function rowOf( layout, material, observer ) {

	let row = layout.rows.get( material );

	if ( row === undefined ) {

		const bytes = 8 + layout.size * 8, at = take( bytes );
		if ( at === 0 ) return null;
		MEM_U32.fill( 0, at, at + bytes / 4 );
		row = new Row( at, layout, material, observer );
		layout.rows.set( material, row );
		left.register( row, { at, bytes } );

	}

	if ( row.epoch !== epoch ) read( row );
	return row;

}

// ---- an override material is lent values of each object's own: nobody can read those once ------------

const _lent = /*@__PURE__*/ new WeakSet(); let lastLent = null;
export function valuesLent( material ) { if ( material !== lastLent ) { _lent.add( material ); lastLent = material; } }
export function wasLent( material ) { return material === lastLent || _lent.has( material ); } // ( three leaves some of them there )

// ---- learning ------------------------------------------------------------------------------------

/** The row of the object's material, if the block shows exactly what is in it. */
export function valuesFind( r, renderObject, facts ) {

	const observer = renderObject.getMonitor(), { binding } = r;
	const shown = binding.values; // ( first: it gives the uniforms their offsets )
	if ( facts.layout === undefined ) { facts.layout = makeLayout( facts, binding, r.world, r.normal, r.numbers, renderObject.getNodeBuilderState() ); if ( facts.layout === null ) valueCoverage.none ++; }

	const { layout } = facts;
	if ( layout === null || layout.block !== binding.uniforms ) return null;

	const row = rowOf( layout, renderObject.material, observer );
	if ( row === null || row.good === false ) return null;

	const { uniforms, kinds } = layout, F64 = MEM_F64;

	for ( let n = 0, i = row.at + 2 >>> 1; n < kinds.length; i += kinds[ n ++ ] ) {

		const { offset } = uniforms[ n ], nine = kinds[ n ] === MATRIX3;
		for ( let k = 0; k < kinds[ n ]; k ++ ) if ( shown[ offset + ( nine ? ( k / 3 | 0 ) * 4 + k % 3 : k ) ] !== F64[ i + k ] ) return null;

	}

	const bytes = V_WORDS * 4 + layout.size * 16, { mem } = r;

	if ( mem.values === 0 || mem.bytes !== bytes ) {

		const at = take( bytes );
		if ( at === 0 ) return null;
		recordSettle();
		MEM_U32[ r.at + R_VALUES ] = 0;
		valuesFree( mem );
		mem.values = at; mem.bytes = bytes;
		MEM_U32.fill( 0, at, at + V_WORDS );

	}

	return row;

}

export function valuesDue( r ) { const { values } = r.mem; return values !== 0 && ( MEM_U32[ values + V_DUE ] | MEM_U32[ values + V_DUE + 1 ] ) !== 0; }

/** `base`: byte address of the block in the pool's page, or 0. Nothing is due ( record.js, takeOver ). */
export function valuesLearn( r, row, base ) {

	const U32 = MEM_U32, F64 = MEM_F64;
	r.row = row;
	if ( row === null ) { if ( valuesDue( r ) ) recordSettle(); MEM_U32[ r.at + R_VALUES ] = 0; return; }

	const { layout } = row, v = r.mem.values, shown = r.binding.values, { uniforms, kinds } = layout;
	U32.fill( 0, v, v + V_WORDS );
	U32[ v + V_ROW ] = row.at * 4; U32[ v + V_LAYOUT ] = layout.at * 4; U32[ v + V_SEEN ] = row.number; U32[ v + V_BASE ] = base;

	for ( let n = 0, i = v + V_WORDS >>> 1; n < kinds.length; i += kinds[ n ++ ] ) {

		const { offset } = uniforms[ n ], nine = kinds[ n ] === MATRIX3;
		for ( let k = 0; k < kinds[ n ]; k ++ ) F64[ i + k ] = shown[ offset + ( nine ? ( k / 3 | 0 ) * 4 + k % 3 : k ) ];

	}

	U32[ r.at + R_VALUES ] = v * 4;

}

// ---- the turn ------------------------------------------------------------------------------------

export function valuesSame( r, structure ) {

	const { row } = r;
	if ( row.epoch !== epoch ) read( row );
	return row.good && row.structure === structure;

}

/** three would refresh the object now, and the kernel answers. */
export function valuesTurn( r ) {

	const { row } = r;

	if ( row.late !== null ) { const { late } = row; row.late = null; for ( const t of late ) t.updateMatrix(); }

	if ( MEM_U32[ r.mem.values + V_SEEN ] !== row.number ) {

		valueCoverage.again ++;
		slab.crossings ++;
		kernel.record_values( r.at * 4 );

	}

	if ( row.pass !== current.pass ) { row.pass = current.pass; current.rows.push( row ); }

}

let passes = 0;

/** What the objects of this list needed the last time is read first, so that the kernel compares it with its matrices. */
export function valuesList( list ) {

	const { rows } = list;
	list.pass = ++ passes;
	for ( let i = 0; i < rows.length; i ++ ) if ( rows[ i ].epoch !== epoch ) read( rows[ i ] );
	rows.length = 0;

}

export function valuesChanged( r ) { const v = r.mem.values + V_CHANGED; return ( MEM_U32[ v ] | MEM_U32[ v + 1 ] ) !== 0; }

/** The block shows the row's values from here on. `due`: the kernel copies them into the page; else they go into `buffer`, here. */
export function valuesSwap( r, due ) {

	const U32 = MEM_U32, v = r.mem.values, a = U32[ v + V_CHANGED ], b = U32[ v + V_CHANGED + 1 ];
	partCoverage.values ++;
	U32[ v + V_CHANGED ] = U32[ v + V_CHANGED + 1 ] = 0;
	U32[ v + V_BEHIND ] |= a; U32[ v + V_BEHIND + 1 ] |= b;
	U32[ v + V_HALF ] ^= 1;

	if ( due ) { U32[ v + V_DUE ] |= a; U32[ v + V_DUE + 1 ] |= b; }
	else copy( r, a, b, r.binding.buffer, null, true );

}

// the uniforms whose bits are in a and b, from what the block shows
function copy( r, a, b, to, too, ranges ) {

	const { layout } = r.row, { uniforms, kinds, size } = layout, v = r.mem.values, F64 = MEM_F64;

	for ( let n = 0, i = ( v + V_WORDS >>> 1 ) + MEM_U32[ v + V_HALF ] * size; n < kinds.length; i += kinds[ n ++ ] ) {

		if ( ( ( n < 32 ? a : b ) >>> ( n & 31 ) & 1 ) === 0 ) continue;
		const u = uniforms[ n ], { offset } = u, kind = kinds[ n ];

		for ( let k = 0; k < kind; k ++ ) {

			const o = offset + ( kind === MATRIX3 ? ( k / 3 | 0 ) * 4 + k % 3 : k );
			to[ o ] = F64[ i + k ];
			if ( too !== null ) too[ o ] = F64[ i + k ];

		}

		if ( ranges ) r.binding.addUniformUpdateRange( u );

	}

}

export function valuesBehind( r ) { const v = r.mem.values + V_BEHIND; return ( MEM_U32[ v ] | MEM_U32[ v + 1 ] ) !== 0; }

/** `a`, `b`: `binding.values` and `binding.buffer`, which are asked for. */
export function valuesCatchUp( r, a, b ) {

	const v = r.mem.values + V_BEHIND, x = MEM_U32[ v ], y = MEM_U32[ v + 1 ];
	if ( ( x | y ) === 0 ) return;
	MEM_U32[ v ] = MEM_U32[ v + 1 ] = 0;
	copy( r, x, y, a, b, false );

}
