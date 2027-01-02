// Draw records of node materials ( 3rs/WEBGPU-SEAM.md, "Node materials" ): objects that move, and what TSL lets user code see and do in between. For run.mjs.
// `nodeFloor`: how many turns QUICK, and QUICK and NODES together, must have answered for in a case, and how many of the objects had moved.
import { base } from './cases.mjs';

const tex = ( T, c = 9 ) => { const t = new T.DataTexture( new Uint8Array( 16 ).fill( c ), 2, 2 ); t.needsUpdate = true; return t; };
const spin = m => { for ( const o of m ) { o.rotation.x += 0.1; o.position.y += 0.05; } };
const nums = v => v && v.elements ? Array.from( v.elements, x => Math.fround( x ) + 0 ).join( ' ' ) : v && v.toArray ? v.toArray().map( x => Math.fround( x ) + 0 ).join( ' ' ) : String( v );
const blocks = renderer => { const seen = new Map(), { backend } = renderer, draw = backend.draw; backend.draw = function ( r, i ) { for ( const g of r.getBindings() ) for ( const b of g.bindings ) if ( b.isNodeUniformsGroup && ! b.groupNode.shared ) seen.set( r.object, b ); return draw.call( this, r, i ); }; return seen; };
const nodeMat = ( T, color, k = 'MeshStandardNodeMaterial' ) => { const m = new T[ k ](); m.colorNode = color; return m; };

