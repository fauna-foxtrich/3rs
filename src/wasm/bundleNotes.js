// 3rs organ "bundles", second part: has anything of a material, a texture or a geometry changed since it was last looked at? Contract: 3rs/WEBGPU-SEAM.md, "Bundles".
//
// User code writes materials as plain fields and tells nobody, so each is read once per material and user epoch ( record.js ). The fields are those that three's own
// notes ( NodeMaterialObserver, refreshUniforms ) and its pipelines look at, by name: with a material for each object this is the dearest part of a still frame, and reading
// by a computed name takes several times as long. The answer is only "the same as last time" or "look again", which is what a wrong yes would cost.
// The blend factors and the stencil's fields are not here: a material that uses them is never drawn from a bundle, and switching them on is seen.
//
//   materialNote( material )   its note; note.version moves whenever something of it is another. note.look() first, if note.epoch is not the epoch
//   geometryNote( notes, attributes, observer, geometry )   likewise
//
// Nothing runs on import.

import { epoch } from './record.js';
import { DynamicDrawUsage } from '../constants.js';

const textures = new WeakMap(), materials = new WeakMap();

class TextureNote {

	constructor( t ) { this.texture = t; this.epoch = NaN; this.version = 0; this.was = new Array( 18 ).fill( NaN ); this.look(); }

	look() {

		const { texture: t, was: w } = this, { offset: o, repeat: r, center: c } = t, e = t.matrix.elements;
		this.epoch = epoch;
		let same = w[ 0 ] === t.version && w[ 1 ] === t.matrixAutoUpdate && w[ 2 ] === t.rotation && w[ 3 ] === o.x && w[ 4 ] === o.y && w[ 5 ] === r.x && w[ 6 ] === r.y && w[ 7 ] === c.x && w[ 8 ] === c.y;
		for ( let i = 0; i < 9; i ++ ) if ( w[ 9 + i ] !== e[ i ] ) { w[ 9 + i ] = e[ i ]; same = false; }
		if ( same ) return;
		w[ 0 ] = t.version; w[ 1 ] = t.matrixAutoUpdate; w[ 2 ] = t.rotation; w[ 3 ] = o.x; w[ 4 ] = o.y; w[ 5 ] = r.x; w[ 6 ] = r.y; w[ 7 ] = c.x; w[ 8 ] = c.y;
		this.version ++;

	}

}

function textureNote( t ) {

	let note = textures.get( t );
	if ( note === undefined ) textures.set( t, note = new TextureNote( t ) );
	if ( note.epoch !== epoch ) note.look();
	return note;

}

class Pipe {

	constructor() { this.version = undefined; this.transparent = undefined; this.blending = undefined; this.premultipliedAlpha = undefined; this.colorWrite = undefined; this.depthWrite = undefined; this.depthTest = undefined; this.depthFunc = undefined; this.stencilWrite = undefined; this.polygonOffset = undefined; this.polygonOffsetFactor = undefined; this.polygonOffsetUnits = undefined; this.side = undefined; this.alphaToCoverage = undefined; this.wireframe = undefined; this.forceSinglePass = undefined; }

}

const samePipe = ( n, m ) => n.version === m.version && n.transparent === m.transparent && n.blending === m.blending && n.premultipliedAlpha === m.premultipliedAlpha &&
	n.colorWrite === m.colorWrite && n.depthWrite === m.depthWrite && n.depthTest === m.depthTest && n.depthFunc === m.depthFunc &&
	n.stencilWrite === m.stencilWrite && n.polygonOffset === m.polygonOffset && n.polygonOffsetFactor === m.polygonOffsetFactor &&
	n.polygonOffsetUnits === m.polygonOffsetUnits && n.side === m.side && n.alphaToCoverage === m.alphaToCoverage && n.wireframe === m.wireframe &&
	n.forceSinglePass === m.forceSinglePass;

function notePipe( n, m ) {

	n.version = m.version; n.transparent = m.transparent; n.blending = m.blending; n.premultipliedAlpha = m.premultipliedAlpha;
	n.colorWrite = m.colorWrite; n.depthWrite = m.depthWrite; n.depthTest = m.depthTest; n.depthFunc = m.depthFunc; n.stencilWrite = m.stencilWrite;
	n.polygonOffset = m.polygonOffset; n.polygonOffsetFactor = m.polygonOffsetFactor; n.polygonOffsetUnits = m.polygonOffsetUnits; n.side = m.side;
	n.alphaToCoverage = m.alphaToCoverage; n.wireframe = m.wireframe; n.forceSinglePass = m.forceSinglePass;

}

