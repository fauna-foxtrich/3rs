// Draw records for what is drawn otherwise than a plain mesh in a plain pass ( 3rs/WEBGPU-SEAM.md, "Parts" ): shadow maps, instances and batches,
// skins and morphs, sprites. For run.mjs. `kindFloor`: what the kernel must have done in a case, by the counters of `partCoverage` in record.js.
import { base } from './cases.mjs';

const std = T => i => new T.MeshStandardMaterial( { color: 0x112233 * ( i + 1 ) } );
const spin = m => { for ( const o of m ) { o.rotation.x += 0.1; o.position.y += 0.05; } };
const tex = ( T, c = 9 ) => { const t = new T.DataTexture( new Uint8Array( 16 ).fill( c ), 2, 2 ); t.needsUpdate = true; return t; };
const at = ( T, x, y = 0 ) => new T.Matrix4().makeTranslation( x, y, 0 );

export const instanced = ( T, geo, mat, n = 3, { dynamic = false, color = false } = {} ) => {

	const o = new T.InstancedMesh( geo, mat, n );
	for ( let i = 0; i < n; i ++ ) { o.setMatrixAt( i, at( T, i, i ) ); if ( color ) o.setColorAt( i, new T.Color( i / n, 0, 1 ) ); }
	if ( dynamic ) o.instanceMatrix.setUsage( T.DynamicDrawUsage );
	return o;

};

export const batched = ( T, mat, n = 4 ) => {

	const g = new T.BoxGeometry(), o = new T.BatchedMesh( n, 200, 400, mat ), id = o.addGeometry( g );
	for ( let i = 0; i < n; i ++ ) o.setMatrixAt( o.addInstance( id ), at( T, i * 0.7, i ) );
	return o;

};

export const skinned = ( T, mat, skeleton = null ) => {

	const g = new T.CylinderGeometry( 0.3, 0.3, 2, 5, 3 ), n = g.attributes.position.count;
	g.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( Array.from( { length: n * 4 }, ( _, i ) => i % 4 === 1 ? 1 : 0 ), 4 ) );
	g.setAttribute( 'skinWeight', new T.Float32BufferAttribute( Array.from( { length: n * 4 }, ( _, i ) => i % 4 < 2 ? 0.5 : 0 ), 4 ) );
	const o = new T.SkinnedMesh( g, mat );
	if ( skeleton === null ) { const a = new T.Bone(), b = new T.Bone(); b.position.y = 1; a.add( b ); o.add( a ); skeleton = new T.Skeleton( [ a, b ] ); }
	o.bind( skeleton );
	return o;

};

export const morphed = ( T, mat ) => {

	const g = new T.BoxGeometry(), p = g.attributes.position;
	g.morphAttributes.position = [ 1, 2 ].map( k => new T.Float32BufferAttribute( Array.from( p.array, v => v * k ), 3 ) );
	return new T.Mesh( g, mat );

};

// `more` of a kind in a row
const row = ( T, b, n, make, shadow = false ) => Array.from( { length: n }, ( _, i ) => { const o = make( i ); o.position.set( i * 2 - n, 1, 0 ); o.castShadow = o.receiveShadow = shadow; b.scene.add( o ); return o; } );
const stage = ( T, n, make, shadow = false, own = 0 ) => { const b = base( T, own, { shadow } ); return { ...b, k: row( T, b, n, make, shadow ) }; };