export const nodeCases = {

	nodOwn( T ) { const { uniform, vec4 } = T.TSL, b = base( T, 6, { mat: i => nodeMat( T, vec4( uniform( new T.Color( i * 999 ) ), 1 ) ) } ); return { ...b, frame() { spin( b.m ); } }; }, // a builder state for each object
	nodShared( T ) { const { uniform, vec4 } = T.TSL, u = uniform( 0.5 ), m = nodeMat( T, vec4( u ) ), b = base( T, 6, { mat: () => m } ); return { ...b, frame( f ) { spin( f % 2 ? b.m : b.m.slice( 2 ) ); if ( f > 2 ) u.value = f / 10; } }; },
	nodUniformMid( T ) { const { uniform, vec4 } = T.TSL, u = uniform( 0.5 ), c = uniform( new T.Color( 1, 0, 0 ) ), m = nodeMat( T, vec4( c.mul( u ), 1 ) ), b = base( T, 7, { mat: () => m } ); b.m[ 2 ].onBeforeRender = () => { u.value += 0.1; }; b.m[ 4 ].onAfterRender = () => { c.value.g += 0.1; }; return { ...b, frame( f ) { u.value = 0; spin( b.m ); if ( f === 3 ) c.value = new T.Color( 0, 0, 1 ); } }; },
	nodUniformThere( T ) { const { uniform, vec4 } = T.TSL, u = uniform( 1 ), m = nodeMat( T, vec4( u ) ), b = base( T, 6, { mat: () => m } ); b.m[ 1 ].onBeforeRender = () => { u.value = 2; }; b.m[ 3 ].onBeforeRender = () => { u.value = 1; }; return { ...b, frame( f ) { spin( f % 2 ? b.m : b.m.slice( 3 ) ); } }; },
	nodTypes( T ) { const { uniform, vec4, mat3 } = T.TSL, u = [ uniform( - 1, 'int' ), uniform( 7, 'uint' ), uniform( NaN ), uniform( - 0 ), uniform( true ), uniform( new T.Vector2( 1, 2 ) ), uniform( new T.Vector3( 1, 2, 3 ) ), uniform( new T.Vector4( 1, 2, 3, 4 ) ), uniform( new T.Matrix3() ), uniform( new T.Matrix4() ) ]; void mat3; const v = vec4( u[ 0 ].toFloat(), u[ 1 ].toFloat(), u[ 2 ], u[ 3 ] ).add( vec4( u[ 5 ], u[ 4 ].toFloat(), 0 ) ).add( vec4( u[ 8 ].mul( u[ 6 ] ), 1 ) ).add( u[ 9 ].mul( u[ 7 ] ) ), m = nodeMat( T, v ), b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { if ( f !== 3 ) spin( b.m ); u[ f ].value = [ 5, 9, 1, 0, false, new T.Vector2( 3, 3 ) ][ f ]; u[ 6 ].value.y ++; u[ 7 ].value.w ++; u[ 8 ].value.elements[ 4 ] ++; u[ 9 ].value.elements[ 13 ] ++; } }; },
	nodCallbacks( T, { say } ) { // every kind of callback, and what it finds

		const { uniform, vec4, OnObjectUpdate, OnMaterialUpdate, OnFrameUpdate, OnBeforeObjectUpdate, OnAfterObjectUpdate, OnBeforeMaterialUpdate, modelWorldMatrix, modelNormalMatrix, Fn } = T.TSL;
		const at = k => ( { object, renderId, frameId } ) => { say( k, object?.name, renderId, frameId, nums( modelWorldMatrix.uniformNode?.value ), nums( modelNormalMatrix.value ) ); };
		const mat = i => { const m = new T.MeshStandardNodeMaterial(), u = uniform( 0 ).onObjectUpdate( ( { object } ) => { at( 'u' + i )( { object } ); return object.position.y; } ), v = uniform( 0 ).onRenderUpdate( f => { at( 'v' + i )( f ); } ), w = uniform( 0 ).onFrameUpdate( f => { at( 'w' + i )( f ); return i; } ); m.colorNode = Fn( () => { OnObjectUpdate( at( 'o' + i ) ); OnMaterialUpdate( at( 'm' + i ) ); OnFrameUpdate( at( 'f' + i ) ); OnBeforeObjectUpdate( at( 'bo' + i ) ); OnAfterObjectUpdate( at( 'ao' + i ) ); OnBeforeMaterialUpdate( at( 'bm' + i ) ); return vec4( u, v, w, 1 ); } )(); return m; };
		const mats = [ mat( 0 ), mat( 1 ) ], b = base( T, 5, { mat: i => mats[ i % 2 ] } ); return { ...b, frame( f ) { spin( f % 2 ? b.m : b.m.slice( 2 ) ); } };

	},
	nodMovesSelf( T ) { const { uniform, vec4, normalWorld } = T.TSL, mk = first => { const u = vec4( uniform( 0 ).onObjectUpdate( ( { object } ) => { object.rotation.y += 0.2; object.updateMatrixWorld(); return 1; } ) ), n = vec4( normalWorld, 1 ); return nodeMat( T, first ? u.add( n ) : n.add( u ), 'MeshBasicNodeMaterial' ); }, b = base( T, 6, { mat: i => mk( i % 2 ) } ); return { ...b, frame( f ) { if ( f % 2 ) spin( b.m ); } }; }, // before the normal matrix, or after it
	nodMovesOther( T ) { const { uniform, vec4 } = T.TSL; let b; const m = nodeMat( T, vec4( uniform( 0 ).onObjectUpdate( ( { object } ) => { const i = b.m.indexOf( object ), o = b.m[ ( i + 1 ) % 6 ]; o.position.y += 0.1; o.updateMatrixWorld(); return i; } ) ) ); b = base( T, 6, { mat: i => i % 3 === 2 ? new T.MeshStandardMaterial() : m } ); return { ...b, frame() { spin( b.m ); } }; },
	nodRenderMoves( T ) { const { uniform, vec4 } = T.TSL; let b; const m = i => nodeMat( T, vec4( uniform( 0 ).onRenderUpdate( () => { if ( ! b ) return; const o = b.m[ i ]; o.rotation.z += 0.1; o.updateMatrixWorld(); return i; } ) ) ), s = m( 2 ); b = base( T, 6, { mat: i => i < 4 ? m( i ) : s } ); return { ...b, frame() { spin( b.m ); } }; },
	nodHolds( T, { say } ) { const { uniform, vec4 } = T.TSL, w = new Set(), m = nodeMat( T, vec4( uniform( 0 ).onObjectUpdate( ( { object } ) => { if ( object.name === 'm2' ) { w.add( object.matrixWorld ); object.matrixWorld.elements[ 12 ] += 0.1; } return 1; } ) ) ), b = base( T, 5, { mat: () => m } ); return { ...b, frame() { spin( b.m ); }, after() { for ( const x of w ) say( x ); } }; },
	nodReplaces( T ) { const { uniform, vec4 } = T.TSL, own = new T.Matrix4().makeRotationX( 1 ), m = nodeMat( T, vec4( uniform( 0 ).onObjectUpdate( ( { object, frameId } ) => { if ( object.name === 'm2' && frameId > 3 ) { object.matrixAutoUpdate = object.matrixWorldAutoUpdate = false; object.matrixWorld = own; } return 1; } ) ) ), b = base( T, 5, { mat: () => m } ); return { ...b, frame() { spin( b.m ); own.elements[ 13 ] += 0.1; } }; },
	nodWritesShared( T ) { const { uniform, vec4, modelNormalMatrix, modelWorldMatrix, normalWorld } = T.TSL, mine = new T.Matrix4().makeTranslation( 1, 2, 3 ), m = nodeMat( T, vec4( normalWorld, 1 ).add( vec4( uniform( 0 ).onObjectUpdate( ( { object } ) => { if ( object.name === 'm1' ) modelNormalMatrix.value.elements[ 0 ] = 7; if ( object.name === 'm3' ) modelWorldMatrix.uniformNode.value = mine; return 1; } ) ) ), 'MeshBasicNodeMaterial' ), b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { if ( f !== 3 ) spin( b.m ); } }; },
	nodNested( T, { renderer } ) { const { uniform, vec4 } = T.TSL; let b, inside = false; const rt = new T.RenderTarget( 32, 32 ), m = nodeMat( T, vec4( uniform( 0 ).onObjectUpdate( ( { object } ) => { if ( b && ! inside && object.name === 'm2' ) { inside = true; spin( b.m ); const was = renderer.getRenderTarget(); if ( b.f % 2 ) renderer.setRenderTarget( rt ); renderer.render( b.scene, b.camera ); renderer.setRenderTarget( was ); inside = false; } return 1; } ) ) ); b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { b.f = f; spin( b.m ); } }; }, // the same render object drawn inside its own turn
	nodNestedOnce( T, { renderer } ) { const { uniform, vec4, normalWorld, positionLocal } = T.TSL; let b, inside = false; const rt = new T.RenderTarget( 32, 32 ), mk = first => { const u = vec4( uniform( 0 ).onRenderUpdate( () => { if ( b && ! inside ) { inside = true; const was = renderer.getRenderTarget(); renderer.setRenderTarget( rt ); renderer.render( b.scene, b.camera ); renderer.setRenderTarget( was ); inside = false; } return 1; } ) ), n = vec4( normalWorld, 1 ); const m = nodeMat( T, n, 'MeshBasicNodeMaterial' ); if ( first ) m.positionNode = positionLocal.mul( u.x ); else m.colorNode = n.add( u ); return m; }, k = [ mk( true ), mk( false ) ]; b = base( T, 6, { mat: i => i === 5 ? new T.MeshStandardMaterial() : k[ i % 2 ] } ); return { ...b, frame( f ) { spin( b.m ); b.m.forEach( ( o, i ) => { o.rotation.y += i / 9; } ); if ( f === 3 ) b.m[ 5 ].material = k[ 0 ]; } }; }, // the updates after it find another object in the frame
	nodTextures( T ) { const { texture, uv, vec4 } = T.TSL, t = [ tex( T, 1 ), tex( T, 90 ) ], n = texture( t[ 0 ] ), m = nodeMat( T, n.add( texture( t[ 1 ], uv().mul( 2 ) ) ).add( vec4( 0 ) ) ), b = base( T, 7, { mat: () => m } ); b.m[ 3 ].onBeforeRender = () => { if ( b.f === 4 ) n.value = t[ 0 ]; if ( b.f === 5 ) t[ 1 ].needsUpdate = true; }; return { ...b, frame( f ) { b.f = f; spin( b.m ); if ( f === 2 ) t[ 0 ].offset.x = 0.5; if ( f === 3 ) n.value = t[ 1 ]; if ( f === 5 ) t[ 0 ].dispose(); } }; },
	nodResized( T ) { const { texture, vec4, uniform } = T.TSL, t = tex( T, 1 ), m = nodeMat( T, texture( t ).add( vec4( uniform( 0 ) ) ) ), b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { spin( b.m ); if ( f === 3 ) { t.image = { data: new Uint8Array( 64 ).fill( 7 ), width: 4, height: 4 }; t.needsUpdate = true; } } }; }, // its GPU texture is another from here
	nodRenderer( T, { renderer } ) { const { rendererReference, toneMappingExposure, vec4 } = T.TSL, m = nodeMat( T, vec4( toneMappingExposure ).add( vec4( rendererReference( 'mine', 'float' ) ) ) ); renderer.mine = 1; const b = base( T, 5, { mat: () => m } ); b.m[ 2 ].onBeforeRender = () => { renderer.mine ++; }; return { ...b, frame( f ) { spin( b.m ); renderer.toneMappingExposure = f; } }; },
	nodMaps( T ) { const { vec4, uniform, materialColor } = T.TSL, t = [ tex( T, 1 ), tex( T, 90 ) ], m = i => { const x = nodeMat( T, null ); x.map = t[ i % 2 ]; x.emissiveNode = vec4( uniform( 0.1 ) ).xyz.mul( materialColor.xyz ); return x; }, s = m( 0 ), b = base( T, 7, { mat: i => i < 5 ? s : m( i ) } ); b.m[ 2 ].onBeforeRender = () => { if ( b.f > 3 ) { s.map = t[ b.f % 2 ]; s.color.r = b.f / 9; } }; return { ...b, frame( f ) { b.f = f; spin( b.m ); if ( f === 2 ) { s.map = t[ 1 ]; s.roughness = 0.2; } if ( f === 3 ) t[ 1 ].repeat.x = 3; } }; },
	nodReferences( T ) { const { reference, materialReference, vec4, userData } = T.TSL, far = { v: 1, deep: { c: new T.Color( 1, 1, 0 ) } }, m = nodeMat( T, vec4( reference( 'v', 'float', far ), reference( 'userData.k', 'float' ), materialReference( 'mine', 'float' ), 1 ).add( vec4( reference( 'deep.c', 'color', far ), 1 ) ).add( vec4( userData( 'k', 'float' ) ) ) ); m.mine = 0.3; const b = base( T, 6, { mat: () => m } ); b.m.forEach( ( o, i ) => { o.userData.k = i; } ); b.m[ 3 ].onBeforeRender = () => { far.v ++; b.m[ 4 ].userData.k = 9; m.mine += 0.1; }; return { ...b, frame( f ) { spin( b.m ); if ( f === 2 ) far.deep.c.r = 0; if ( f === 3 ) b.m[ 1 ].userData.k = 5; } }; },
	nodGetter( T ) { const { reference, vec4 } = T.TSL; let b; const far = { get v() { if ( b ) { b.m[ 2 ].rotation.x += 0.1; b.m[ 2 ].updateMatrixWorld(); } return 1; } }, m = nodeMat( T, vec4( reference( 'v', 'float', far ) ) ); b = base( T, 5, { mat: () => m } ); return { ...b, frame() { spin( b.m ); } }; },
	nodOthers( T ) { const { objectWorldMatrix, objectPosition, objectScale, vec4 } = T.TSL, b = base( T, 6 ), a = b.m[ 1 ], m = nodeMat( T, objectWorldMatrix( a ).mul( vec4( 1 ) ).add( vec4( objectPosition( a ).add( objectScale( b.m[ 0 ] ) ), 1 ) ) ); for ( const o of b.m.slice( 2 ) ) o.material = m; b.m[ 4 ].onBeforeRender = () => { a.position.y += 0.2; a.updateMatrixWorld(); }; return { ...b, frame( f ) { spin( f % 2 ? b.m : b.m.slice( 3 ) ); } }; },
	nodModel( T ) { const { modelPosition, modelScale, modelViewPosition, modelDirection, modelWorldMatrixInverse, vec4 } = T.TSL, m = nodeMat( T, vec4( modelPosition.add( modelScale ).add( modelViewPosition ).add( modelDirection ), 1 ).add( modelWorldMatrixInverse.mul( vec4( 1 ) ) ) ), b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { if ( f !== 3 ) spin( b.m ); b.m[ 1 ].scale.x = f + 1; } }; },
	nodArrays( T ) { const { uniformArray, vec4, uniform } = T.TSL, a = uniformArray( [ 1, 2, 3 ].map( x => new T.Vector4( x, - x, 0, 1 ) ) ), m = nodeMat( T, a.element( 1 ).add( vec4( uniform( 1 ) ) ) ), b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { spin( b.m ); a.array[ 1 ].x = f; } }; },
	nodStorage( T ) { const { storage, instanceIndex, vec4, uniform } = T.TSL, at = new T.StorageBufferAttribute( new Float32Array( 16 ), 4 ), s = storage( at, 'vec4', 4 ).toReadOnly(), m = nodeMat( T, s.element( instanceIndex ).add( vec4( uniform( 1 ) ) ) ), b = base( T, 5, { mat: () => m } ); b.m[ 2 ].onBeforeRender = () => { if ( b.f === 4 ) { at.array[ 0 ] = 3; at.needsUpdate = true; } }; return { ...b, frame( f ) { b.f = f; spin( b.m ); if ( f === 2 ) { at.array[ 1 ] = 3; at.needsUpdate = true; } } }; },
	nodKinds( T ) { // sprites, instances, points and lines with nodes

		const { uniform, vec4 } = T.TSL, b = base( T, 3 ), c = () => vec4( uniform( 0.4 ) ), i = new T.InstancedMesh( b.geo, nodeMat( T, c() ), 3 ), s = [ 0, 1, 2 ].map( () => new T.Sprite( new T.SpriteNodeMaterial() ) ), p = new T.Points( b.geo, nodeMat( T, c(), 'PointsNodeMaterial' ) ), l = new T.Line( b.geo, nodeMat( T, c(), 'LineBasicNodeMaterial' ) );
		s[ 0 ].material.colorNode = c(); s[ 1 ].material = s[ 2 ].material = nodeMat( T, c(), 'SpriteNodeMaterial' ); b.scene.add( i, ...s, p, l ); return { ...b, frame( f ) { spin( [ i, ...s, p, l ] ); i.setMatrixAt( f % 3, new T.Matrix4().makeTranslation( f, 0, 0 ) ); i.instanceMatrix.needsUpdate = f % 2 === 0; s[ 1 ].center.x = f / 9; if ( f === 3 ) i.count = 2; } };

	},
	nodGroups( T ) { const { uniform, vec4, renderGroup, frameGroup, uniformGroup, sharedUniformGroup } = T.TSL, g = uniformGroup( 'mine' ), h = sharedUniformGroup( 'ours' ), u = [ uniform( 1 ).setGroup( renderGroup ), uniform( 2 ).setGroup( frameGroup ), uniform( 3 ).setGroup( g ), uniform( 4 ).setGroup( h ) ], m = nodeMat( T, vec4( ...u ) ), b = base( T, 5, { mat: () => m } ); b.m[ 2 ].onBeforeRender = () => { for ( const x of u ) x.value += 0.5; if ( b.f === 3 ) g.needsUpdate = h.needsUpdate = true; }; return { ...b, frame( f ) { b.f = f; spin( b.m ); if ( f === 4 ) renderGroup.needsUpdate = g.needsUpdate = true; } }; },
	nodTaken( T ) { const { uniform, vec4, modelNormalMatrix, modelWorldMatrix } = T.TSL, v = uniform( 1 ).onRenderUpdate( () => 2 ), m = nodeMat( T, vec4( v ) ), b = base( T, 5, { mat: () => m } ), was = [ modelNormalMatrix.update, modelNormalMatrix.updateType ], mine = new T.Matrix3().set( 1, 2, 3, 4, 5, 6, 7, 8, 9 ); let k = 0; return { ...b, frame( f ) { spin( b.m ); if ( f === 2 ) v.onObjectUpdate( () => k ++ ); if ( f === 3 ) modelNormalMatrix.onObjectUpdate( () => { mine.elements[ 0 ] ++; return mine; } ); if ( f === 5 ) modelWorldMatrix.update = function () { this.uniformNode.value = new T.Matrix4().makeTranslation( 1, 1, 1 ); }; }, end() { [ modelNormalMatrix.update, modelNormalMatrix.updateType ] = was; delete modelWorldMatrix.update; } }; }, // user code puts other updates into nodes that are built
	nodAttributes( T ) { const { attribute, vec4, uniform, positionLocal } = T.TSL, m = nodeMat( T, vec4( attribute( 'uv', 'vec2' ), uniform( 0 ), 1 ) ); m.positionNode = positionLocal.mul( uniform( 1.1 ) ); const b = base( T, 7, { mat: () => m } ); b.m[ 2 ].onBeforeRender = () => { if ( b.f === 2 ) b.geo.attributes.position.needsUpdate = true; if ( b.f === 3 ) b.geo.setAttribute( 'uv', b.geo.attributes.uv.clone() ); if ( b.f === 4 ) b.geo.setDrawRange( 0, 6 ); }; b.m[ 5 ].onAfterRender = () => { if ( b.f === 4 ) b.geo.attributes.normal.needsUpdate = true; }; return { ...b, frame( f ) { b.f = f; spin( b.m ); if ( f === 1 ) b.geo.attributes.uv.needsUpdate = true; if ( f === 5 ) b.m[ 1 ].geometry = new T.SphereGeometry( 1, 5, 4 ); } }; },
	nodSides( T ) { const { uniform, vec4 } = T.TSL, m = nodeMat( T, vec4( uniform( 0.5 ) ) ); m.transparent = true; m.side = T.DoubleSide; const b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { spin( b.m ); if ( f % 2 ) for ( const o of b.m ) o.scale.x *= - 1; if ( f === 4 ) m.side = T.FrontSide; } }; },
	nodShadows( T ) { const { uniform, vec4, positionLocal } = T.TSL, u = uniform( 0.5 ), m = nodeMat( T, vec4( u ) ); m.positionNode = positionLocal.mul( u ); const b = base( T, 6, { shadow: true, mat: i => i < 4 ? m : new T.MeshStandardMaterial() } ); return { ...b, frame( f ) { spin( b.m ); u.value = 1 + f / 10; b.m[ 1 ].receiveShadow = f % 2 === 0; } }; },
	nodShadowSees( T, { say } ) { const { uniform, vec4, modelWorldMatrix, modelNormalMatrix } = T.TSL, m = nodeMat( T, vec4( uniform( 1 ) ) ), b = base( T, 8, { shadow: true, mat: i => i % 3 ? m : new T.MeshStandardMaterial() } ); b.m.forEach( ( o, i ) => { o.renderOrder = i; } ); const at = k => () => say( k, nums( modelWorldMatrix.uniformNode?.value ), nums( modelNormalMatrix.value ) ); let f = 0; b.m[ 5 ].onBeforeShadow = at( 'before' ); b.m[ 5 ].onAfterShadow = at( 'after' ); b.m[ 7 ].onBeforeShadow = () => { if ( f > 2 ) at( 'last' )(); }; b.m[ 1 ].onBeforeRender = at( 'render' ); return { ...b, frame( g ) { f = g; spin( g % 2 ? b.m : b.m.slice( 5 ) ); } }; }, // what the shared nodes show in the middle of a shadow map
	nodRead( T, { renderer, say } ) { const { uniform, vec4 } = T.TSL, u = uniform( 1 ), m = nodeMat( T, vec4( u ) ), b = base( T, 5, { mat: () => m } ), seen = blocks( renderer ); b.m[ 4 ].onBeforeRender = () => { const x = seen.get( b.m[ 1 ] ); if ( x ) say( Array.from( x.buffer ), Array.from( x.values, Math.fround ) ); }; return { ...b, frame( f ) { spin( b.m ); u.value = f; }, after( f ) { say( Array.from( seen.get( b.m[ 3 ] )[ f % 2 ? 'values' : 'buffer' ], Math.fround ) ); } }; },
	nodThrows( T ) { const { uniform, vec4 } = T.TSL, u = uniform( new T.Vector3( 1, 2, 3 ) ), m = nodeMat( T, vec4( u, 1 ) ), b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { spin( b.m ); u.value = new T.Vector3( f, 1, 1 ); if ( f === 3 ) { let k = 0; Object.defineProperty( u.value, 'x', { get() { if ( ++ k === 7 ) throw new Error( 'mine' ); return k; } } ); } } }; }, // in the middle of an object's block
	nodThrowsBack( T ) { const { uniform, vec4, normalWorld } = T.TSL, u = [ uniform( new T.Vector3( 1, 2, 3 ) ), uniform( new T.Vector3( 1, 2, 3 ) ) ], m = nodeMat( T, vec4( u[ 0 ], uniform( 0 ).onObjectUpdate( () => 1 ) ) ); m.emissiveNode = normalWorld.mul( u[ 1 ] ); const b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { for ( const o of b.m ) { o.position.y = o.rotation.x = [ 0, 1, 2, 3, 2, 2 ][ f ]; } for ( const x of u ) { x.value = new T.Vector3( 1, 1, 1 ); if ( f === 3 && x === u[ 1 ] ) { let k = 0; Object.defineProperty( x.value, 'x', { get() { if ( ++ k === 5 ) throw new Error( 'mine' ); return 1; } } ); } } } }; }, // half written, and the object goes back to where it was
	nodSwitched( T ) { const { uniform, vec4 } = T.TSL, was = ( globalThis.__3RS ??= {} ).off ?? [], m = nodeMat( T, vec4( uniform( 1 ) ) ), b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { globalThis.__3RS.off = f === 2 ? [ ...was, 'record-nodes' ] : f === 3 ? [ ...was, 'record-nodes-quick' ] : was; spin( b.m ); }, end() { globalThis.__3RS.off = was; } }; },
	nodMixed( T ) { const { uniform, vec4 } = T.TSL, u = uniform( 0 ), n = nodeMat( T, vec4( u ) ), l = nodeMat( T, vec4( uniform( 0 ).onObjectUpdate( () => { s.roughness = ( u.value += 0.01 ) % 1; } ) ) ), s = new T.MeshStandardMaterial(), b = base( T, 9, { mat: i => [ s, n, l ][ i % 3 ] } ); return { ...b, frame() { spin( b.m ); } }; }, // one's callback changes the others' values
	nodStill( T ) { const { uniform, vec4 } = T.TSL, u = uniform( 1 ), m = nodeMat( T, vec4( u ) ), b = base( T, 5, { mat: () => m } ); return { ...b, frame( f ) { if ( f === 3 ) u.value = 3; if ( f === 4 ) b.m[ 1 ].position.y = 1; } }; },
	nodSpot( T ) { const { uniform, vec4 } = T.TSL, m = nodeMat( T, vec4( uniform( 1 ) ) ), b = base( T, 5, { shadow: true, mat: () => m } ), l = new T.SpotLight( 0xffffff, 9 ); l.position.set( 0, 0, 9 ); l.map = tex( T, 200 ); l.castShadow = true; b.scene.add( l ); return { ...b, frame( f ) { spin( b.m ); if ( f === 3 ) l.map = tex( T, 20 ); if ( f === 4 ) l.shadow.mapSize.set( 64, 64 ); l.intensity = f; } }; },
	nodGlass( T ) { const { uniform, vec4, viewportSharedTexture } = T.TSL, g = new T.MeshPhysicalNodeMaterial( { transmission: 1 } ), v = nodeMat( T, viewportSharedTexture().add( vec4( uniform( 0.1 ) ) ) ); v.transparent = true; g.colorNode = vec4( uniform( 0.7 ) ); const b = base( T, 6, { mat: i => [ g, v, new T.MeshStandardMaterial() ][ i % 3 ] } ); return { ...b, frame() { spin( b.m ); } }; },

};