// a color, vector or rotation: what it holds, or null where there is none. Any other thing in its place is never the same
class Three { constructor( a, b, c, d ) { this.a = a; this.b = b; this.c = c; this.d = d; } }
const sameC = ( n, c ) => n === null ? c === null || c === undefined : c !== null && c !== undefined && n.a === c.r && n.b === c.g && n.c === c.b;
const sameV = ( n, v ) => n === null ? v === null || v === undefined : v !== null && v !== undefined && n.a === v.x && n.b === v.y;
const sameE = ( n, e ) => n === null ? e === null || e === undefined : e !== null && e !== undefined && n.a === e._x && n.b === e._y && n.c === e._z && n.d === e._order;
const copyC = c => c === null || c === undefined ? null : c.isColor === true ? new Three( c.r, c.g, c.b, 0 ) : new Three( NaN, 0, 0, 0 );
const copyV = v => v === null || v === undefined ? null : v.isVector2 === true ? new Three( v.x, v.y, 0, 0 ) : new Three( NaN, 0, 0, 0 );
const copyE = e => e === null || e === undefined ? null : e.isEuler === true ? new Three( e._x, e._y, e._z, e._order ) : new Three( NaN, 0, 0, 0 );

class Base {

	constructor() { this.alphaTest = undefined; this.opacity = undefined; this.aoMapIntensity = undefined; this.bumpScale = undefined; this.displacementScale = undefined; this.displacementBias = undefined; this.emissiveIntensity = undefined; this.envMapIntensity = undefined; this.lightMapIntensity = undefined; this.metalness = undefined; this.roughness = undefined; this.alphaMap = undefined; this.aoMap = undefined; this.bumpMap = undefined; this.displacementMap = undefined; this.emissiveMap = undefined; this.envMap = undefined; this.lightMap = undefined; this.map = undefined; this.metalnessMap = undefined; this.normalMap = undefined; this.roughnessMap = undefined; this.color = null; this.emissive = null; this.normalScale = null; this.envMapRotation = null; }

}

const sameBase = ( n, m ) => n.alphaTest === m.alphaTest && n.opacity === m.opacity && n.aoMapIntensity === m.aoMapIntensity && n.bumpScale === m.bumpScale &&
	n.displacementScale === m.displacementScale && n.displacementBias === m.displacementBias && n.emissiveIntensity === m.emissiveIntensity &&
	n.envMapIntensity === m.envMapIntensity && n.lightMapIntensity === m.lightMapIntensity && n.metalness === m.metalness && n.roughness === m.roughness &&
	n.alphaMap === m.alphaMap && n.aoMap === m.aoMap && n.bumpMap === m.bumpMap && n.displacementMap === m.displacementMap &&
	n.emissiveMap === m.emissiveMap && n.envMap === m.envMap && n.lightMap === m.lightMap && n.map === m.map && n.metalnessMap === m.metalnessMap &&
	n.normalMap === m.normalMap && n.roughnessMap === m.roughnessMap && sameC( n.color, m.color ) && sameC( n.emissive, m.emissive ) &&
	sameV( n.normalScale, m.normalScale ) && sameE( n.envMapRotation, m.envMapRotation );

function noteBase( n, m ) {

	n.alphaTest = m.alphaTest; n.opacity = m.opacity; n.aoMapIntensity = m.aoMapIntensity; n.bumpScale = m.bumpScale;
	n.displacementScale = m.displacementScale; n.displacementBias = m.displacementBias; n.emissiveIntensity = m.emissiveIntensity;
	n.envMapIntensity = m.envMapIntensity; n.lightMapIntensity = m.lightMapIntensity; n.metalness = m.metalness; n.roughness = m.roughness;
	n.alphaMap = m.alphaMap; n.aoMap = m.aoMap; n.bumpMap = m.bumpMap; n.displacementMap = m.displacementMap; n.emissiveMap = m.emissiveMap;
	n.envMap = m.envMap; n.lightMap = m.lightMap; n.map = m.map; n.metalnessMap = m.metalnessMap; n.normalMap = m.normalMap;
	n.roughnessMap = m.roughnessMap; n.color = copyC( m.color ); n.emissive = copyC( m.emissive ); n.normalScale = copyV( m.normalScale );
	n.envMapRotation = copyE( m.envMapRotation );

}