export const kindCases = {

	// ---- shadow maps
	kindShadow( T ) { const b = base( T, 6, { shadow: true, mat: std( T ) } ); return { ...b, frame() { spin( b.m ); } }; },
	kindShadowStill( T ) { const b = base( T, 6, { shadow: true } ); return { ...b, frame( f ) { if ( f === 4 ) spin( b.m.slice( 2, 3 ) ); } }; },
	kindShadowLights( T ) { const b = base( T, 5, { shadow: true, mat: std( T ) } ), p = new T.PointLight( 0xffffff, 9 ), s = new T.SpotLight( 0xffffff, 9 ); for ( const l of [ p, s ] ) { l.castShadow = true; l.shadow.mapSize.set( 64, 64 ); l.position.set( 0, 5, 3 ); b.scene.add( l ); } return { ...b, frame( f ) { spin( f % 2 ? b.m : b.m.slice( 2 ) ); p.position.x += 0.1; if ( f === 4 ) s.castShadow = false; } }; },
	kindShadowNumbers( T ) { const b = base( T, 6, { shadow: true, mat: i => new T.MeshStandardMaterial( { alphaTest: i < 3 ? 0.1 * ( i + 1 ) : 0 } ) } ); return { ...b, frame( f ) { spin( f % 2 ? b.m : b.m.slice( 0, 2 ) ); if ( f > 1 ) b.m[ 1 ].material.alphaTest = 0.1 * f; if ( f === 4 ) b.m[ 4 ].material.alphaTest = 0.5; } }; }, // a number of the object's own material, lent to the shadow's
	kindShadowMaps( T ) { const t = tex( T, 200 ), b = base( T, 6, { shadow: true, mat: i => new T.MeshStandardMaterial( i < 2 ? { map: t, alphaTest: 0.2 } : i < 4 ? { displacementMap: t, displacementScale: i } : { alphaMap: t, transparent: true } ) } ); return { ...b, frame( f ) { spin( b.m ); b.m[ 2 ].material.displacementScale = f; b.m[ 0 ].material.alphaTest = 0.1 * f + 0.05; if ( f === 3 ) t.offset.x = 0.5; if ( f === 4 ) t.needsUpdate = true; } }; },
	kindShadowCalls( T ) { const b = base( T, 7, { shadow: true, mat: std( T ) } ); let f = 0; b.m[ 1 ].onBeforeShadow = () => { b.m[ 4 ].position.y += 0.2; b.m[ 4 ].updateMatrixWorld(); b.m[ 1 ].rotation.z += 0.1; b.m[ 1 ].updateMatrixWorld(); }; b.m[ 3 ].onAfterShadow = () => { if ( f === 3 ) b.geo.attributes.position.needsUpdate = true; if ( f === 4 ) b.geo.setAttribute( 'position', b.geo.attributes.position.clone() ); }; return { ...b, frame( g ) { f = g; spin( b.m ); } }; },
	kindShadowBefore( T ) { const b = base( T, 7, { shadow: true, mat: std( T ) } ); let f = 0; b.m.forEach( ( o, i ) => { o.renderOrder = i; } ); b.m[ 3 ].onBeforeShadow = () => { if ( f > 1 ) b.geo.setAttribute( 'position', b.geo.attributes.position.clone() ); }; return { ...b, frame( g ) { f = g; spin( b.m ); } }; }, // an attribute that is replaced in the middle of a shadow map
	kindShadowAfter( T ) { const b = base( T, 7, { shadow: true, mat: std( T ) } ); let f = 0; b.m.forEach( ( o, i ) => { o.renderOrder = i; } ); b.m[ 3 ].onAfterShadow = () => { if ( f > 1 ) b.geo.setAttribute( 'position', b.geo.attributes.position.clone() ); }; return { ...b, frame( g ) { f = g; spin( f % 2 ? b.m : b.m.slice( 0, 5 ) ); } }; },
	kindShadowTwoGeometries( T ) { const b = base( T, 7, { shadow: true, mat: std( T ) } ), g = b.geo.clone(); let f = 0; b.m.forEach( ( o, i ) => { o.renderOrder = i; if ( i === 1 || i > 4 ) o.geometry = g; } ); b.m[ 3 ].onAfterShadow = () => { if ( f > 1 ) g.setAttribute( 'position', g.attributes.position.clone() ); }; return { ...b, frame( n ) { f = n; spin( b.m ); } }; }, // the next object has the other geometry, and brings everything else up to date
	kindShadowGeometry( T ) { const b = base( T, 6, { shadow: true, mat: std( T ) } ); return { ...b, frame( f ) { spin( f % 2 ? b.m : [] ); if ( f === 2 ) b.geo.attributes.position.needsUpdate = true; if ( f === 3 ) b.m[ 2 ].geometry = new T.SphereGeometry( 1, 5, 4 ); if ( f === 4 ) b.geo.setIndex( [ 0, 1, 2, 2, 1, 3 ] ); if ( f === 5 ) b.geo.dispose(); } }; },
	kindShadowVSM( T, { renderer } ) { const b = base( T, 5, { shadow: true, mat: std( T ) } ), was = renderer.shadowMap.type; renderer.shadowMap.type = T.VSMShadowMap; return { ...b, frame( f ) { spin( b.m ); if ( f === 3 ) renderer.shadowMap.type = was; } }; },
	kindShadowSides( T ) { const b = base( T, 6, { shadow: true, mat: i => new T.MeshStandardMaterial( { side: i % 3 } ) } ); return { ...b, frame( f ) { spin( b.m ); if ( f % 2 ) for ( const o of b.m ) o.scale.x *= - 1; if ( f === 3 ) b.m[ 1 ].material.shadowSide = T.DoubleSide; if ( f === 4 ) b.m[ 2 ].castShadow = false; } }; },
	kindShadowNodes( T ) { const { uniform, positionLocal, vec3 } = T.TSL, u = uniform( 0 ), v = uniform( 0 ); let k = 0; v.onObjectUpdate( () => k ++ ); const b = base( T, 6, { shadow: true, mat: i => { const m = new T.MeshStandardNodeMaterial(); if ( i < 2 ) m.castShadowPositionNode = positionLocal.add( vec3( u, 0, 0 ) ); else if ( i < 4 ) m.castShadowPositionNode = positionLocal.add( vec3( v, 0, 0 ) ); return m; } } ); return { ...b, frame( f ) { spin( b.m ); u.value = f; } }; }, // a value of the user's in the shadow's block
	kindShadowHeld( T, { say } ) { const b = base( T, 5, { shadow: true, mat: std( T ) } ), w = []; return { ...b, frame( f ) { spin( b.m ); if ( f === 2 ) w.push( b.m[ 1 ].matrixWorld ); if ( f > 3 ) w[ 0 ].elements[ 13 ] += 1; if ( f === 4 ) b.m[ 3 ].position.x = NaN; }, after() { w.forEach( x => say( x ) ); } }; },
	kindShadowResized( T ) { const b = base( T, 5, { shadow: true, mat: std( T ) } ); return { ...b, frame( f ) { spin( b.m ); if ( f === 2 ) b.light.shadow.mapSize.set( 128, 128 ); if ( f === 3 ) b.light.shadow.autoUpdate = false; if ( f === 5 ) b.light.shadow.needsUpdate = true; } }; },
	kindShadowSwitched( T ) { const was = ( globalThis.__3RS ??= {} ).off ?? [], b = base( T, 5, { shadow: true, mat: std( T ) } ); return { ...b, frame( f ) { globalThis.__3RS.off = f === 3 ? [ 'record-shadow' ] : was; spin( b.m ); }, end() { globalThis.__3RS.off = was; } }; },
	kindShadowMixed( T ) { const b = base( T, 3, { shadow: true, mat: std( T ) } ), k = [ instanced( T, b.geo, std( T )( 3 ) ), instanced( T, b.geo, std( T )( 4 ), 3, { dynamic: true } ), batched( T, std( T )( 5 ) ), skinned( T, std( T )( 6 ) ), morphed( T, std( T )( 7 ) ), new T.Sprite( new T.SpriteMaterial() ) ]; for ( const o of k ) { o.castShadow = o.receiveShadow = true; b.scene.add( o ); } return { ...b, frame( f ) { spin( b.m ); spin( f % 2 ? k : k.slice( 2 ) ); } }; },
	kindOwnUnder( T ) { const b = base( T, 5, { shadow: true, mat: i => { const m = std( T )( i ); m.allowOverride = i > 2; return m; } } ); return { ...b, frame( f ) { spin( b.m ); b.m[ 1 ].material.roughness = f / 9; } }; }, // drawn into the shadow map with their own material
	kindLent( T ) { const t = tex( T, 100 ), b = base( T, 5, { mat: i => new T.MeshStandardMaterial( { displacementMap: t, displacementScale: i } ) } ), o = new T.MeshNormalMaterial( { displacementMap: t } ); b.scene.overrideMaterial = o; return { ...b, frame( f ) { spin( b.m ); if ( f > 2 ) b.m[ 3 ].material.displacementScale = f * 2; } }; }, // an override material is lent numbers of the object's own

	// ---- instances and batches
	kindInstanced( T ) { const b = stage( T, 4, i => instanced( T, new T.BoxGeometry(), std( T )( i ), 3, { color: i % 2 === 0 } ) ); return { ...b, frame() { spin( b.k ); } }; },
	kindInstancedShared( T ) { const g = new T.BoxGeometry(), m = new T.MeshStandardMaterial(), b = stage( T, 5, () => instanced( T, g, m ), true ); return { ...b, frame( f ) { spin( f % 2 ? b.k : b.k.slice( 2 ) ); } }; },
	kindInstancedChanges( T ) { const b = stage( T, 5, i => instanced( T, new T.BoxGeometry(), std( T )( i ), 3, { color: i > 2 } ), true ); return { ...b, frame( f ) { spin( b.k ); if ( f === 2 ) { b.k[ 1 ].setMatrixAt( 0, at( T, 5 ) ); b.k[ 1 ].instanceMatrix.needsUpdate = true; } if ( f === 3 ) { b.k[ 2 ].count = 2; b.k[ 3 ].setColorAt( 1, new T.Color( 0xff ) ); b.k[ 3 ].instanceColor.needsUpdate = true; } if ( f === 4 ) b.k[ 4 ].instanceMatrix = b.k[ 4 ].instanceMatrix.clone(); if ( f === 5 ) b.k[ 0 ].instanceMatrix.dispose(); } }; },
	kindInstancedMidFrame( T ) { const b = stage( T, 5, i => instanced( T, new T.BoxGeometry(), std( T )( i ) ), true ); let f = 0; const bump = o => { o.setMatrixAt( 1, at( T, f, 1 ) ); o.instanceMatrix.needsUpdate = true; }; b.k[ 1 ].onBeforeRender = () => { if ( f === 2 ) bump( b.k[ 3 ] ); }; b.k[ 4 ].onAfterRender = () => { if ( f === 3 ) bump( b.k[ 2 ] ); }; b.k[ 2 ].onAfterShadow = () => { if ( f === 4 ) { bump( b.k[ 2 ] ); bump( b.k[ 3 ] ); } }; return { ...b, frame( g ) { f = g; spin( b.k ); } }; },
	kindInstancedOneMatrix( T ) { const b = stage( T, 4, i => instanced( T, new T.BoxGeometry(), std( T )( i ) ) ), x = b.k[ 0 ].instanceMatrix; for ( const o of b.k ) o.instanceMatrix = x; let f = 0; b.k[ 1 ].onAfterRender = () => { if ( f > 1 ) { x.array[ 12 ] += 1; x.needsUpdate = true; } }; return { ...b, frame( g ) { f = g; spin( b.k ); } }; }, // looked at once in a call: what is written after that goes up in the next
	kindInstancedPending( T ) { const g = new T.BoxGeometry(), b = stage( T, 5, i => instanced( T, g, std( T )( i ) ) ); let f = 0; b.k[ 3 ].instanceMatrix = b.k[ 2 ].instanceMatrix; b.k.forEach( ( o, i ) => { o.renderOrder = i; } ); b.k[ 2 ].onAfterRender = () => { if ( f === 2 ) { b.k[ 3 ].setMatrixAt( 0, at( T, 4 ) ); b.k[ 3 ].instanceMatrix.needsUpdate = true; } }; return { ...b, frame( n ) { f = n; b.k[ 2 ].visible = f !== 3; spin( b.k ); } }; }, // written after it was looked at in that call, and in the next only one of the two is drawn
	kindInstancedDynamic( T ) { const b = stage( T, 4, i => instanced( T, new T.BoxGeometry(), std( T )( i ), 3, { dynamic: true } ), true ); return { ...b, frame( f ) { spin( f % 2 ? b.k : b.k.slice( 1 ) ); b.k[ 2 ].setMatrixAt( 1, at( T, f ) ); } }; },
	kindBatched( T ) { const b = stage( T, 3, i => batched( T, std( T )( i ) ), true ); return { ...b, frame( f ) { spin( f % 3 ? b.k : [] ); if ( f === 2 ) b.k[ 1 ].setVisibleAt( 1, false ); if ( f === 3 ) b.k[ 2 ].setMatrixAt( 0, at( T, 3 ) ); if ( f === 4 ) b.k[ 0 ].perObjectFrustumCulled = b.k[ 0 ].sortObjects = false; } }; },

	// ---- skins and morphs
	kindSkinned( T ) { const b = stage( T, 4, i => skinned( T, std( T )( i ) ), true ); return { ...b, frame( f ) { spin( f % 3 ? b.k : b.k.slice( 2 ) ); for ( const o of b.k ) o.skeleton.bones[ 1 ].rotation.z += 0.2; if ( f === 3 ) b.k[ 1 ].scale.x = - 2; } }; },
	kindSkinnedShared( T ) { const m = new T.MeshStandardMaterial(), a = skinned( T, m ), b = stage( T, 4, i => i === 0 ? a : skinned( T, m, a.skeleton ) ); b.k[ 2 ].bindMode = 'detached'; return { ...b, frame( f ) { spin( b.k ); a.skeleton.bones[ 0 ].rotation.x += 0.1; if ( f === 4 ) b.k[ 1 ].bind( skinned( T, m ).skeleton ); } }; },
	kindSkinnedMoves( T ) { const b = stage( T, 4, i => skinned( T, std( T )( i ) ), true ); let f = 0; b.k[ 1 ].onBeforeRender = () => { b.k[ 2 ].position.y += 0.3; b.k[ 2 ].updateMatrixWorld( true ); }; b.k[ 3 ].skeleton.update = function () { if ( f > 1 ) { b.k[ 3 ].rotation.y += 0.1; b.k[ 3 ].updateMatrixWorld(); } T.Skeleton.prototype.update.call( this ); }; return { ...b, frame( g ) { f = g; spin( f % 2 ? b.k : [] ); } }; }, // it moves while three refreshes it: the block gets the world matrix of now with the normal matrix of before, and the right one in the next frame
	kindSkinnedMovesLate( T ) { const m = new T.MeshStandardMaterial(), b = stage( T, 3, () => skinned( T, m ) ); let f = 0, done = 0; Object.defineProperty( m, 'emissiveIntensity', { get() { if ( f > 1 && f % 2 && done !== f ) { done = f; for ( const o of b.k ) { o.rotation.y += 0.4; o.updateMatrixWorld( true ); } } return 1; } } ); return { ...b, frame( g ) { f = g; } }; }, // the same, after the normal matrix was computed
	kindSkinnedHeld( T, { say } ) { const b = stage( T, 3, i => skinned( T, std( T )( i ) ) ), w = []; return { ...b, frame( f ) { spin( b.k ); if ( f === 2 ) w.push( b.k[ 1 ].matrixWorld ); if ( f === 4 ) b.k[ 2 ].scale.set( 0, 1, NaN ); if ( f === 5 ) b.k[ 2 ].scale.set( 1, 2, 3 ); }, after() { w.forEach( x => say( x ) ); } }; },
	kindSkinnedNodeTaken( T ) { const { modelNormalMatrix } = T.TSL, b = stage( T, 3, i => skinned( T, std( T )( i ) ) ), was = [ modelNormalMatrix.update, modelNormalMatrix.updateType ], mine = new T.Matrix3().set( 1, 2, 3, 4, 5, 6, 7, 8, 9 ), back = () => { [ modelNormalMatrix.update, modelNormalMatrix.updateType ] = was; }; return { ...b, frame( f ) { if ( f < 3 ) spin( b.k ); if ( f === 3 ) modelNormalMatrix.onObjectUpdate( () => { mine.elements[ 0 ] ++; return mine; } ); if ( f === 5 ) back(); }, end: back }; },
	kindMorphed( T ) { const b = stage( T, 4, i => morphed( T, std( T )( i ) ), true ); return { ...b, frame( f ) { spin( f % 3 ? b.k : b.k.slice( 2 ) ); b.k[ 1 ].morphTargetInfluences[ 0 ] = f / 9; if ( f === 3 ) b.k[ 2 ].scale.z = - 1; } }; },

	// ---- sprites
	kindSprites( T ) { const b = stage( T, 6, i => new T.Sprite( new T.SpriteMaterial( { color: 0x112233 * i, rotation: i, map: i % 2 ? tex( T, i ) : null } ) ) ); return { ...b, frame( f ) { spin( b.k ); if ( f === 2 ) b.k[ 1 ].center.set( 0, 1 ); if ( f === 3 ) b.k[ 2 ].material.rotation = 9; if ( f === 4 ) { b.k[ 3 ].material.sizeAttenuation = false; b.k[ 4 ].center = new T.Vector2( 0.1, 0.2 ); } } }; },
	kindSpritesShared( T ) { const m = new T.SpriteMaterial(), b = stage( T, 6, () => new T.Sprite( m ), true ); let f = 0; b.k[ 2 ].onBeforeRender = () => { if ( f === 3 ) { b.k[ 4 ].center.x = 0.9; m.rotation = 1; } }; return { ...b, frame( g ) { f = g; spin( f % 2 ? b.k : b.k.slice( 0, 3 ) ); if ( f === 5 ) b.k[ 1 ].scale.x = - 1; } }; },

};

