// Draw records ( 3rs/WEBGPU-SEAM.md ): objects that move, and everything else that can change with them, before the frame and in the middle of it.
// For run.mjs. `floor`: how many moved objects the kernel must have answered for in a case, so that a case cannot pass by declining.
import { base } from './cases.mjs';

const tex = ( T, c = 9 ) => { const t = new T.DataTexture( new Uint8Array( 16 ).fill( c ), 2, 2 ); t.needsUpdate = true; return t; };
const std = T => i => new T.MeshStandardMaterial( { color: 0x112233 * ( i + 1 ) } );
const spin = m => { for ( const o of m ) { o.rotation.x += 0.1; o.position.y += 0.05; } };

// the uniform block of each object, from the renderer
const blocks = renderer => { const seen = new Map(), { backend } = renderer, draw = backend.draw; backend.draw = function ( r, i ) { for ( const g of r.getBindings() ) for ( const b of g.bindings ) if ( b.isNodeUniformsGroup && ! b.groupNode.shared ) seen.set( r.object, b ); return draw.call( this, r, i ); }; return seen; };

export const recordCases = {

	recOwn( T ) { const b = base( T, 6, { mat: std( T ) } ); return { ...b, frame() { spin( b.m ); } }; },
	recShared( T ) { const m = new T.MeshPhongMaterial(), b = base( T, 6, { shadow: true, mat: () => m } ); return { ...b, frame( f ) { spin( f % 2 ? b.m : b.m.slice( 2, 4 ) ); } }; },
	recSlides( T ) { const b = base( T, 6 ); return { ...b, frame( f ) { for ( const o of b.m ) o.position.y += 0.1; if ( f === 3 ) b.m[ 2 ].rotation.y = 1; } }; }, // the normal matrix stays
	recShapes( T ) { const b = base( T, 6 ), k = [ [ - 1, 1, 1 ], [ 1, 0, 1 ], [ 0, 0, 0 ], [ 1e-20, 1, 1 ], [ 2, - 3, - 1 ], [ 1e20, 1e20, 1 ] ]; for ( const o of b.m ) o.frustumCulled = false; return { ...b, frame( f ) { b.m.forEach( ( o, i ) => o.scale.fromArray( k[ ( i + f ) % 6 ] ) ); b.m[ 3 ].rotation.z = f; b.m[ 1 ].matrixAutoUpdate = false; b.m[ 1 ].matrix.set( 1, f, 0, 0, 0, 1, f, 0, 0, 0, 1, 0, 0, 0, 0, 1 ); b.m[ 1 ].matrixWorldNeedsUpdate = true; } }; },
	recThere( T ) { const b = base( T, 4, { mat: std( T ) } ); return { ...b, frame( f ) { for ( const o of b.m ) { o.position.y = f % 2; o.updateMatrixWorld( true ); if ( f % 3 ) o.position.y = 0; } } }; },
	recMaps( T ) { const t = tex( T ), n = tex( T, 77 ), b = base( T, 6, { mat: i => new T.MeshStandardMaterial( i % 2 ? { map: t } : { map: t, normalMap: n } ) } ); return { ...b, frame( f ) { spin( b.m ); if ( f === 2 ) t.offset.x = 0.5; if ( f === 3 ) { t.repeat.y = 2; n.needsUpdate = true; } if ( f === 4 ) b.m[ 1 ].material.map = n; if ( f === 5 ) t.dispose(); } }; },
	recMaterials( T ) { const b = base( T, 7, { mat: i => new T[ [ 'MeshBasicMaterial', 'MeshLambertMaterial', 'MeshPhongMaterial', 'MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshNormalMaterial', 'MeshToonMaterial' ][ i ] ]() } ); return { ...b, frame( f ) { spin( b.m ); b.m[ f ].material.opacity = 0.5; if ( f === 3 ) b.m[ 1 ].material.color.set( 0xff ); } }; },
	recLines( T ) { const b = base( T, 3 ), l = new T.Line( b.geo, new T.LineBasicMaterial() ), p = new T.Points( b.geo, new T.PointsMaterial() ), s = new T.LineSegments( b.geo, new T.LineBasicMaterial( { color: 5 } ) ); b.scene.add( l, p, s ); return { ...b, frame() { spin( [ l, p, s ] ); } }; },
	// a fog node's once-a-render callback runs at the first object with fog, and writes into a material without it, of which objects before and after it are drawn
	recFogRuns( T ) { const { uniform, color, fog } = T.TSL, a = new T.MeshBasicMaterial( { fog: false } ), k = new T.MeshStandardMaterial(), b = base( T, 8, { mat: i => i === 4 ? k : a } ); let f = 0; b.m.forEach( ( o, i ) => { o.renderOrder = i; } ); b.scene.fogNode = fog( color( 0x112233 ), uniform( 0.1 ).onRenderUpdate( () => { if ( f > 2 ) a.color.setRGB( f / 8, 0, 1 ); return 0.1; } ) ); return { ...b, frame( i ) { f = i; spin( b.m ); } }; },
	recMidFrame( T ) { const m = new T.MeshStandardMaterial(), b = base( T, 7, { mat: () => m } ), at = f => { b.m[ 3 ].onBeforeRender = f; }; return { ...b, frame( f ) { spin( b.m ); m.color.set( 0x808080 ); at( f === 2 ? () => m.color.set( 0xff0000 ) : f === 3 ? () => { m.roughness = 0.1; } : () => {} ); if ( f === 4 ) b.m[ 4 ].onAfterRender = () => m.color.set( 0xff ); } }; },
	recMidGeometry( T ) { const b = base( T, 6, { mat: std( T ) } ); b.m[ 2 ].onBeforeRender = () => { if ( b.f === 3 ) b.geo.attributes.position.needsUpdate = true; if ( b.f === 4 ) b.geo.setDrawRange( 0, 6 ); }; return { ...b, frame( f ) { b.f = f; spin( b.m ); if ( f === 2 ) b.geo.attributes.normal.needsUpdate = true; if ( f === 5 ) b.m[ 1 ].geometry = new T.SphereGeometry( 1, 5, 4 ); } }; },
	recThereAndBack( T ) { const m = new T.MeshStandardMaterial(), b = base( T, 6, { mat: () => m } ); b.m[ 1 ].onBeforeRender = () => { if ( b.f > 1 ) m.metalness = 0.7; }; b.m[ 3 ].onBeforeRender = () => { m.metalness = 0; }; return { ...b, frame( f ) { b.f = f; spin( f % 2 ? b.m : b.m.slice( 3 ) ); } }; },
	recMovesAtTurn( T ) { const b = base( T, 6, { mat: std( T ) } ); b.m[ 1 ].onBeforeRender = () => { for ( const o of b.m ) { o.position.y += 0.1; o.updateMatrixWorld(); } }; return { ...b, frame() { spin( b.m ); } }; },
	recNested( T, { renderer } ) { const b = base( T, 6, { mat: std( T ) } ), rt = new T.RenderTarget( 32, 32 ), c = b.camera.clone(); let inside = false; b.m[ 2 ].onBeforeRender = () => { if ( inside ) return; inside = true; spin( b.m ); const was = renderer.getRenderTarget(); renderer.setRenderTarget( rt ); renderer.render( b.scene, c ); renderer.setRenderTarget( was ); inside = false; }; return { ...b, frame() { spin( b.m ); } }; },
	recTwoScenes( T, { renderer } ) { const b = base( T, 4 ), d = base( T, 4, { mat: () => b.m[ 0 ].material } ), rt = new T.RenderTarget( 32, 32 ); return { ...b, frame( f ) { spin( b.m ); spin( d.m ); renderer.setRenderTarget( rt ); renderer.render( d.scene, d.camera ); if ( f % 2 ) d.scene.add( b.m[ 1 ] ); else b.scene.add( b.m[ 1 ] ); renderer.setRenderTarget( null ); } }; },
	recHeldLater( T, { say } ) { const b = base( T, 5 ), w = []; return { ...b, frame( f ) { spin( b.m ); if ( f === 3 ) w.push( b.m[ 1 ].matrixWorld ); if ( f > 3 ) w[ 0 ].elements[ 13 ] += 1; }, after() { w.forEach( x => say( x ) ); } }; },
	recBackHeld( T ) { const b = base( T, 4, { mat: std( T ) } ); return { ...b, frame( f ) { for ( const o of b.m ) { o.position.y = f === 2 ? 1 : 0; if ( f === 3 ) void o.matrixWorld; } } }; }, // back where three last saw it, and the kernel is not asked
	recEnvironment( T ) { const b = base( T, 5, { mat: std( T ) } ), t = tex( T, 128 ), e = new T.Texture(); t.mapping = T.EquirectangularReflectionMapping; b.scene.environment = t; void e; return { ...b, frame( f ) { spin( b.m ); if ( f === 2 ) b.scene.environmentIntensity = 0.5; if ( f === 3 ) b.scene.environmentRotation.y = 1; if ( f === 5 ) b.scene.environment = null; } }; },
	recSides( T ) { const b = base( T, 6, { mat: i => new T.MeshStandardMaterial( { transparent: i % 2 === 0, side: [ T.DoubleSide, T.BackSide, T.FrontSide ][ i % 3 ] } ) } ); return { ...b, frame( f ) { spin( b.m ); if ( f % 2 ) for ( const o of b.m ) o.scale.x *= - 1; if ( f === 3 ) b.m[ 0 ].material.side = T.FrontSide; } }; },
	recRead( T, { renderer, say } ) { const b = base( T, 5, { mat: std( T ) } ), seen = blocks( renderer ); return { ...b, frame() { spin( b.m ); }, after( f ) { if ( f > 1 ) { const x = seen.get( b.m[ f - 1 ] ); say( Array.from( f % 2 ? x.values : x.buffer, v => Math.fround( v ) ) ); } } }; }, // the block as user code finds it
	recReadInside( T, { renderer, say } ) { const b = base( T, 5, { mat: std( T ) } ), seen = blocks( renderer ); b.m[ 4 ].onBeforeRender = () => { const x = seen.get( b.m[ 1 ] ); if ( x ) say( Array.from( x.buffer ), Array.from( x.values, Math.fround ) ); }; return { ...b, frame() { spin( b.m ); } }; },
	recWritten( T, { renderer } ) { const b = base( T, 5, { mat: std( T ) } ), seen = blocks( renderer ); return { ...b, frame( f ) { if ( f !== 4 ) spin( b.m ); }, after( f ) { if ( f === 3 ) { const x = seen.get( b.m[ 1 ] ); x.buffer[ 1 ] = 7; renderer.backend.updateBinding( x ); } } }; },
	recGone( T ) { const b = base( T, 70, { mat: std( T ) } ); b.camera.position.z = 90; return { ...b, frame( f ) { spin( b.m ); if ( f === 2 ) for ( const o of b.m.splice( 3, 40 ) ) { b.scene.remove( o ); o.material.dispose(); } if ( f === 3 ) for ( let i = 0; i < 50; i ++ ) { const o = new T.Mesh( b.geo, new T.MeshStandardMaterial( { color: i } ) ); o.position.x = i - 25; b.scene.add( o ); b.m.push( o ); } if ( f === 4 ) b.geo.dispose(); } }; },
	recGrows( T ) { const b = base( T, 5, { mat: std( T ) } ), more = []; return { ...b, frame( f ) { spin( b.m ); if ( f > 1 ) for ( let i = 0; i < 3000; i ++ ) more.push( new T.Object3D() ); } }; }, // the slab's memory grows in between
	recSwitched( T ) { const was = ( globalThis.__3RS ??= {} ).off ?? [], b = base( T, 5, { mat: std( T ) } ); return { ...b, frame( f ) { globalThis.__3RS.off = f === 3 ? [ 'record' ] : was; spin( b.m ); } , end() { globalThis.__3RS.off = was; } }; },
	recOwnRenderObject( T, { renderer } ) { const b = base( T, 5, { mat: std( T ) } ); return { ...b, frame( f ) { spin( b.m ); renderer.setRenderObjectFunction( f === 3 ? ( o, s, c, g, m, ...r ) => { if ( m.color ) m.color.r = 0.3; o.position.y += 0.1; o.updateMatrixWorld(); renderer.renderObject( o, s, c, g, m, ...r ); } : null ); } }; },
	recOverride( T ) { const b = base( T, 5, { mat: std( T ) } ), o = new T.MeshNormalMaterial(); return { ...b, frame( f ) { spin( b.m ); b.scene.overrideMaterial = f % 3 ? o : null; b.m[ 1 ].material.alphaTest = f * 0.1; } }; },
	recBecomes( T ) { const b = base( T, 6 ); return { ...b, frame( f ) { spin( b.m ); if ( f === 2 ) b.m[ 1 ].material = new T.MeshBasicMaterial(); if ( f === 3 ) { b.m[ 2 ].material.map = tex( T ); b.m[ 2 ].material.needsUpdate = true; } if ( f === 4 ) b.scene.fog = new T.Fog( 1, 1, 50 ); } }; },
	recLight( T ) { const b = base( T, 5, { mat: std( T ), shadow: true } ), p = new T.PointLight( 0xff, 3 ); return { ...b, frame( f ) { spin( b.m ); b.light.position.x += 1; b.light.intensity = f; if ( f === 3 ) b.scene.add( p ); b.m[ 1 ].receiveShadow = f % 2 === 0; } }; },

	recMidShared( T ) { const b = base( T, 7, { mat: std( T ) } ); b.scene.fog = new T.Fog( 0x112233, 1, 40 ); b.m[ 3 ].onBeforeRender = () => { b.scene.fog.color.r += 0.1; b.scene.fog.far -= 1; b.light.color.g -= 0.1; b.light.position.x += 1; b.light.updateMatrixWorld(); b.camera.position.x += 0.1; b.camera.updateMatrixWorld(); }; return { ...b, frame() { spin( b.m ); } }; },
	recLoud( T ) { const { uniform, vec4 } = T.TSL, m = new T.MeshStandardMaterial(), b = base( T, 7, { mat: () => m } ), n = new T.MeshBasicNodeMaterial(); let k = 0; n.colorNode = vec4( uniform( 0 ).onObjectUpdate( () => { m.roughness = ( k ++ % 10 ) / 10; b.geo.attributes.normal.needsUpdate = true; return k; } ) ); b.m[ 3 ].material = n; return { ...b, frame() { spin( b.m ); } }; }, // a node's own update changes the others' material
	recEnvironmentSize( T ) { const b = base( T, 5, { mat: std( T ) } ), t = tex( T, 128 ); t.mapping = T.EquirectangularReflectionMapping; b.scene.environment = t; return { ...b, frame( f ) { spin( b.m ); if ( f === 3 ) { t.image = { data: new Uint8Array( 256 * 128 * 4 ).fill( 9 ), width: 256, height: 128 }; t.needsUpdate = t.needsPMREMUpdate = true; } } }; },
	recCallOnce( T ) { const b = base( T, 6, { mat: std( T ) } ); b.m[ 0 ].geometry = new T.SphereGeometry( 0.5, 5, 4 ); b.m[ 2 ].onAfterRender = () => { if ( b.f > 1 ) b.geo.attributes.position.needsUpdate = true; }; return { ...b, frame( f ) { b.f = f; spin( b.m ); } }; }, // three has looked at the attribute in this call: it goes up in the next
	recStale( T ) { const m = new T.MeshStandardMaterial( { opacity: 1 } ), b = base( T, 6, { mat: () => m } ); b.m[ 2 ].onAfterRender = () => { m.opacity = m.opacity === 1 ? 0.5 : 1; }; return { ...b, frame( f ) { spin( f % 2 ? b.m.slice( 0, 4 ) : b.m.slice( 3 ) ); if ( f > 2 ) m.opacity = m.opacity === 1 ? 0.5 : 1; } }; }, // three's notes and the blocks fall apart: so must ours

	recNodeTaken( T ) { const { modelNormalMatrix } = T.TSL, b = base( T, 5, { mat: std( T ) } ), was = [ modelNormalMatrix.update, modelNormalMatrix.updateType ], mine = new T.Matrix3().set( 1, 2, 3, 4, 5, 6, 7, 8, 9 ); return { ...b, frame( f ) { spin( b.m ); if ( f === 3 ) modelNormalMatrix.onObjectUpdate( () => { mine.elements[ 0 ] ++; return mine; } ); }, end() { [ modelNormalMatrix.update, modelNormalMatrix.updateType ] = was; } }; }, // user code puts its own update into a node all materials share

	recGlass( T, { renderer } ) { const b = base( T, 6, { mat: i => i < 3 ? new T.MeshPhysicalMaterial( { transmission: 1, thickness: 0.5, color: i } ) : std( T )( i ) } ); return { ...b, frame( f ) { spin( b.m ); if ( f === 2 ) renderer.setSize( 200, 100, false ); if ( f === 4 ) b.m[ 0 ].material.transmission = 0.5; } }; },
	recGlassTarget( T, { renderer } ) { const b = base( T, 5, { mat: i => new T.MeshPhysicalMaterial( { transmission: 0.5, color: i } ) } ), rt = [ 64, 64, 80 ].map( n => new T.RenderTarget( n, n ) ); return { ...b, frame( f ) { spin( b.m ); renderer.setRenderTarget( rt[ f % 3 ] ); renderer.render( b.scene, b.camera ); spin( b.m ); if ( f === 3 ) rt[ 0 ].setSize( 30, 30 ); renderer.setRenderTarget( null ); } }; },

	recAttributes( T ) { const m = std( T ), b = base( T, 7, { mat: i => { const x = m( i ); x.wireframe = i === 5; return x; } } ), swap = () => { if ( b.f === 2 ) b.geo.setAttribute( 'normal', b.geo.attributes.normal.clone() ); if ( b.f === 3 ) b.geo.setIndex( [ 0, 1, 2, 2, 1, 3 ] ); if ( b.f === 4 ) b.geo.deleteAttribute( 'uv' ); if ( b.f === 5 ) { b.geo.index.setX( 0, 4 ); b.geo.index.needsUpdate = true; } }; b.m[ 2 ].onBeforeRender = swap; b.m[ 6 ].geometry = b.geo.clone(); return { ...b, frame( f ) { b.f = f; spin( b.m ); if ( f === 4 ) b.m[ 6 ].geometry.setAttribute( 'position', b.geo.attributes.position ); if ( f === 5 ) b.m[ 6 ].geometry = b.geo; } }; },

	recOwnRenderShared( T, { renderer } ) { const m = new T.MeshStandardMaterial(), b = base( T, 6, { mat: () => m } ); return { ...b, frame( f ) { spin( b.m ); let k = 0; renderer.setRenderObjectFunction( f > 2 ? ( o, s, c, g, x, ...r ) => { if ( x === m && k ++ === 3 ) m.roughness = f / 10; renderer.renderObject( o, s, c, g, x, ...r ); } : null ); } }; },

	recAskedThenSlides( T, { renderer, say } ) { const b = base( T, 5, { mat: std( T ) } ), seen = blocks( renderer ); return { ...b, frame( f ) { if ( f < 3 ) spin( b.m ); else for ( const o of b.m ) o.position.y += 0.1; }, after( f ) { const x = seen.get( b.m[ 2 ] ); if ( f === 2 ) void renderer.backend.get( x ).buffer; if ( f > 2 ) say( Array.from( x.buffer ) ); } }; }, // its GPU buffer in user hands, and the normal matrix not written since

};