class Physical {

	constructor() { this.anisotropy = undefined; this.anisotropyRotation = undefined; this.attenuationDistance = undefined; this.clearcoat = undefined; this.clearcoatRoughness = undefined; this.diffuseRoughness = undefined; this.dispersion = undefined; this.ior = undefined; this.iridescence = undefined; this.iridescenceIOR = undefined; this.iridescenceThicknessMaximum = undefined; this.iridescenceThicknessMinimum = undefined; this.reflectivity = undefined; this.retroreflectivity = undefined; this.sheen = undefined; this.sheenRoughness = undefined; this.specularIntensity = undefined; this.thickness = undefined; this.transmission = undefined; this.anisotropyMap = undefined; this.clearcoatMap = undefined; this.clearcoatNormalMap = undefined; this.clearcoatRoughnessMap = undefined; this.diffuseRoughnessMap = undefined; this.iridescenceMap = undefined; this.iridescenceThicknessMap = undefined; this.sheenColorMap = undefined; this.sheenRoughnessMap = undefined; this.specularColorMap = undefined; this.specularIntensityMap = undefined; this.thicknessMap = undefined; this.transmissionMap = undefined; this.attenuationColor = null; this.clearcoatNormalScale = null; this.sheenColor = null; this.specularColor = null; }

}

const samePhysical = ( n, m ) => n.anisotropy === m.anisotropy && n.anisotropyRotation === m.anisotropyRotation && n.attenuationDistance === m.attenuationDistance &&
	n.clearcoat === m.clearcoat && n.clearcoatRoughness === m.clearcoatRoughness && n.diffuseRoughness === m.diffuseRoughness &&
	n.dispersion === m.dispersion && n.ior === m.ior && n.iridescence === m.iridescence && n.iridescenceIOR === m.iridescenceIOR &&
	n.iridescenceThicknessMaximum === m.iridescenceThicknessMaximum && n.iridescenceThicknessMinimum === m.iridescenceThicknessMinimum &&
	n.reflectivity === m.reflectivity && n.retroreflectivity === m.retroreflectivity && n.sheen === m.sheen && n.sheenRoughness === m.sheenRoughness &&
	n.specularIntensity === m.specularIntensity && n.thickness === m.thickness && n.transmission === m.transmission && n.anisotropyMap === m.anisotropyMap &&
	n.clearcoatMap === m.clearcoatMap && n.clearcoatNormalMap === m.clearcoatNormalMap && n.clearcoatRoughnessMap === m.clearcoatRoughnessMap &&
	n.diffuseRoughnessMap === m.diffuseRoughnessMap && n.iridescenceMap === m.iridescenceMap && n.iridescenceThicknessMap === m.iridescenceThicknessMap &&
	n.sheenColorMap === m.sheenColorMap && n.sheenRoughnessMap === m.sheenRoughnessMap && n.specularColorMap === m.specularColorMap &&
	n.specularIntensityMap === m.specularIntensityMap && n.thicknessMap === m.thicknessMap && n.transmissionMap === m.transmissionMap &&
	sameC( n.attenuationColor, m.attenuationColor ) && sameV( n.clearcoatNormalScale, m.clearcoatNormalScale ) && sameC( n.sheenColor, m.sheenColor ) &&
	sameC( n.specularColor, m.specularColor );

