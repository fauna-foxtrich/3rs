// 3rs: a material's programs, remembered with what they were worked out from (used by WebGLPrograms, WebGLRenderer.getProgram).
//
// three works a material's program out anew ( getParameters, 110 fields, and getProgramCacheKey, a string of 70 parts ) whenever
// material.version has moved. It moves it itself, twice for every draw of a transparent DoubleSide material ( renderObject draws the
// back, then the front, with needsUpdate = true before each ) and in the transmission pass: 4 to 5 us a draw to find the same two
// programs again. Here every input of that work is read and compared with what it was when a program of this material was found last;
// if all are the same, so is the key. The rest of getProgram runs as in three.
//
// find() is one list for both: it compares each input and, where it differs, writes it down; so there is no second list that could lack
// one. An input is what decides a part of the cache key or a field of updateCommonMaterialProperties ( what only the compiler reads is
// not one: with the key the same nothing is compiled ). Bits are packed. 3rs/test/render/programs checks it against getParameters: a field
// three adds to the key and find() does not know fails there.
//
// What depends on the object ( instancing, its geometry's attributes ... ), on the side and on whether there is a render target chooses
// the memo ( `kind` ), so objects that share a material do not push each other out.
//
// three collects the uv channels in use in a set of its own ( `channels` ), and a getParameters that user code interrupts, or that threw, leaves
// some to the next one, whatever its material: while there are any, three works every program out itself.
//
// Not remembered, three's own path each time: a customProgramCacheKey or an onBeforeCompile.toString that is the user's ( code to be called
// each time ), a material with a precision of its own ( three asks GL each time ), a define whose value is an object, node materials. Memos lie in the renderer's
// properties of the material and go with them ( dispose ). Off: __3RS.off = [ 'programs' ].

import { ObjectSpaceNormalMap, TangentSpaceNormalMap, NoToneMapping, NormalBlending, SRGBTransfer, BackSide, DoubleSide, RGFormat, RG11_EAC_Format, RED_GREEN_RGTC2_Format } from '../constants.js';
import { ColorManagement } from '../math/ColorManagement.js';
import { organOff } from './slab.js';
import { stockCompile, stockCacheKey } from './render.js';

/** For tests: programs found by memo, worked out by three and then remembered, left to three for good. */
export const programStats = { hits: 0, misses: 0, declined: 0 };

const toString = Function.prototype.toString;

// a function of the user's, by number: a memo keeps no object of theirs alive
const numbers = /*@__PURE__*/ new WeakMap(); let count = 0;
function numberOf( f ) { let n = numbers.get( f ); if ( n === undefined ) numbers.set( f, n = ++ count ); return n; }

class Memo {

	constructor() {

		this.key = null; // the cache key, while the inputs below are what it was made from
		this.maps = - 1; this.bits = - 1; // which textures there are; yes and no
		this.v = []; // the other inputs, one after the other: textures' channels, numbers, strings, defines
		this.common = null; // what updateCommonMaterialProperties takes

	}

}

// Reading an input may run user code ( a getter, a texture's onUpdate ) that renders, and so comes here again: the inner find() then moves these.
// The outer one sees that by `turns` and gives up; what it wrote into the inner one's list has voided that memo ( put ).
let v = null, at = 0, same = true, owner = null, turns = 0;

// an input
function put( x ) {

	if ( v[ at ] !== x ) { v[ at ] = x; same = false; owner.key = null; }
	at ++;

}

function transferSRGB( texture ) { return texture.isVideoTexture === true && ColorManagement.getTransfer( texture.colorSpace ) === SRGBTransfer; }