export const floor = { recAskedThenSlides: 12, recOwnRenderShared: 5, recAttributes: 5, recGlass: 0, recGlassTarget: 0, recNodeTaken: 6, recMidShared: 12, recLoud: 0, recEnvironmentSize: 8, recCallOnce: 5, recStale: 0, recOwn: 15, recShared: 8, recSlides: 15, recShapes: 10, recThere: 6, recMaps: 3, recMaterials: 0, recLines: 0, recMidFrame: 8, recMidGeometry: 5, recThereAndBack: 2, recMovesAtTurn: 8, recNested: 10, recTwoScenes: 8, recHeldLater: 10, recBackHeld: 3, recEnvironment: 2, recSides: 3, recRead: 10, recReadInside: 10, recWritten: 6, recGone: 80, recGrows: 10, recSwitched: 6, recOwnRenderObject: 5, recOverride: 2, recBecomes: 6, recLight: 6 };

// random programs of plain meshes where most things move and a few of the material, geometry, texture, light and callback changes above come at any time
export const recordProgram = seed => ( T, { renderer, say } ) => {

	let s = ( seed * 2246822519 + 77 ) >>> 0 || 1;
	const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }, int = n => Math.floor( rnd() * n ), one = a => a[ int( a.length ) ];
	const names = [ 'MeshBasicMaterial', 'MeshLambertMaterial', 'MeshPhongMaterial', 'MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshNormalMaterial' ];
	const maps = [ tex( T, 1 ), tex( T, 50 ), tex( T, 200 ) ], geos = [ new T.BoxGeometry(), new T.SphereGeometry( 0.6, 6, 4 ) ];
	const mat = () => { const n = one( names ), m = new T[ n ]( { transparent: rnd() < 0.2, side: int( 3 ) } ); if ( rnd() < 0.3 && m.map === null ) m.map = one( maps ); return m; };
	const mats = Array.from( { length: 1 + int( 5 ) }, mat ), b = base( T, 5 + int( 8 ), { shadow: rnd() < 0.3, mat: () => one( mats ) } ), { m, scene, light } = b;
	m.forEach( ( o, i ) => { o.geometry = one( geos ); if ( i > 0 && rnd() < 0.2 ) m[ int( i ) ].attach( o ); } );
	const seen = blocks( renderer ), rt = new T.RenderTarget( 40, 40 ), c2 = b.camera.clone(), held = []; let depth = 0;
	const act = () => {

		const k = int( 24 ), o = one( m ), a = one( mats ), g = one( geos ), t = one( maps ), v = rnd(), i = int( 3 ), n = rnd() < 0.5 ? mat() : one( mats );
		return () => {

			if ( k < 3 ) { o.position.setComponent( i, v ); o.updateMatrixWorld( true ); }
			else if ( k === 3 ) o.scale.setComponent( i, v < 0.2 ? 0 : v - 0.5 );
			else if ( k === 4 ) a.color?.setRGB( v, 0, 0 );
			else if ( k === 5 ) a.opacity = v;
			else if ( k === 6 ) { const was = a.opacity; a.opacity = was === 1 ? 0.5 : 1; }
			else if ( k === 7 ) t.offset.x = v;
			else if ( k === 8 ) t.needsUpdate = true;
			else if ( k === 9 ) { if ( v < 0.3 ) t.dispose(); }
			else if ( k === 10 ) g.attributes.position.needsUpdate = true;
			else if ( k === 11 ) o.material = n;
			else if ( k === 12 ) o.geometry = g;
			else if ( k === 13 ) a.needsUpdate = true;
			else if ( k === 14 ) { if ( a.roughness !== undefined ) a.roughness = v; else if ( a.shininess !== undefined ) a.shininess = v; }
			else if ( k === 15 ) light.intensity = v;
			else if ( k === 16 ) o.receiveShadow = ! o.receiveShadow;
			else if ( k === 17 ) { if ( v < 0.3 ) held.push( o.matrixWorld ); else if ( held.length ) held[ held.length - 1 ].elements[ 12 + i ] += v; }
			else if ( k === 18 ) { const x = seen.get( o ); if ( x !== undefined ) say( Array.from( v < 0.5 ? x.values : x.buffer, Math.fround ) ); }
			else if ( k === 19 ) { if ( depth === 0 ) { depth ++; const was = renderer.getRenderTarget(); renderer.setRenderTarget( rt ); try { renderer.render( scene, v < 0.5 ? c2 : b.camera ); } finally { renderer.setRenderTarget( was ); depth --; } } }
			else if ( k === 20 ) { if ( v < 0.3 ) a.dispose(); }
			else if ( k === 21 ) scene.fog = v < 0.5 ? null : new T.Fog( 0x112233, 1, 40 * v );
			else if ( k === 22 ) a.side = i;
			else o.visible = ! o.visible;

		};

	};

	for ( let i = int( 4 ); i > 0; i -- ) { const f = Array.from( { length: 1 + int( 2 ) }, act ), when = 1 + int( 7 ), o = one( m ); o[ rnd() < 0.7 ? 'onBeforeRender' : 'onAfterRender' ] = () => { if ( depth === 0 && ( when > 5 || when === frame ) ) for ( const x of f ) x(); }; }
	const part = 0.3 + 0.7 * rnd(), kind = int( 3 ); let frame = 0;

	return { ...b, frame( f ) { frame = f; for ( const o of m ) if ( rnd() < part ) { o.position.y += rnd() - 0.5; if ( kind > 0 ) o.rotation.x += rnd(); if ( kind > 1 && rnd() < 0.2 ) o.scale.z *= - 1; } for ( let i = rnd() < 0.4 ? 0 : int( 3 ); i > 0; i -- ) act()(); }, after() { for ( const x of held ) say( x ); } };

};
