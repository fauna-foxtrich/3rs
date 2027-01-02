import { DynamicDrawUsage } from '../../constants.js';

const MANY = 64; // ranges that one side may owe; past that, the whole buffer

/**
 * One attribute, two renderers, each with a buffer of its own. An app says once which part has changed
 * (`addUpdateRange()`), and the renderer that uploads first clears that: the other would send the whole buffer, or,
 * if the app has named another part since, that part only, and keep old values in the first for good.
 * Here each side has a list of what the other has uploaded and it has not. Sides: 0 is WebGL, 1 is WebGPU.
 */
class Owed {

	constructor() {

		this.ranges = [ [], [] ];
		this.whole = [ false, false ];
		this.version = [ - 1, - 1 ]; // as it was last uploaded by each

	}

	/** Before `side` uploads: puts into `updateRanges` all that it has to upload; none, as ever, is the whole buffer. */
	settle( attribute, side ) {

		const other = 1 - side, { updateRanges } = attribute, mine = this.ranges[ side ], theirs = this.ranges[ other ], news = this.version[ other ] !== attribute.version;
		const all = this.whole[ side ] || updateRanges.length === 0 && ( news || mine.length === 0 );

		if ( news ) { // the other side has not got this version yet

			if ( updateRanges.length === 0 || theirs.length + updateRanges.length > MANY ) this.whole[ other ] = true;
			if ( this.whole[ other ] ) theirs.length = 0; else for ( const { start, count } of updateRanges ) theirs.push( { start, count } );

		}

		if ( all ) updateRanges.length = 0; else for ( const r of mine ) updateRanges.push( r );
		mine.length = 0; this.whole[ side ] = false; this.version[ side ] = attribute.version;

	}

}

/**
 * For a WebGPURenderer that draws what an app has made for a WebGLRenderer. Besides the above: WebGPURenderer uploads what
 * is marked as dynamic at every render, changed or not. Such an app says `needsUpdate`, or WebGL would not see it either.
 * `globalThis.__3RS.off = [ 'uploads' ]`, read here, leaves everything as it is.
 */
export function shareUploads( gpu, R = null ) {

	const counts = { settled: 0, spared: 0 }, cfg = globalThis.__3RS, off = cfg === undefined ? undefined : cfg.off; // in this form: 3rs/build/release.mjs takes other reads of it out
	if ( off === true || Array.isArray( off ) && off.includes( 'uploads' ) ) return counts;

	const attributes = gpu._attributes, { update } = attributes;

	attributes.update = function ( attribute, type ) {

		const { version } = this.get( attribute );

		if ( attribute.updateRanges !== undefined && attribute.isStorageBufferAttribute !== true && attribute.isStorageInstancedBufferAttribute !== true && attribute.isRawArray !== true ) {

			if ( version === undefined ) {

				if ( attribute.owed === undefined ) attribute.owed = new Owed(); // WebGLAttributes.js asks it too, from now on

			} else if ( version < attribute.version ) {

				attribute.owed.settle( attribute, 1 ); counts.settled ++;

			} else {

				if ( attribute.usage === DynamicDrawUsage ) counts.spared ++;
				return;

			}

		}

		update.call( this, attribute, type );

	};

	// Textures: WebGPU always sends the whole picture, but clears the ranges of it too. WebGL has to know up to which version.

	const textures = gpu._textures, { updateTexture } = textures;

	textures.updateTexture = function ( texture, options ) {

		const { version } = texture, news = texture.updateRanges !== undefined && texture.updateRanges.length > 0 && texture.source.dataReady === true;

		updateTexture.call( this, texture, options );
		if ( news && texture.updateRanges.length === 0 ) texture.taken = version;

	};

	// A shader of the app's may read a target that WebGL has drawn: WebGPU sets such a texture up too, and says that it is new. WebGL would believe it, and clear its own.

	if ( R === null ) return counts; // no WebGL beside it
	const { updateRenderTarget } = textures, versions = [];

	textures.updateRenderTarget = function ( target, level ) {

		for ( const t of [ ...target.textures, target.depthTexture ] ) if ( t && R.properties.has( t ) ) versions.push( t, t.version, t.source.version );
		updateRenderTarget.call( this, target, level );
		for ( let i = 0; i < versions.length; i += 3 ) { const t = versions[ i ]; t.version = versions[ i + 1 ]; t.source.version = versions[ i + 2 ]; }
		versions.length = 0;

	};

	return counts;

}
