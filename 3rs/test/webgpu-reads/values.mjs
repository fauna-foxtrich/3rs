// The plain values of materials ( src/wasm/recordValues.js ): numbers, colors, vectors and texture matrices changed before a frame, in the middle of a list, back
// again, by nested renders and by three itself ( override materials ); moved and still objects. For run.mjs.
// `valueFloor`: how many refreshes the kernel must have answered with the values in wasm memory, and in how many of them some had changed.
import { base } from './cases.mjs';

const tex = ( T, c = 9 ) => { const t = new T.DataTexture( new Uint8Array( 16 ).fill( c ), 2, 2 ); t.needsUpdate = true; return t; };
const std = T => i => new T.MeshStandardMaterial( { color: 0x112233 * ( i + 1 ), roughness: i / 10 } );
const spin = m => { for ( const o of m ) { o.rotation.x += 0.1; o.position.y += 0.05; } };
const blocks = renderer => { const seen = new Map(), { backend } = renderer, draw = backend.draw; backend.draw = function ( r, i ) { for ( const g of r.getBindings() ) for ( const b of g.bindings ) if ( b.isNodeUniformsGroup && ! b.groupNode.shared ) seen.set( r.object, b ); return draw.call( this, r, i ); }; return seen; };
const round = a => Array.from( a, x => Math.fround( x ) + 0 );

// materials that show as many of their values as they can, and every one of these values that is a number, a color or a vector
const rich = T => {

	const t = [ 1, 50, 200 ].map( c => tex( T, c ) );
	return [
		new T.MeshPhysicalMaterial( { map: t[ 0 ], normalMap: t[ 1 ], roughnessMap: t[ 2 ], clearcoat: 1, clearcoatNormalMap: t[ 1 ], sheen: 1, iridescence: 1, iridescenceThicknessMap: t[ 2 ], anisotropy: 0.5, dispersion: 0.1, alphaTest: 0.1, emissiveMap: t[ 0 ] } ),
		new T.MeshStandardMaterial( { aoMap: t[ 0 ], lightMap: t[ 1 ], bumpMap: t[ 2 ], displacementMap: t[ 0 ], metalnessMap: t[ 1 ] } ),
		new T.MeshPhongMaterial( { specularMap: t[ 0 ], alphaMap: t[ 1 ], normalMap: t[ 2 ] } ), new T.MeshLambertMaterial( { emissiveMap: t[ 1 ] } ), new T.MeshToonMaterial( { bumpMap: t[ 0 ] } ), new T.MeshMatcapMaterial( { normalMap: t[ 1 ] } ), new T.MeshBasicMaterial( { map: t[ 2 ], alphaTest: 0.2 } )
	];

};
const NAMES = [ 'alphaTest', 'anisotropy', 'anisotropyRotation', 'aoMapIntensity', 'attenuationColor', 'attenuationDistance', 'bumpScale', 'clearcoat', 'clearcoatNormalScale', 'clearcoatRoughness', 'color', 'dashOffset', 'dashSize', 'diffuseRoughness', 'dispersion', 'displacementBias', 'displacementScale', 'emissive', 'emissiveIntensity', 'envMapIntensity', 'gapSize', 'ior', 'iridescence', 'iridescenceIOR', 'lightMapIntensity', 'linewidth', 'metalness', 'normalScale', 'opacity', 'reflectivity', 'refractionRatio', 'rotation', 'roughness', 'scale', 'sheen', 'sheenColor', 'sheenRoughness', 'shininess', 'size', 'specular', 'specularColor', 'specularIntensity', 'steps', 'thickness' ];
const change = ( m, p, v ) => { const x = m[ p ]; if ( typeof x === 'number' ) m[ p ] = v; else if ( x?.isColor ) x.g = v; else if ( x?.isVector2 ) x.y = v; else return false; return true; };
const fields = ( T, from ) => {

	const mats = rich( T ), b = base( T, mats.length * 4, { mat: i => mats[ i >> 2 ] } ); b.camera.position.z = 50;
	return { ...b, frame( f ) { if ( f > 0 ) for ( const m of mats ) { const has = NAMES.filter( p => m[ p ] !== undefined && ( typeof m[ p ] === 'number' || m[ p ]?.isColor || m[ p ]?.isVector2 ) ); for ( let k = 0; k < 2; k ++ ) change( m, has[ ( from + f * 2 + k ) % has.length ], 0.3 + f / 16 ); } for ( let i = 0; i < b.m.length; i ++ ) if ( i % 4 < 3 ) b.m[ i ].position.y += 0.1; } }; // ( of four with one material the first two are three's in every render, one moves, one is still )

};