function notePhysical( n, m ) {

	n.anisotropy = m.anisotropy; n.anisotropyRotation = m.anisotropyRotation; n.attenuationDistance = m.attenuationDistance; n.clearcoat = m.clearcoat;
	n.clearcoatRoughness = m.clearcoatRoughness; n.diffuseRoughness = m.diffuseRoughness; n.dispersion = m.dispersion; n.ior = m.ior;
	n.iridescence = m.iridescence; n.iridescenceIOR = m.iridescenceIOR; n.iridescenceThicknessMaximum = m.iridescenceThicknessMaximum;
	n.iridescenceThicknessMinimum = m.iridescenceThicknessMinimum; n.reflectivity = m.reflectivity; n.retroreflectivity = m.retroreflectivity;
	n.sheen = m.sheen; n.sheenRoughness = m.sheenRoughness; n.specularIntensity = m.specularIntensity; n.thickness = m.thickness;
	n.transmission = m.transmission; n.anisotropyMap = m.anisotropyMap; n.clearcoatMap = m.clearcoatMap; n.clearcoatNormalMap = m.clearcoatNormalMap;
	n.clearcoatRoughnessMap = m.clearcoatRoughnessMap; n.diffuseRoughnessMap = m.diffuseRoughnessMap; n.iridescenceMap = m.iridescenceMap;
	n.iridescenceThicknessMap = m.iridescenceThicknessMap; n.sheenColorMap = m.sheenColorMap; n.sheenRoughnessMap = m.sheenRoughnessMap;
	n.specularColorMap = m.specularColorMap; n.specularIntensityMap = m.specularIntensityMap; n.thicknessMap = m.thicknessMap;
	n.transmissionMap = m.transmissionMap; n.attenuationColor = copyC( m.attenuationColor ); n.clearcoatNormalScale = copyV( m.clearcoatNormalScale );
	n.sheenColor = copyC( m.sheenColor ); n.specularColor = copyC( m.specularColor );

}

class Rest {

	constructor() { this.dashOffset = undefined; this.dashSize = undefined; this.gapSize = undefined; this.linewidth = undefined; this.reflectivity = undefined; this.refractionRatio = undefined; this.rotation = undefined; this.scale = undefined; this.shininess = undefined; this.size = undefined; this.steps = undefined; this.gradientMap = undefined; this.matcap = undefined; this.specularMap = undefined; this.specular = null; }

}

const sameRest = ( n, m ) => n.dashOffset === m.dashOffset && n.dashSize === m.dashSize && n.gapSize === m.gapSize && n.linewidth === m.linewidth &&
	n.reflectivity === m.reflectivity && n.refractionRatio === m.refractionRatio && n.rotation === m.rotation && n.scale === m.scale &&
	n.shininess === m.shininess && n.size === m.size && n.steps === m.steps && n.gradientMap === m.gradientMap && n.matcap === m.matcap &&
	n.specularMap === m.specularMap && sameC( n.specular, m.specular );

function noteRest( n, m ) {

	n.dashOffset = m.dashOffset; n.dashSize = m.dashSize; n.gapSize = m.gapSize; n.linewidth = m.linewidth; n.reflectivity = m.reflectivity;
	n.refractionRatio = m.refractionRatio; n.rotation = m.rotation; n.scale = m.scale; n.shininess = m.shininess; n.size = m.size; n.steps = m.steps;
	n.gradientMap = m.gradientMap; n.matcap = m.matcap; n.specularMap = m.specularMap; n.specular = copyC( m.specular );

}

