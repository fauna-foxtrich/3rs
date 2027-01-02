// 3rs: what WebGPU may take beside WebGL, whose geometry and textures stay where they are: nothing is shared. An app sets it with
// `globalThis.__3RS.auto = { memory: bytes }`. Asked before a scene's first upload, by what it will need, and at every render after, by what is there.

// Both numbers are judgement. What apps were seen to take at 1920x1080: most under 0.3 GB, the largest that gains 0.8 GB. `deviceMemory` ( GB, rounded, at most 8; not in every browser ) is the
// machine's memory, and the nearest a page can come to that of its GPU.
export const MEMORY = /*@__PURE__*/ ( () => globalThis.navigator !== undefined && globalThis.navigator.deviceMemory <= 4 ? 2 ** 29 : 1.5 * 2 ** 30 )();

/** Counts what a device has made and not destroyed: `device.held.bytes`. ( three's own count leaves out the samples of targets, and the pages that the blocks of uniforms share. ) */
export function countHeld( device ) {

	const held = device.held = { bytes: 0, twins: 0 }, { createBuffer, createTexture } = device;
	const keep = ( x, bytes ) => {

		const { destroy } = x; let there = true; held.bytes += bytes;
		x.destroy = function () { if ( there ) { there = false; held.bytes -= bytes; } destroy.call( x ); };
		return x;

	};
	device.createBuffer = function ( d ) { return keep( createBuffer.call( this, d ), d.size ); };
	device.createTexture = function ( d ) {

		const t = createTexture.call( this, d ); let texels = 0;
		for ( let i = 0, w = t.width, h = t.height; i < t.mipLevelCount; i ++, w = Math.max( 1, w >> 1 ), h = Math.max( 1, h >> 1 ) ) texels += w * h;
		return keep( t, texels * t.depthOrArrayLayers * t.sampleCount * texel( t.format ) );

	};

}

function texel( format ) { // bytes; of a block format, its share

	if ( /^(bc[14]|etc2-rgb8|eac-r11)/.test( format ) ) return 0.5;
	if ( /^astc-(\d+)x(\d+)/.test( format ) ) return 16 / ( RegExp.$1 * RegExp.$2 );
	if ( /^(bc|etc2|eac)/.test( format ) ) return 1;
	const parts = /^(rgba|bgra|rg|r)(8|16|32)/.exec( format );
	return parts === null ? format === 'depth16unorm' ? 2 : format === 'stencil8' ? 1 : /^depth32float-/.test( format ) ? 8 : 4 : ( { rgba: 4, bgra: 4, rg: 2, r: 1 } )[ parts[ 1 ] ] * parts[ 2 ] / 8;

}

function picture( t ) {

	const { mipmaps, type } = t, one = i => i === null || i === undefined ? 0 : i.data && i.data.byteLength !== undefined ? i.data.byteLength : ( i.width || i.videoWidth || 0 ) * ( i.height || i.videoHeight || 0 ) * ( i.depth || 1 ) * ( type === 1016 ? 8 : type === 1015 ? 16 : 4 ), image = t.image;
	if ( mipmaps && mipmaps.length > 0 ) return mipmaps.reduce( ( s, m ) => s + one( m ), 0 );
	return ( Array.isArray( image ) ? image.reduce( ( s, i ) => s + one( i.image || i ), 0 ) : one( image ) ) * ( t.generateMipmaps === true ? 4 / 3 : 1 );

}

/** About what this scene will take in bytes, on a canvas of so many pixels. Without `gpu` all of it, else what is not there yet. */
export function need( scene, pixels, gpu = null ) {

	const seen = new Set(); let bytes = pixels * 44; // the canvas: four samples of colour and depth, and what they become
	const attribute = a => { const b = a && ( a.isInterleavedBufferAttribute === true ? a.data : a ); if ( ! b || b.array === undefined || seen.has( b ) ) return; seen.add( b ); if ( gpu === null || gpu._attributes.has( b ) === false ) bytes += b.array.byteLength; };
	const texture = t => { if ( ! t || t.isTexture !== true || seen.has( t ) ) return; seen.add( t ); if ( gpu === null || gpu.backend.has( t ) === false || gpu.backend.get( t ).texture === undefined ) bytes += picture( t ); };
	texture( scene.background ); texture( scene.environment );
	scene.traverseVisible( o => {

		const { geometry: g, material } = o;
		if ( o.isLight === true ) { if ( o.castShadow === true && seen.has( o ) === false ) { seen.add( o ); if ( gpu === null || o.shadow.map === null ) bytes += o.shadow.mapSize.x * o.shadow.mapSize.y * ( o.isPointLight === true ? 24 : 8 ); } return; }
		if ( g !== undefined && g.attributes !== undefined && seen.has( g ) === false ) { seen.add( g ); attribute( g.index ); for ( const k in g.attributes ) attribute( g.attributes[ k ] ); for ( const k in g.morphAttributes ) g.morphAttributes[ k ].forEach( attribute ); }
		if ( o.isInstancedMesh === true ) { attribute( o.instanceMatrix ); attribute( o.instanceColor ); texture( o.morphTexture ); }
		if ( o.isBatchedMesh === true ) { texture( o._matricesTexture ); texture( o._indirectTexture ); texture( o._colorsTexture ); }
		if ( o.isSkinnedMesh === true && o.skeleton ) texture( o.skeleton.boneTexture );
		if ( material === undefined ) return;
		for ( const m of [ material ].flat() ) if ( m && seen.has( m ) === false ) { seen.add( m ); for ( const k in m ) { const v = m[ k ]; if ( v !== null && typeof v === 'object' ) texture( v ); } if ( m.uniforms ) for ( const k in m.uniforms ) { const { value } = m.uniforms[ k ]; if ( Array.isArray( value ) ) value.forEach( texture ); else texture( value ); } }

	} );
	return bytes;

}