export const valueCases = {

	valOwn( T ) { const b = base( T, 6, { mat: std( T ) } ); return { ...b, frame( f ) { if ( f % 3 ) spin( b.m.slice( 0, 4 ) ); b.m.forEach( ( o, i ) => { if ( ( i + f ) % 2 ) o.material.color.r = f / 8; if ( i === f ) o.material.roughness = 0.9; } ); } }; },
	valShared( T ) { const m = new T.MeshPhongMaterial(), b = base( T, 7, { mat: () => m } ); return { ...b, frame( f ) { spin( b.m.slice( f ) ); m.color.setRGB( f / 8, 0, 1 ); m.shininess = 20 + f; if ( f === 4 ) m.emissive.set( 0x102030 ); } }; },
	valStill( T ) { const b = base( T, 6, { mat: std( T ) } ); return { ...b, frame( f ) { for ( const o of b.m ) o.material.opacity = 1 - f / 10; } }; }, // three's notes say so, and nothing has moved
	valNothingShown( T ) { const b = base( T, 5, { mat: std( T ) } ); return { ...b, frame( f ) { for ( const o of b.m ) { o.material.bumpScale = f; o.material.aoMapIntensity = f; } if ( f === 4 ) b.m[ 1 ].material.color.r = 1; } }; }, // three refreshes, and writes nothing
	valBack( T ) { const b = base( T, 5, { mat: std( T ) } ); return { ...b, frame( f ) { spin( b.m.slice( 0, 2 ) ); for ( const o of b.m ) o.material.metalness = f % 2; } }; },

	valMatrices( T, { say } ) { const t = [ 0, 1, 2 ].map( i => tex( T, i * 40 ) ), b = base( T, 7, { mat: i => new T.MeshStandardMaterial( { map: t[ i % 3 ], normalMap: t[ ( i + 1 ) % 3 ] } ) } ); b.m[ 3 ].onBeforeRender = () => { for ( const x of t ) say( round( x.matrix.elements ) ); }; return { ...b, frame( f ) { spin( b.m.slice( f % 3, 5 ) ); if ( f === 1 ) t[ 0 ].offset.x = 0.5; if ( f === 2 ) t[ 1 ].rotation = 1; if ( f === 3 ) { t[ 0 ].matrixAutoUpdate = false; t[ 0 ].matrix.elements[ 6 ] = 0.7; t[ 2 ].center.set( 0.5, 0.5 ); t[ 2 ].repeat.y = - 2; } if ( f === 4 ) { t[ 0 ].matrix.elements[ 1 ] = 0.2; t[ 0 ].offset.y = 3; } if ( f === 5 ) t[ 0 ].matrixAutoUpdate = true; }, after() { for ( const x of t ) say( round( x.matrix.elements ) ); } }; }, // and what user code sees of them
	valMatrixWritten( T, { say } ) { const t = [ 0, 1, 2, 3, 4 ].map( i => tex( T, i ) ), b = base( T, 5, { mat: i => new T.MeshBasicMaterial( { map: t[ i ] } ) } ); return { ...b, frame( f ) { spin( b.m ); for ( const x of t ) x.matrix.elements[ 6 ] = f; }, after() { for ( const x of t ) say( round( x.matrix.elements ) ); } }; }, // in vain: three's refresh computes it again
	valMatrixOwn( T ) { const t = tex( T ), b = base( T, 4, { mat: () => new T.MeshBasicMaterial( { map: t } ) } ); return { ...b, frame( f ) { spin( b.m ); if ( f === 2 ) t.updateMatrix = function () { this.matrix.setUvTransform( 0.1, 0, 1, 1, 0, 0, 0 ); this.matrix.elements[ 7 ] = 4; }; t.offset.x = f / 10; } }; }, // an update of the user's
	valMaps( T ) { const t = [ 1, 2, 3 ].map( i => tex( T, i * 40 ) ), b = base( T, 6, { mat: i => new T.MeshStandardMaterial( { map: t[ i % 2 ], roughness: 0.5 } ) } ); t[ 2 ].offset.y = 0.3; return { ...b, frame( f ) { spin( b.m.slice( 0, 4 ) ); const { material: m } = b.m[ f ]; m.roughness = f / 7; if ( f === 2 ) b.m[ 0 ].material.map = b.m[ 5 ].material.map = t[ 2 ]; if ( f === 3 ) { t[ 0 ].needsUpdate = true; b.m[ 2 ].material.color.g = 0; } if ( f === 4 ) b.m[ 1 ].material.map = t[ 0 ]; if ( f === 5 ) t[ 2 ].dispose(); } }; },

	valSigns( T ) { const b = base( T, 5, { mat: std( T ) } ), v = [ 0, - 0, 1, - 0, 0, - 0 ]; return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); for ( const o of b.m ) { o.material.metalness = v[ f ]; o.material.color.r = v[ f ]; o.material.color.g = f > 3 ? 0.5 : 0.25; } } }; },
	valOdd( T ) { const b = base( T, 5, { mat: std( T ) } ); return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); for ( const o of b.m ) { o.material.metalness = [ 0, NaN, NaN, '0.5', 0.5, true ][ f ]; o.material.color.b = [ 1, 1, 1, NaN, 0.5, 0.5 ][ f ]; } } }; },
	valHalfOdd( T ) { const m = new T.MeshStandardMaterial(), b = base( T, 6, { mat: () => m } ); return { ...b, frame( f ) { spin( b.m.slice( 0, 4 ) ); m.color.r = [ 0, 0.5, 0.25, 0.25, 0, 1 ][ f ]; m.metalness = f === 2 ? NaN : 0; b.m[ 3 ].visible = b.m[ 5 ].visible = f !== 2; } }; }, // a row given up half way, then the same again, for objects that were not drawn in between
	valReplaced( T ) { const b = base( T, 5, { mat: std( T ) } ), c = new T.Color( 0x445566 ); class Mine extends T.Color {} return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); if ( f === 2 ) for ( const o of b.m ) o.material.color = c; if ( f > 2 ) c.r = f / 9; if ( f === 4 ) b.m[ 1 ].material.color = new Mine( 1, 0, 0 ); } }; },
	valGetter( T ) { const b = base( T, 5, { mat: std( T ) } ); let v = 0; for ( const o of b.m ) Object.defineProperty( o.material, 'metalness', { get: () => v, configurable: true } ); return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); v = f / 6; } }; },
	valGetterThrows( T ) { const b = base( T, 5, { mat: std( T ) } ); let bad = false; Object.defineProperty( b.m[ 2 ].material, 'metalness', { get() { if ( bad ) throw new Error( 'mine' ); return 0.5; } } ); return { ...b, frame( f ) { spin( b.m ); bad = f === 3; } }; },

	valStale( T ) { const m = new T.MeshStandardMaterial(), b = base( T, 7, { mat: () => m } ); b.m[ 2 ].onAfterRender = () => { m.opacity = m.opacity === 1 ? 0.5 : 1; m.color.r = b.f / 9; }; return { ...b, frame( f ) { b.f = f; spin( f % 2 ? b.m.slice( 0, 4 ) : b.m.slice( 3 ) ); if ( f > 2 ) m.opacity = m.opacity === 1 ? 0.5 : 1; } }; }, // three's notes and the blocks fall apart
	valMidList( T ) { const m = new T.MeshStandardMaterial(), b = base( T, 8, { mat: i => i % 2 ? m : std( T )( i ) } ); b.m.forEach( ( o, i ) => { o.renderOrder = i; } ); b.m[ 3 ].onBeforeRender = () => { m.roughness = b.f / 7; b.m[ 6 ].material.color.b = b.f / 7; }; b.m[ 5 ].onAfterRender = () => { m.roughness = 0; }; return { ...b, frame( f ) { b.f = f; spin( f % 2 ? b.m : b.m.slice( 4 ) ); } }; },
	valMidAndBack( T ) { const m = new T.MeshStandardMaterial(), b = base( T, 7, { mat: () => m } ); b.m.forEach( ( o, i ) => { o.renderOrder = i; } ); b.m[ 1 ].onBeforeRender = () => { if ( b.f > 1 ) m.color.r = 0.1; }; b.m[ 2 ].onBeforeRender = () => { m.color.r = 1; }; return { ...b, frame( f ) { b.f = f; spin( b.m.slice( 0, 2 + f ) ); } }; },
	valNested( T, { renderer } ) { const b = base( T, 6, { mat: std( T ) } ), rt = new T.RenderTarget( 320, 180 ), c = b.camera.clone(); let inside = false; b.m.forEach( ( o, i ) => { o.renderOrder = i; } ); b.m[ 3 ].onBeforeRender = () => { if ( inside ) return; inside = true; for ( const o of b.m ) o.material.color.r += 0.1; spin( b.m.slice( 0, 2 ) ); const was = renderer.getRenderTarget(); if ( b.f % 2 ) renderer.setRenderTarget( rt ); renderer.render( b.scene, c ); renderer.setRenderTarget( was ); b.m[ 4 ].material.color.g = b.f / 9; inside = false; }; return { ...b, frame( f ) { b.f = f; spin( b.m ); } }; }, // also into the same target: the same records, before anything was submitted
	valSettled( T, { renderer } ) { const b = base( T, 1 ), mats = [ 0, 1, 2 ].map( std( T ) ), two = mats.map( ( m, i ) => { const o = new T.InstancedMesh( b.geo, i === 1 ? [ m, m, m, m, m, m ] : m, 2 ); o.position.set( i * 2, 2, 0 ); b.scene.add( o ); return o; } ), key = x => x.object === two[ 0 ] ? - 1 : x.object === two[ 2 ] ? - 2 : x.object === two[ 1 ] ? x.group.materialIndex : 2.5; renderer.setOpaqueSort( ( x, y ) => key( x ) - key( y ) ); b.m[ 0 ].onBeforeRender = () => { if ( b.f > 2 ) two[ 1 ].instanceMatrix.needsUpdate = true; }; return { ...b, frame( f ) { b.f = f; mats[ 1 ].color.r = f / 9; } }; }, // one render object drawn six times in a list: written by the kernel, then refreshed whole by three, which finds nothing to write, before anything was submitted
	valTwice( T, { renderer } ) { const b = base( T, 5, { mat: std( T ) } ), rt = [ new T.RenderTarget( 32, 32 ), new T.RenderTarget( 32, 32, { type: T.HalfFloatType } ) ]; return { ...b, frame( f ) { for ( const t of rt ) { spin( b.m.slice( 0, 3 ) ); for ( const o of b.m ) o.material.color.b += 0.05; renderer.setRenderTarget( t ); renderer.render( b.scene, b.camera ); } renderer.setRenderTarget( null ); if ( f % 2 ) b.m[ 1 ].material.opacity = f / 9; } }; },

	valRead( T, { renderer, say } ) { const b = base( T, 5, { mat: std( T ) } ), seen = blocks( renderer ); return { ...b, frame( f ) { if ( f % 2 ) spin( b.m ); for ( const o of b.m ) o.material.color.setRGB( f / 9, 0.1, f / 7 ); }, after( f ) { if ( f > 1 ) { const x = seen.get( b.m[ f - 1 ] ); say( round( f % 2 ? x.values : x.buffer ) ); } } }; },
	valReadInside( T, { renderer, say } ) { const t = tex( T ), b = base( T, 6, { mat: i => new T.MeshStandardMaterial( { map: t, roughness: i / 9 } ) } ), seen = blocks( renderer ); b.m[ 4 ].onBeforeRender = () => { for ( const o of [ b.m[ 0 ], b.m[ 5 ] ] ) { const x = seen.get( o ); if ( x ) say( round( x.buffer ), round( x.values ) ); } }; return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); t.offset.x = f / 9; for ( const o of b.m ) o.material.roughness += 0.01; } }; },
	valWritten( T, { renderer } ) { const b = base( T, 5, { mat: std( T ) } ), seen = blocks( renderer ); return { ...b, frame( f ) { if ( f !== 4 ) spin( b.m ); if ( f !== 3 ) for ( const o of b.m ) o.material.metalness = f / 9; }, after( f ) { if ( f > 1 ) { const x = seen.get( b.m[ 3 ] ); if ( f < 4 ) x.buffer[ 0 ] = 7; renderer.backend.updateBinding( x ); } } }; }, // user code writes a value that does not change: it stays
	valAsked( T, { renderer, say } ) { const b = base( T, 5, { mat: std( T ) } ), seen = blocks( renderer ); return { ...b, frame( f ) { spin( b.m.slice( 0, f % 2 ? 3 : 4 ) ); for ( const o of b.m ) o.material.color.r = f / 9; }, after( f ) { const x = seen.get( b.m[ 3 ] ); if ( f === 2 ) void renderer.backend.get( x ).buffer; if ( f > 2 ) say( round( x.buffer ) ); } }; }, // its GPU buffer in user hands

	valOverride( T ) { const b = base( T, 6, { mat: std( T ) } ), o = new T.MeshStandardMaterial(); return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); b.scene.overrideMaterial = f % 3 ? o : null; o.color.r = f / 9; o.roughness = f / 9; for ( const x of b.m ) { x.material.metalness = f / 9; x.material.opacity = 1 - f / 9; } } }; },
	valLent( T ) { const o = new T.MeshStandardMaterial( { alphaTest: 0.1 } ), b = base( T, 8, { mat: i => i % 4 < 2 ? o : new T.MeshStandardMaterial( { alphaTest: 0.1 + i / 10 } ) } ); o.allowOverride = false; b.m.forEach( ( x, i ) => { x.renderOrder = i; } ); return { ...b, frame( f ) { spin( b.m ); b.scene.overrideMaterial = f > 2 ? o : null; if ( f === 1 ) o.alphaTest = 0.2; } }; }, // drawn with its own values, and lent others' in between: three leaves them there
	valShadow( T ) { const b = base( T, 5, { shadow: true, mat: i => new T.MeshStandardMaterial( { alphaTest: i / 10, roughness: 0.3 } ) } ); return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); for ( const x of b.m ) { x.material.roughness = f / 9; if ( f === 3 && x.material.alphaTest > 0 ) x.material.alphaTest += 0.1; } } }; },
	valEnvironment( T ) { const b = base( T, 5, { mat: std( T ) } ), t = tex( T, 128 ), u = tex( T, 60 ); t.mapping = u.mapping = T.EquirectangularReflectionMapping; b.scene.environment = t; return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); for ( const o of b.m ) o.material.roughness = f / 9; if ( f === 2 ) b.scene.environmentIntensity = 0.5; if ( f === 3 ) b.scene.environmentRotation.y = 1; if ( f === 4 ) for ( const o of b.m ) { o.material.envMapIntensity = 0.3; o.material.envMapRotation.x = 1; } } }; },
	valEnvMap( T ) { const t = tex( T, 128 ), u = tex( T, 60 ), b = base( T, 5, { mat: i => new T.MeshStandardMaterial( { envMap: i < 3 ? t : null } ) } ); t.mapping = u.mapping = T.EquirectangularReflectionMapping; b.scene.environment = u; return { ...b, frame( f ) { spin( b.m ); for ( const o of b.m ) { o.material.color.r = f / 9; if ( f === 2 ) o.material.envMapIntensity = 0.3; if ( f === 3 ) o.material.envMapRotation.x = 1; } if ( f === 4 ) b.m[ 1 ].material.envMap = u; } }; },
	valEnvMapLate( T ) { const b = base( T, 5, { mat: i => new T.MeshStandardMaterial( { envMapIntensity: 0.3, roughness: i / 9 } ) } ), t = tex( T, 128 ), u = tex( T, 60 ); t.mapping = u.mapping = T.EquirectangularReflectionMapping; b.scene.environment = t; return { ...b, frame( f ) { spin( b.m ); if ( f > 2 ) b.m[ f - 1 ].material.envMap = u; } }; }, // the scene's strength and rotation count no more
	valWireframe( T ) { const b = base( T, 5, { mat: std( T ) } ); return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); if ( f > 1 ) b.m[ f - 1 ].material.wireframe = true; if ( f === 5 ) for ( const o of b.m ) o.material.wireframe = false; for ( const o of b.m ) o.material.color.r = f / 9; } }; },

	valKinds( T ) { const b = base( T, 2, { mat: std( T ) } ), l = new T.LineBasicMaterial(), d = new T.LineDashedMaterial(), p = new T.PointsMaterial(), s = new T.SpriteMaterial( { map: tex( T ) } ), g = new T.BufferGeometry().setFromPoints( [ 0, 1, 2 ].map( i => new T.Vector3( i, i % 2, 0 ) ) ), i = std( T )( 3 ), make = [ () => new T.Line( g, l ), () => new T.Line( g, d ), () => new T.Points( g, p ), () => new T.Sprite( s ), () => new T.InstancedMesh( b.geo, i, 2 ) ], lines = make.flatMap( f => [ f(), f(), f(), f() ] ); lines[ 4 ].computeLineDistances(); // ( the first two of each kind are three's, in every render )
		lines.forEach( ( o, k ) => { o.position.set( k / 2 - 5, 1, 0 ); } ); b.scene.add( ...lines ); return { ...b, frame( f ) { spin( lines.filter( ( o, k ) => ( k + f ) % 4 ) ); l.color.r = f / 9; d.dashSize = 1 + f; d.scale = f; p.size = f; p.color.g = f / 9; s.rotation = f; s.color.b = f / 9; s.map.offset.x = f / 9; i.roughness = f / 9; } }; },
	valGone( T ) { const b = base( T, 60, { mat: std( T ) } ); b.camera.position.z = 90; return { ...b, frame( f ) { spin( b.m.slice( 0, 30 ) ); for ( const o of b.m ) o.material.metalness = f / 9; if ( f === 2 ) for ( const o of b.m.splice( 3, 40 ) ) { b.scene.remove( o ); o.material.dispose(); } if ( f === 3 ) for ( let i = 0; i < 50; i ++ ) { const o = new T.Mesh( b.geo, new T.MeshStandardMaterial( { color: i } ) ); o.position.x = i - 25; b.scene.add( o ); b.m.push( o ); } if ( f === 4 ) b.m[ 1 ].material.needsUpdate = true; } }; },
	valGrows( T ) { const b = base( T, 5, { mat: std( T ) } ), more = []; return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); for ( const o of b.m ) o.material.metalness = f / 9; if ( f > 1 ) for ( let i = 0; i < 3000; i ++ ) more.push( new T.Object3D() ); } }; },
	valSwitched( T ) { const was = ( globalThis.__3RS ??= {} ).off ?? [], b = base( T, 5, { mat: std( T ) } ); return { ...b, frame( f ) { globalThis.__3RS.off = f === 3 ? [ ...was, 'record-materials' ] : was; spin( b.m.slice( 0, 3 ) ); for ( const o of b.m ) o.material.metalness = f / 9; }, end() { globalThis.__3RS.off = was; } }; },
	valBecomesNodes( T ) { const { uniform } = T.TSL, b = base( T, 5, { mat: () => new T.MeshStandardNodeMaterial( { color: 0x445566 } ) } ); return { ...b, frame( f ) { spin( b.m.slice( 0, 3 ) ); for ( const o of b.m ) o.material.metalness = f / 9; if ( f === 2 ) { b.m[ 1 ].material.roughnessNode = uniform( 0.3 ); b.m[ 1 ].material.needsUpdate = true; } if ( f === 4 ) { b.m[ 1 ].material.roughnessNode = null; b.m[ 1 ].material.needsUpdate = true; } } }; },

};
for ( let i = 0; i < 4; i ++ ) valueCases[ 'valFields' + i ] = T => fields( T, i * 10 );