const TEXTURES = [ 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'emissiveMap', 'envMap', 'lightMap', 'map', 'metalnessMap', 'normalMap', 'roughnessMap', 'anisotropyMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'diffuseRoughnessMap', 'iridescenceMap', 'iridescenceThicknessMap', 'sheenColorMap', 'sheenRoughnessMap', 'specularColorMap', 'specularIntensityMap', 'thicknessMap', 'transmissionMap', 'gradientMap', 'matcap', 'specularMap' ];
const PHYSICAL = [ 'anisotropy', 'anisotropyRotation', 'attenuationDistance', 'clearcoat', 'clearcoatRoughness', 'diffuseRoughness', 'dispersion', 'ior', 'iridescence', 'iridescenceIOR', 'iridescenceThicknessMaximum', 'iridescenceThicknessMinimum', 'reflectivity', 'retroreflectivity', 'sheen', 'sheenRoughness', 'specularIntensity', 'thickness', 'transmission', 'anisotropyMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'diffuseRoughnessMap', 'iridescenceMap', 'iridescenceThicknessMap', 'sheenColorMap', 'sheenRoughnessMap', 'specularColorMap', 'specularIntensityMap', 'thicknessMap', 'transmissionMap', 'attenuationColor', 'clearcoatNormalScale', 'sheenColor', 'specularColor' ];
const REST = [ 'dashOffset', 'dashSize', 'gapSize', 'linewidth', 'reflectivity', 'refractionRatio', 'rotation', 'scale', 'shininess', 'size', 'steps', 'gradientMap', 'matcap', 'specularMap', 'specular' ];

class MaterialNote {

	constructor( m, observer ) {

		this.observer = observer; this.material = m; this.epoch = NaN; this.version = 0; this.judged = - 1; this.judgedAs = - 1; this.threes = 0;
		this.pipe = new Pipe(); this.base = new Base();
		this.physical = PHYSICAL.some( p => p !== 'reflectivity' && m[ p ] !== undefined ) ? new Physical() : null; // ( three's notes too are of the properties that are there when it first looks )
		this.rest = REST.some( p => m[ p ] !== undefined ) ? new Rest() : null;
		this.textures = null; this.versions = null;
		this.odd = false; // cannot be told
		this.look();

	}

	/** This render has come to it: three's own look, and the version it then has for this one. */
	known( renderId ) { this.threes = this.observer.materialOnce( this.material, renderId ); this.judgedAs = this.version; }

	look() {

		const { material: m, pipe, base, physical, rest, textures } = this;
		this.epoch = epoch;

		if ( samePipe( pipe, m ) && sameBase( base, m ) && ( physical === null || samePhysical( physical, m ) ) && ( rest === null || sameRest( rest, m ) ) ) {

			if ( textures === null ) return;
			let same = true;
			for ( let i = 0; i < textures.length; i ++ ) { const t = textures[ i ]; if ( t.epoch !== epoch ) t.look(); if ( t.version !== this.versions[ i ] ) { this.versions[ i ] = t.version; same = false; } }
			if ( same ) return;

		}

		this.version ++;
		notePipe( pipe, m ); noteBase( base, m );
		if ( physical !== null ) notePhysical( physical, m );
		if ( rest !== null ) noteRest( rest, m );

		const now = TEXTURES.map( p => m[ p ] ).filter( t => t !== null && t !== undefined );
		this.odd = now.some( t => t.isTexture !== true || t.isVideoTexture === true || t.isExternalTexture === true || t.isStorageTexture === true );
		this.textures = now.length === 0 || this.odd ? null : now.map( textureNote );
		this.versions = this.textures === null ? null : this.textures.map( t => t.version );

	}

}

export function materialNote( m, observer ) {

	let note = materials.get( m );
	if ( note === undefined ) materials.set( m, note = new MaterialNote( m, observer ) ); else if ( note.epoch !== epoch ) note.look();
	return note;

}

// One for each scene and context: whether its attributes are still on the GPU is the renderer's.
class GeometryNote {

	constructor( attributes, observer, geometry ) { this.attributes = attributes; this.observer = observer; this.geometry = geometry; this.judged = - 1; this.judgedAs = - 1; this.threes = 0; this.epoch = NaN; this.version = 0; this.noted = - 1; this.disposals = - 1; this.odd = false; this.look(); }

	known( renderId ) { this.threes = this.observer.geometryOnce( this.geometry, renderId ); this.judgedAs = this.version; }

	look() {

		const { geometry: g, attributes } = this, { version } = this.observer.geometryNote( g );
		this.epoch = epoch;
		if ( this.noted !== version ) { this.noted = version; this.version ++; }

		const { index } = g, check = this.disposals !== attributes.disposeVersion;
		let odd = g.isInstancedBufferGeometry === true || ( g.indirect !== null && g.indirect !== undefined ) || ( index !== null && index.usage === DynamicDrawUsage ); // three uploads dynamic ones at every draw call
		let gone = check && index !== null && attributes.has( index ) === false;

		for ( const name in g.attributes ) {

			const a = g.attributes[ name ], b = a.isInterleavedBufferAttribute === true ? a.data : a;
			if ( b.usage === DynamicDrawUsage ) odd = true;
			if ( check && attributes.has( b ) === false ) gone = true; // ( also one that no shader reads: then it is asked at every disposal )

		}

		this.disposals = attributes.disposeVersion;
		if ( gone ) this.version ++;
		this.odd = odd;

	}

}

export function geometryNote( notes, attributes, observer, geometry ) {

	let note = notes.get( geometry );
	if ( note === undefined ) notes.set( geometry, note = new GeometryNote( attributes, observer, geometry ) ); else if ( note.epoch !== epoch ) note.look();
	return note;

}