export function programMemo( renderer, environments, capabilities, clipping, shaderIDs, channels ) {

	/** The memo for this draw's inputs: its `key` is the program's cache key, or null if they changed ( they are written down now ). null: not to be remembered. */
	function find( memos, m, lights, shadows, scene, object, grids ) {

		const compile = m.onBeforeCompile;
		if ( m.customProgramCacheKey !== stockCacheKey() || compile.toString !== toString || m.precision !== null || m.isNodeMaterial === true || channels.size > 0 || organOff( 'programs' ) ) { programStats.declined ++; return null; }

		const fog = scene.fog, geometry = object.geometry, attributes = geometry.attributes, morph = geometry.morphAttributes;
		const environment = ( m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial ) ? scene.environment : null;
		const envMap = environments.get( m.envMap || environment, m.isMeshStandardMaterial || ( m.isMeshLambertMaterial && ! m.envMap ) || ( m.isMeshPhongMaterial && ! m.envMap ) );
		const target = renderer.getRenderTarget();

		// ---- the draw's kind

		const side = m.side, normal = attributes.normal, color = attributes.color;
		let kind = ( side === BackSide ? 1 : 0 ) | ( side === DoubleSide ? 2 : 0 ) | ( target === null ? 4 : 0 );
		if ( object.isInstancedMesh === true ) kind |= 8 | ( object.instanceColor !== null ? 16 : 0 ) | ( object.morphTexture !== null ? 32 : 0 );
		if ( object.isBatchedMesh === true ) kind |= 64 | ( object._colorsTexture !== null ? 128 : 0 );
		if ( object.isSkinnedMesh === true ) kind |= 256;
		if ( object.isPoints === true && attributes.uv ) kind |= 512;
		if ( attributes.tangent ) kind |= 1024;
		if ( normal ) kind |= 2048; // ( null: three throws before it comes here )
		if ( color && color.itemSize === 4 ) kind |= 8192;
		if ( attributes.position !== undefined ) kind |= 16384;
		if ( morph.position !== undefined ) kind |= 32768;
		if ( morph.normal !== undefined ) kind |= 65536;
		if ( morph.color !== undefined ) kind |= 131072;

		let memo = memos.get( kind );
		if ( memo === undefined ) memos.set( kind, memo = new Memo() );
		v = memo.v; at = 0; same = true; owner = memo;
		const turn = ++ turns;

		// ---- the textures there are, and their channels

		const map = m.map, normalMap = m.normalMap, emissiveMap = m.emissiveMap;
		const anisotropy = m.anisotropy > 0, clearcoat = m.clearcoat > 0, diffuseRoughness = m.diffuseRoughness > 0, iridescence = m.iridescence > 0, sheen = m.sheen > 0, transmission = m.transmission > 0;
		let maps = 0, t;
		if ( map ) { maps |= 1; put( map.channel ); }
		if ( m.matcap ) maps |= 2;
		if ( ( t = m.aoMap ) ) { maps |= 4; put( t.channel ); }
		if ( ( t = m.lightMap ) ) { maps |= 8; put( t.channel ); }
		if ( ( t = m.bumpMap ) && m.wireframe === false ) { maps |= 16; put( t.channel ); }
		if ( normalMap ) { maps |= 32; put( normalMap.channel ); }
		if ( ( t = m.displacementMap ) ) { maps |= 64; put( t.channel ); }
		if ( emissiveMap ) { maps |= 128; put( emissiveMap.channel ); }
		if ( ( t = m.metalnessMap ) ) { maps |= 256; put( t.channel ); }
		if ( ( t = m.roughnessMap ) ) { maps |= 512; put( t.channel ); }
		if ( anisotropy && ( t = m.anisotropyMap ) ) { maps |= 1024; put( t.channel ); }
		if ( clearcoat ) {

			if ( ( t = m.clearcoatMap ) ) { maps |= 2048; put( t.channel ); }
			if ( ( t = m.clearcoatNormalMap ) ) { maps |= 4096; put( t.channel ); }
			if ( ( t = m.clearcoatRoughnessMap ) ) { maps |= 8192; put( t.channel ); }

		}

		if ( diffuseRoughness && ( t = m.diffuseRoughnessMap ) ) { maps |= 16384; put( t.channel ); }
		if ( iridescence ) {

			if ( ( t = m.iridescenceMap ) ) { maps |= 32768; put( t.channel ); }
			if ( ( t = m.iridescenceThicknessMap ) ) { maps |= 65536; put( t.channel ); }

		}

		if ( sheen ) {

			if ( ( t = m.sheenColorMap ) ) { maps |= 131072; put( t.channel ); }
			if ( ( t = m.sheenRoughnessMap ) ) { maps |= 262144; put( t.channel ); }

		}

		if ( ( t = m.specularMap ) ) { maps |= 524288; put( t.channel ); }
		if ( ( t = m.specularColorMap ) ) { maps |= 1048576; put( t.channel ); }
		if ( ( t = m.specularIntensityMap ) ) { maps |= 2097152; put( t.channel ); }
		if ( transmission ) {

			if ( ( t = m.transmissionMap ) ) { maps |= 4194304; put( t.channel ); }
			if ( ( t = m.thicknessMap ) ) { maps |= 8388608; put( t.channel ); }

		}

		if ( ( t = m.alphaMap ) ) { maps |= 16777216; put( t.channel ); }
		if ( m.gradientMap ) maps |= 33554432;
		if ( envMap ) {

			maps |= 67108864; put( envMap.mapping );
			if ( envMap.isPMREMTexture === true ) {

				maps |= 134217728;
				const mipmaps = envMap.isCompressedCubeTexture ? envMap.image[ 0 ].mipmaps : envMap.mipmaps;
				put( mipmaps.length ); put( mipmaps[ 0 ].width );

			}

		}

		// ---- yes and no

		let bits = 0;
		if ( normalMap ) {

			const type = m.normalMapType, format = normalMap.format;
			if ( type === ObjectSpaceNormalMap ) bits |= 1;
			if ( type === TangentSpaceNormalMap ) bits |= 2 | ( format === RGFormat || format === RG11_EAC_Format || format === RED_GREEN_RGTC2_Format ? 4 : 0 );

		}

		if ( anisotropy ) bits |= 8;
		if ( clearcoat ) bits |= 16;
		if ( diffuseRoughness ) bits |= 32;
		if ( iridescence ) bits |= 64;
		if ( sheen ) bits |= 128;
		if ( transmission ) bits |= 256;
		if ( m.dispersion > 0 ) bits |= 512;
		if ( m.retroreflectivity > 0 ) bits |= 1024;
		if ( m.alphaTest > 0 ) bits |= 2048;
		if ( m.alphaHash ) bits |= 4096;
		if ( m.alphaToCoverage ) bits |= 8192;
		if ( m.transparent === false && m.blending === NormalBlending && m.alphaToCoverage === false ) bits |= 16384;
		if ( m.vertexColors ) bits |= 32768 | ( m.vertexColors === true ? 65536 : 0 );
		if ( fog ) bits |= 131072;
		if ( m.fog === true ) bits |= 262144;
		if ( m.wireframe === false ) bits |= 524288;
		if ( m.flatShading === true ) bits |= 1048576;
		if ( m.sizeAttenuation === true ) bits |= 2097152;
		if ( renderer.state.buffers.depth.getReversed() ) bits |= 4194304;
		if ( m.dithering ) bits |= 8388608;
		if ( m.premultipliedAlpha ) bits |= 16777216;
		if ( m.depthPacking >= 0 ) bits |= 33554432;
		if ( renderer.shadowMap.enabled && shadows.length > 0 ) bits |= 67108864;
		if ( map && transferSRGB( map ) ) bits |= 134217728;
		if ( emissiveMap && transferSRGB( emissiveMap ) ) bits |= 268435456;

		// ---- numbers and strings

		const type = m.type;
		put( type ); put( compile === stockCompile() ? 0 : numberOf( compile ) );
		if ( shaderIDs[ type ] === undefined ) { put( m.vertexShader ); put( m.fragmentShader ); put( m.isRawShaderMaterial === true ); }
		put( m.combine ); put( m.depthPacking );
		put( capabilities.precision );
		put( target === null ? renderer.outputColorSpace : ( target.isXRRenderTarget === true ? target.texture.colorSpace : ColorManagement.workingColorSpace ) );
		put( m.toneMapped && ( target === null || target.isXRRenderTarget === true ) ? renderer.toneMapping : NoToneMapping );
		put( !! fog && fog.isFogExp2 );
		put( renderer.shadowMap.type );
		put( clipping.numPlanes ); put( clipping.numIntersection );
		const morphs = morph.position || morph.normal || morph.color;
		put( morphs !== undefined ? morphs.length : 0 );
		put( lights.sun.length ); put( lights.directional.length ); put( lights.point.length ); put( lights.spot.length );
		put( lights.spotLightMap.length ); put( lights.rectArea.length ); put( lights.hemi.length );
		put( lights.sunShadowMap.length ); put( lights.directionalShadowMap.length ); put( lights.pointShadowMap.length ); put( lights.spotShadowMap.length );
		put( lights.numSpotLightShadowsWithMaps );
		let n = 0; for ( let i = 0; i < grids.length; i ++ ) if ( grids[ i ].texture !== null ) n ++;
		put( n );

		const defines = m.defines;
		let plain = true;
		if ( defines !== undefined ) for ( const name in defines ) {

			const d = defines[ name ];
			if ( ( typeof d === 'object' && d !== null ) || typeof d === 'function' ) plain = false; // made into text each time
			put( name ); put( d );

		}

		if ( turn !== turns ) { memo.key = null; programStats.declined ++; return null; }
		if ( memo.maps !== maps || memo.bits !== bits || v.length !== at ) { memo.maps = maps; memo.bits = bits; v.length = at; same = false; }

		if ( plain === false ) { memo.key = null; programStats.declined ++; return null; }
		if ( same === false ) memo.key = null;
		return memo;

	}

	/** Before three works a program out: for keep(). */
	function begin() { return ++ turns; }

	/** After a miss: three's key and parameters for the inputs find() wrote down ( before onBeforeCompile gets the parameters ). Not if another
	 * program was asked for meanwhile: that render has changed the list of inputs, or the channels three was collecting. */
	function keep( memo, turn, key, p ) {

		if ( turn !== turns ) { memo.key = null; return; }
		programStats.misses ++;
		memo.key = key;
		memo.common = {
			outputColorSpace: p.outputColorSpace, batching: p.batching, batchingColor: p.batchingColor,
			instancing: p.instancing, instancingColor: p.instancingColor, instancingMorph: p.instancingMorph, skinning: p.skinning,
			morphTargets: p.morphTargets, morphNormals: p.morphNormals, morphColors: p.morphColors, morphTargetsCount: p.morphTargetsCount,
			numClippingPlanes: p.numClippingPlanes, numClipIntersection: p.numClipIntersection,
			vertexAlphas: p.vertexAlphas, vertexTangents: p.vertexTangents, toneMapping: p.toneMapping
		};

	}

	return { find, begin, keep };

}