export const valueFloor = { valMatrixWritten: [ 18, 0 ], valOwn: [ 20, 16 ], valShared: [ 27, 27 ], valStill: [ 18, 18 ], valNothingShown: [ 14, 0 ], valBack: [ 14, 14 ], valMatrices: [ 20, 14 ], valMatrixOwn: [ 3, 3 ], valMaps: [ 9, 3 ], valSigns: [ 10, 8 ], valOdd: [ 0, 0 ], valHalfOdd: [ 16, 16 ], valReplaced: [ 12, 11 ], valGetter: [ 14, 14 ], valGetterThrows: [ 5, 0 ], valStale: [ 23, 23 ], valMidList: [ 6, 3 ], valMidAndBack: [ 9, 0 ], valNested: [ 25, 25 ], valSettled: [ 4, 4 ], valTwice: [ 14, 14 ], valRead: [ 14, 14 ], valReadInside: [ 18, 18 ], valWritten: [ 14, 11 ], valAsked: [ 14, 14 ], valOverride: [ 15, 15 ], valLent: [ 12, 3 ], valShadow: [ 14, 14 ], valEnvironment: [ 7, 7 ], valEnvMap: [ 3, 3 ], valEnvMapLate: [ 11, 0 ], valWireframe: [ 10, 10 ], valKinds: [ 66, 66 ], valGone: [ 206, 206 ], valGrows: [ 14, 14 ], valSwitched: [ 14, 14 ], valBecomesNodes: [ 13, 13 ], valFields0: [ 76, 57 ], valFields1: [ 71, 57 ], valFields2: [ 71, 49 ], valFields3: [ 73, 54 ] };