// [ quick, quick and nodes, moved ]
export const nodeFloor = { nodShadowSees: [ 16, 24, 25 ], nodOwn: [ 20, 28, 24 ], nodShared: [ 20, 28, 20 ], nodUniformMid: [ 16, 32, 28 ], nodUniformThere: [ 12, 28, 19 ], nodTypes: [ 16, 24, 16 ], nodCallbacks: [ 0, 24, 16 ], nodMovesSelf: [ 0, 4, 0 ], nodMovesOther: [ 0, 20, 16 ], nodRenderMoves: [ 4, 12, 8 ], nodHolds: [ 0, 20, 16 ], nodReplaces: [ 0, 21, 17 ], nodWritesShared: [ 0, 16, 9 ], nodNested: [ 0, 36, 32 ], nodNestedOnce: [ 59, 132, 23 ], nodTextures: [ 8, 20, 16 ], nodResized: [ 12, 20, 16 ], nodRenderer: [ 12, 24, 20 ], nodMaps: [ 11, 23, 19 ], nodReferences: [ 16, 28, 24 ], nodGetter: [ 12, 20, 16 ], nodOthers: [ 8, 20, 18 ], nodModel: [ 16, 24, 16 ], nodArrays: [ 16, 24, 20 ], nodStorage: [ 12, 24, 20 ], nodKinds: [ 16, 28, 24 ], nodGroups: [ 0, 24, 20 ], nodTaken: [ 3, 11, 8 ], nodAttributes: [ 16, 32, 28 ], nodSides: [ 28, 36, 32 ], nodShadows: [ 5, 16, 16 ], nodRead: [ 12, 24, 20 ], nodThrows: [ 11, 16, 14 ], nodThrowsBack: [ 0, 14, 14 ], nodSwitched: [ 9, 14, 12 ], nodMixed: [ 0, 28, 24 ], nodStill: [ 16, 24, 0 ], nodSpot: [ 6, 13, 9 ], nodGlass: [ 0, 12, 12 ] };