export const kindFloor = {
	kindShadow: { shadow: 20 }, kindShadowStill: { shadow: 20 }, kindShadowLights: { shadow: 40 }, kindShadowNumbers: { shadow: 15 }, kindShadowCalls: { shadow: 5 }, kindShadowGeometry: { shadow: 10 }, kindShadowTwoGeometries: { shadow: 6 }, kindShadowBefore: { shadow: 6 }, kindShadowAfter: { shadow: 7 }, kindInstancedPending: { instances: 6 }, kindSkinnedMovesLate: { skins: 6 },
	kindShadowVSM: { shadow: 10 }, kindShadowSides: { shadow: 12 }, kindShadowHeld: { shadow: 8 }, kindShadowResized: { shadow: 5 }, kindShadowSwitched: { shadow: 8 },
	kindInstanced: { instances: 8 }, kindInstancedShared: { instances: 20, shadow: 15 }, kindInstancedChanges: { instances: 20 }, kindInstancedMidFrame: { instances: 8 }, kindInstancedOneMatrix: { instances: 1 }, kindInstancedDynamic: { assisted: 10, shadow: 10 },
	kindBatched: { assisted: 15 }, kindSkinned: { skins: 30, skeletons: 24 }, kindSkinnedShared: { skins: 12 }, kindSkinnedMoves: { skins: 15 }, kindSkinnedHeld: { skins: 6 }, kindMorphed: { skins: 15 },
	kindSprites: { sprites: 8 }, kindSpritesShared: { sprites: 6 },
};