// random programs: few objects, materials of their own or shared, and nearly everything that happens happens to a value
export const valueProgram = seed => ( T, { renderer, say } ) => {

	let s = ( seed * 2654435769 + 31 ) >>> 0 || 1;
	const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }, int = n => Math.floor( rnd() * n ), one = a => a[ int( a.length ) ], chance = p => rnd() < p;
	const names = [ 'MeshBasicMaterial', 'MeshLambertMaterial', 'MeshPhongMaterial', 'MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshToonMaterial' ], maps = [ tex( T, 1 ), tex( T, 50 ), tex( T, 200 ) ], full = rich( T );
	const kinds = Array.from( { length: 1 + int( 2 ) }, () => [ one( names ), chance( 0.4 ), chance( 0.2 ), chance( 0.2 ), int( 3 ) ] ); // few builder states: the first object of each is three's in every render
	const mat = () => { if ( chance( 0.1 ) ) return one( full ); const [ n, map, test, clear, side ] = one( kinds ), m = new T[ n ]( { color: int( 0xffffff ), side, transparent: clear } ); if ( map ) m.map = one( maps ); if ( test ) m.alphaTest = 0.3; return m; };
	const shared = chance( 0.5 ) ? Array.from( { length: 1 + int( 3 ) }, mat ) : null, b = base( T, 5 + int( 8 ), { shadow: chance( 0.2 ), mat: () => shared === null || chance( 0.2 ) ? mat() : one( shared ) } ), { m, scene } = b, mats = [ ...new Set( m.map( o => o.material ) ) ];
	m.forEach( ( o, i ) => { o.renderOrder = i; } ); // ( in this order: callbacks come between objects with the same material )
	const over = new T.MeshStandardMaterial( { alphaTest: chance( 0.5 ) ? 0.1 : 0 } ), rts = [ null, null, new T.RenderTarget( 40, 40 ) ], seen = blocks( renderer ), c2 = b.camera.clone(); let depth = 0, frame = 0;
	if ( chance( 0.15 ) ) { m[ 1 ].material = over; over.allowOverride = chance( 0.5 ); mats.push( over ); }
	const VALUES = [ 0, - 0, 0.25, 0.5, 1, 1.5 ];

	const act = () => {

		const k = int( 26 ), a = one( mats ), has = NAMES.filter( p => typeof a[ p ] === 'number' || a[ p ]?.isColor || a[ p ]?.isVector2 ), p = one( has ), q = one( [ 'color', 'opacity', 'roughness', 'emissive' ] ), v = one( VALUES ), t = one( maps ), o = one( m ), i = int( 3 ), w = rnd(), n = one( mats ), rt = one( rts );
		return () => {

			if ( k < 6 ) { if ( p !== 'alphaTest' || v > 0 ) change( a, p, v ); } else if ( k < 11 ) change( a, q, v );
			else if ( k === 11 ) { const x = a[ q ]; change( a, q, v ); if ( typeof x === 'number' ) a[ q ] = x; }
			else if ( k === 12 ) t.offset.setComponent( i % 2, v );
			else if ( k === 13 ) { if ( i === 0 ) t.rotation = v; else if ( i === 1 ) t.matrixAutoUpdate = ! t.matrixAutoUpdate; else t.matrix.elements[ 6 ] = v; }
			else if ( k === 14 ) { if ( w < 0.3 ) t.needsUpdate = true; else if ( a.map ) a.map = t; }
			else if ( k === 15 ) { if ( a.color ) a.color = new T.Color( v, v, 1 ); }
			else if ( k === 16 ) { o.position.y += w - 0.5; o.updateMatrixWorld( true ); }
			else if ( k === 17 ) o.rotation.y += w;
			else if ( k === 18 ) o.material = n;
			else if ( k === 19 ) { const x = seen.get( o ); if ( x !== undefined ) say( round( w < 0.5 ? x.values : x.buffer ) ); }
			else if ( k === 20 ) { if ( depth < 2 ) { depth ++; const was = renderer.getRenderTarget(); renderer.setRenderTarget( rt ); try { renderer.render( scene, w < 0.5 ? c2 : b.camera ); } finally { renderer.setRenderTarget( was ); depth --; } } }
			else if ( k === 21 ) { if ( depth === 0 ) scene.overrideMaterial = scene.overrideMaterial ? null : over; }
			else if ( k === 22 ) change( over, q, v );
			else if ( k === 23 ) { if ( w < 0.3 ) a[ q === 'color' ? 'opacity' : q ] = a[ q === 'color' ? 'opacity' : q ] === undefined ? undefined : q === 'emissive' ? a.emissive : NaN; }
			else if ( k === 24 ) { if ( w < 0.3 ) a.needsUpdate = true; else if ( w < 0.5 ) a.wireframe = ! a.wireframe; }
			else say( round( t.matrix.elements ) );

		};

	};

	for ( let i = chance( 0.4 ) ? 0 : int( 4 ); i > 0; i -- ) { const f = Array.from( { length: 1 + int( 3 ) }, act ), when = 1 + int( 7 ); one( m )[ chance( 0.7 ) ? 'onBeforeRender' : 'onAfterRender' ] = () => { if ( depth === 0 && ( when > 4 || when === frame ) ) { depth ++; try { for ( const x of f ) x(); } finally { depth --; } } }; }
	const part = chance( 0.3 ) ? 0 : rnd(), often = rnd();

	return { ...b, frame( f ) { frame = f; for ( const o of m ) if ( rnd() < part ) { o.position.y += rnd() - 0.5; o.rotation.x += 0.1; } for ( let i = int( 6 ); i > 0; i -- ) act()(); if ( chance( often ) ) { const q = one( [ 'color', 'opacity', 'roughness' ] ); for ( const x of mats ) change( x, q, one( VALUES ) ); } } };

};