export const nodeProgram = seed => ( T, { renderer, say } ) => {

	let s = ( seed * 3266489917 + 13 ) >>> 0 || 1;
	const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }, int = n => Math.floor( rnd() * n ), one = a => a[ int( a.length ) ];
	const N = T.TSL, { uniform, vec4, texture, reference, objectWorldMatrix, objectPosition, uniformArray, renderGroup, modelNormalMatrix } = N;
	const u = [ uniform( rnd() ), uniform( rnd() ), uniform( new T.Color( rnd(), 0, 1 ) ), uniform( new T.Vector3( 1, rnd(), 0 ) ), uniform( rnd() ).setGroup( renderGroup ) ], maps = [ tex( T, 1 ), tex( T, 80 ) ], tn = [ texture( maps[ 0 ] ), texture( maps[ 1 ] ) ], far = { v: 1 }, arr = uniformArray( [ new T.Vector4( 1, 2, 3, 4 ), new T.Vector4() ] );
	const held = [], rt = new T.RenderTarget( 40, 40 ), acts = []; let b = null, depth = 0, frame = 0, busy = false, calls = 0;
	const run = i => { if ( b === null || busy || acts[ i ] === undefined ) return; busy = true; try { acts[ i ](); } finally { busy = false; } }; // ( no callback inside a callback )
	const piece = () => {

		const k = int( 17 ), i = int( 6 );
		if ( k < 3 ) return vec4( one( u.slice( 0, 2 ) ) );
		if ( k === 3 ) return vec4( u[ 2 ], 1 );
		if ( k === 4 ) return vec4( u[ 3 ], 1 );
		if ( k === 5 ) return vec4( u[ 4 ] );
		if ( k < 8 ) return one( tn );
		if ( k === 8 ) return vec4( reference( 'v', 'float', far ) );
		if ( k === 9 ) return vec4( reference( 'position', 'vec3' ), 1 );
		if ( k === 10 ) return arr.element( 0 );
		if ( k === 11 ) return vec4( N.modelPosition.add( N.modelScale ), 1 );
		if ( k === 12 ) return vec4( N.normalWorld, 1 );
		if ( k === 13 ) return b === null ? vec4( 1 ) : vec4( objectPosition( b.m[ 0 ] ), 1 ).add( objectWorldMatrix( b.m[ 1 ] ).mul( vec4( 1 ) ) );
		if ( k === 14 ) return vec4( uniform( 0 ).onRenderUpdate( () => { run( i ); return i; } ) );
		if ( k === 15 ) return vec4( uniform( 0 ).onFrameUpdate( () => { run( i ); return i; } ) );
		return vec4( uniform( 0 ).onObjectUpdate( ( { object } ) => { if ( i === 0 ) say( 'at', object.name, nums( modelNormalMatrix.value ) ); run( i ); return i + object.renderOrder; } ) );

	};

	const mat = () => { const m = new T[ one( [ 'MeshBasicNodeMaterial', 'MeshStandardNodeMaterial', 'MeshStandardNodeMaterial', 'MeshLambertNodeMaterial' ] ) ]( { transparent: rnd() < 0.2, side: int( 3 ) } ); let c = piece(); for ( let i = int( 3 ); i > 0; i -- ) c = c.add( piece() ); m.colorNode = c; if ( rnd() < 0.2 ) m.positionNode = N.positionLocal.mul( u[ 0 ] ); if ( rnd() < 0.2 ) m.map = one( maps ); return m; };
	const plain = () => new T.MeshStandardMaterial( { color: int( 0xffffff ) } ), mats = Array.from( { length: 1 + int( 3 ) }, mat ); if ( rnd() < 0.5 ) mats.push( plain() );
	const made = base( T, 5 + int( 7 ), { shadow: rnd() < 0.25, mat: () => one( mats ) } ), { m, scene, geo } = made; b = made;
	const extra = mat(); // may name objects of the scene
	if ( rnd() < 0.4 ) one( m ).material = extra;
	if ( rnd() < 0.2 ) { const x = new T.InstancedMesh( geo, one( mats ), 2 ); x.name = 'inst'; scene.add( x ); m.push( x ); }
	if ( rnd() < 0.3 ) m[ 1 ].attach( m[ 3 ] );
	const seen = blocks( renderer );

	const act = () => {

		const k = int( 25 ), o = one( m ), v = rnd(), i = int( 3 ), a = one( mats ), x = one( u ), y = one( maps ), z = one( tn );
		return () => {

			if ( k < 3 ) { o.position.setComponent( i, v ); o.updateMatrixWorld( true ); }
			else if ( k === 3 ) { o.rotation.y += v; o.updateMatrixWorld( true ); }
			else if ( k === 4 ) o.scale.setComponent( i, v < 0.2 ? 0 : v - 0.5 );
			else if ( k < 8 ) { if ( x === u[ 2 ] ) x.value.g = v; else if ( x === u[ 3 ] ) { if ( v < 0.5 ) x.value.x = v; else x.value = new T.Vector3( v, i, 0 ); } else x.value = v; }
			else if ( k === 8 ) { const w = u[ 0 ].value; u[ 0 ].value = w === 1 ? 0.5 : 1; }
			else if ( k === 9 ) z.value = y;
			else if ( k === 10 ) y.needsUpdate = true;
			else if ( k === 11 ) y.offset.x = v;
			else if ( k === 12 ) { if ( v < 0.3 ) y.dispose(); }
			else if ( k === 13 ) far.v = v;
			else if ( k === 14 ) arr.array[ 0 ].x = v;
			else if ( k === 15 ) { if ( v < 0.4 ) held.push( o.matrixWorld ); else if ( held.length ) held[ held.length - 1 ].elements[ 12 + i ] += v; }
			else if ( k === 16 ) { if ( o.isInstancedMesh !== true ) o.material = a; }
			else if ( k === 17 ) { if ( v < 0.4 ) a.needsUpdate = true; else a.side = i; }
			else if ( k === 18 ) geo.attributes.position.needsUpdate = true;
			else if ( k === 19 ) { if ( a.color ) a.color.r = v; if ( a.roughness !== undefined ) a.roughness = v; }
			else if ( k === 20 ) { if ( depth === 0 && calls ++ < 6 ) { depth ++; const was = renderer.getRenderTarget(); if ( v < 0.6 ) renderer.setRenderTarget( rt ); try { renderer.render( scene, b.camera ); } finally { renderer.setRenderTarget( was ); depth --; } } }
			else if ( k === 21 ) { const q = seen.get( o ); if ( q !== undefined ) say( Array.from( v < 0.5 ? q.values : q.buffer, Math.fround ) ); }
			else if ( k === 22 ) { if ( v < 0.3 ) modelNormalMatrix.value.elements[ i ] = v; }
			else if ( k === 23 ) o.receiveShadow = ! o.receiveShadow;
			else o.visible = ! o.visible;

		};

	};

	const loud = rnd() < 0.6; if ( loud ) for ( let i = 0; i < 6; i ++ ) if ( rnd() < 0.5 ) { const f = act(), when = int( 9 ); acts[ i ] = () => { if ( when > 5 || when === frame ) f(); }; }
	if ( rnd() < 0.5 ) for ( let i = int( 3 ); i > 0; i -- ) { const f = act(), when = 1 + int( 8 ), o = one( m ); o[ rnd() < 0.7 ? 'onBeforeRender' : 'onAfterRender' ] = () => { if ( depth === 0 && ( when > 5 || when === frame ) ) f(); }; }
	const part = 0.3 + 0.7 * rnd();

	return { ...made, frame( f ) { frame = f; for ( const o of m ) if ( rnd() < part ) { o.position.y += rnd() - 0.5; o.rotation.x += rnd(); if ( rnd() < 0.05 ) o.scale.z *= - 1; } for ( let i = rnd() < 0.4 ? 0 : int( 4 ); i > 0; i -- ) act()(); }, after() { for ( const x of held ) say( x ); } };

};

nodeCases.nodRandom115 = nodeProgram( 115 ); // a render inside a callback leaves its last object in the frame, for the updates that come after it
nodeCases.nodRenderInOnce = nodeProgram( 849422 ); // found by the long runs: a once-a-render callback renders; those that had run before it run again at the next object