// random programs of all kinds together, most of it moving, with changes to instance data, bones, influences, centers and materials at any time
export const kindProgram = seed => ( T, { say } ) => {

	let s = ( seed * 3266489917 + 13 ) >>> 0 || 1;
	const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }, int = n => Math.floor( rnd() * n ), one = a => a[ int( a.length ) ];
	const t = tex( T, 90 ), geos = [ new T.BoxGeometry(), new T.SphereGeometry( 0.6, 6, 4 ) ];
	const mats = Array.from( { length: 2 + int( 3 ) }, () => new T.MeshStandardMaterial( { side: int( 3 ), alphaTest: rnd() < 0.3 ? 0.2 : 0, map: rnd() < 0.2 ? t : null, transparent: rnd() < 0.2 } ) );
	const sprites = [ new T.SpriteMaterial(), new T.SpriteMaterial( { map: t, rotation: 1 } ) ], shadow = rnd() < 0.7, b = base( T, 0, { shadow } ), { scene, light } = b;
	if ( rnd() < 0.2 ) { const p = new T.PointLight( 0xffffff, 5 ); p.castShadow = true; p.shadow.mapSize.set( 32, 32 ); p.position.set( 0, 6, 4 ); scene.add( p ); }
	const make = [ () => new T.Mesh( one( geos ), one( mats ) ), () => new T.Mesh( one( geos ), one( mats ) ), () => instanced( T, one( geos ), one( mats ), 2 + int( 3 ), { dynamic: rnd() < 0.3, color: rnd() < 0.4 } ), () => batched( T, one( mats ), 2 + int( 3 ) ), () => skinned( T, one( mats ), rnd() < 0.3 ? last : null ), () => morphed( T, one( mats ) ), () => new T.Sprite( one( sprites ) ) ];
	const m = [], held = []; let last = null;
	for ( let i = 5 + int( 6 ); i > 0; i -- ) { const o = one( make )(); if ( o.isSkinnedMesh ) last = o.skeleton; o.position.set( rnd() * 10 - 5, rnd() * 4 - 2, rnd() ); o.castShadow = rnd() < 0.8; o.receiveShadow = rnd() < 0.8; ( m.length && rnd() < 0.2 ? one( m ) : scene ).add( o ); m.push( o ); }

	const act = () => {

		const k = int( 18 ), o = one( m ), a = one( mats ), g = one( geos ), v = rnd(), i = int( 2 );
		return () => {

			if ( k < 3 ) { o.position.setComponent( i, v * 3 ); o.updateMatrixWorld( true ); }
			else if ( k === 3 ) o.scale.x = v < 0.2 ? 0 : v - 0.5;
			else if ( k === 4 ) a.alphaTest = v < 0.3 ? 0 : v / 2;
			else if ( k === 5 ) a.opacity = v;
			else if ( k === 6 ) { if ( o.isInstancedMesh ) { o.setMatrixAt( i, at( T, v * 3 ) ); if ( v < 0.7 ) o.instanceMatrix.needsUpdate = true; } }
			else if ( k === 7 ) { if ( o.isInstancedMesh ) { if ( v < 0.3 ) o.instanceMatrix = o.instanceMatrix.clone(); else if ( v < 0.6 ) o.count = i + 1; else if ( o.instanceColor ) { o.instanceColor.array[ 0 ] = v; o.instanceColor.needsUpdate = true; } } }
			else if ( k === 8 ) { if ( o.isBatchedMesh ) { if ( v < 0.5 ) o.setVisibleAt( i, v < 0.2 ); else o.setMatrixAt( i, at( T, v ) ); } }
			else if ( k === 9 ) { if ( o.isSkinnedMesh ) { o.skeleton.bones[ i ].rotation.z = v; if ( v < 0.2 ) o.bindMode = o.bindMode === 'attached' ? 'detached' : 'attached'; } }
			else if ( k === 10 ) { if ( o.morphTargetInfluences ) o.morphTargetInfluences[ i ] = v; }
			else if ( k === 11 ) { if ( o.isSprite ) { o.center.x = v; o.material.rotation = i; } }
			else if ( k === 12 ) { if ( v < 0.3 ) held.push( o.matrixWorld ); else if ( held.length ) held[ held.length - 1 ].elements[ 12 + i ] += v; }
			else if ( k === 13 ) g.attributes.position.needsUpdate = true;
			else if ( k === 14 ) { if ( o.isMesh ) o.material = a; }
			else if ( k === 15 ) { o.castShadow = ! o.castShadow; if ( v < 0.3 ) a.shadowSide = i; }
			else if ( k === 16 ) { light.position.x += v; if ( v < 0.2 ) light.shadow.autoUpdate = ! light.shadow.autoUpdate; }
			else o.visible = ! o.visible;

		};

	};

	let frame = 0;
	for ( let i = int( 4 ); i > 0; i -- ) { const f = act(), when = 1 + int( 8 ), o = one( m ), n = one( [ 'onBeforeRender', 'onAfterRender', 'onBeforeShadow', 'onAfterShadow' ] ), was = o[ n ]; o[ n ] = function ( ...x ) { was.apply( this, x ); if ( when > 5 || when === frame ) f(); }; }
	const part = 0.3 + 0.7 * rnd();
	return { ...b, frame( f ) { frame = f; for ( const o of m ) if ( rnd() < part ) { o.position.y += rnd() - 0.5; o.rotation.x += rnd(); } for ( let i = rnd() < 0.4 ? 0 : int( 3 ); i > 0; i -- ) act()(); }, after() { for ( const x of held ) say( x ); } };

};
