// Patterns of applications that reach into three: a function of their own in the place of renderer.renderObject, accessors of their own on an object that has
// children, methods of Object3D.prototype exchanged for the length of a render, children lists written again every frame. For run.mjs.
// `wrapFloor`: [ moved ( plain materials ), quick ( node materials ) ]: what the kernel must have answered for.
import { base } from './cases.mjs';
import { recordProgram } from './record.mjs';
import { nodeProgram } from './nodes.mjs';
import { kindProgram } from './kinds.mjs';
import { valueProgram } from './values.mjs';
import { meetProgram } from './meet.mjs';

const std = T => i => new T.MeshStandardMaterial( { color: 0x112233 * ( i + 1 ) } );
const spin = m => { for ( const o of m ) { o.rotation.x += 0.1; o.position.y += 0.05; } };

// a case on objects that all move, with `make( T, b, at )` giving the function around `own`: ( own, args, i ) => {}, where i counts the objects of the frame
const around = ( make, { mat = std, n = 6, shadow = false } = {} ) => ( T, { renderer, say } ) => {

	const b = base( T, n, { mat: mat( T ), shadow } ), at = { f: 0, renderer, say }, act = make( T, b, at ), own = renderer.renderObject;
	let i = 0;
	renderer.renderObject = function ( ...a ) { act( own, a, a[ 0 ].isMesh && a[ 1 ] === b.scene ? i ++ : - 1 ); };
	return { ...b, frame( f ) { at.f = f; i = 0; spin( b.m ); at.frame?.( f ); } };

};

const through = ( own, a, r ) => own.apply( r, a );
const nodes = T => { const { uniform, color, positionLocal } = T.TSL; let n = 0; const time = uniform( 0 ).onRenderUpdate( () => ++ n ); return i => { const m = new T.MeshStandardNodeMaterial(), u = uniform( i / 8 ); m.colorNode = color( 0x335577 ).mul( u ); if ( i % 2 ) m.positionNode = positionLocal.add( time.mul( 0.01 ) ); m.userData.u = u; m.userData.time = time; return m; }; };
const before = f => ( T, b, at ) => { const g = f( T, b, at ); return ( own, a, i ) => { if ( i >= 0 ) g( a, i ); through( own, a, at.renderer ); }; };
const after = f => ( T, b, at ) => { const g = f( T, b, at ); return ( own, a, i ) => { through( own, a, at.renderer ); if ( i >= 0 ) g( a, i ); }; };
const nested = ( T, b, at ) => { const rt = new T.RenderTarget( 32, 32 ), c = b.camera.clone(); let inside = false; return ( a, i ) => { if ( i !== 2 || inside || at.f < 2 ) return; inside = true; const r = at.renderer, was = r.getRenderTarget(); spin( b.m ); r.setRenderTarget( rt ); r.render( b.scene, c ); r.setRenderTarget( was ); inside = false; }; };
const computes = ( T, b, at ) => { const { Fn, storage, uniform, instanceIndex } = T.TSL, u = uniform( 1 ), { time } = b.m[ 1 ].material.userData, k = Fn( () => { storage( new T.StorageBufferAttribute( 4, 4 ), 'vec4', 4 ).element( instanceIndex ).x.assign( u.add( time ) ); } )().compute( 4 ); return ( a, i ) => { if ( i === 2 && at.f > 1 ) { u.value = at.f; at.renderer.compute( k ); } }; };

export const wrapCases = {

	wrapThrough: around( before( () => () => {} ) ),
	wrapThroughShadow: around( before( () => () => {} ), { shadow: true } ),
	wrapThroughNodes: around( before( () => () => {} ), { mat: nodes } ),
	wrapNot( T ) { const b = base( T, 6, { mat: nodes( T ) } ); return { ...b, frame() { spin( b.m ); } }; },
	wrapSkips: around( ( T, b, at ) => ( own, a, i ) => { if ( ( i + at.f ) % 3 ) through( own, a, at.renderer ); } ),
	wrapSkipsNodes: around( ( T, b, at ) => ( own, a, i ) => { if ( ( i + at.f ) % 3 ) through( own, a, at.renderer ); }, { mat: nodes } ),
	wrapOtherMaterial: around( before( ( T, b, at ) => { const m = [ new T.MeshBasicMaterial( { color: 3 } ), new T.MeshStandardMaterial() ]; return ( a, i ) => { if ( i % 2 && at.f > 1 ) a[ 4 ] = m[ at.f % 2 ]; }; } ) ),
	wrapOtherGeometry: around( before( ( T, b, at ) => { const g = new T.SphereGeometry( 1, 5, 4 ); return ( a, i ) => { if ( i % 2 && at.f % 2 ) a[ 3 ] = g; }; } ) ),
	wrapTwice: around( after( ( T, b, at ) => { const c = b.camera.clone(); c.position.x = 2; return ( a, i ) => { if ( i === 1 ) { a[ 0 ].position.x += 1; a[ 0 ].updateMatrixWorld(); through( Object.getPrototypeOf( at.renderer ).renderObject ?? a, a, at.renderer ); } }; } ) ),
	wrapMaterialValues: around( before( ( T, b, at ) => ( a, i ) => { if ( at.f > 1 ) { b.m[ ( i + 1 ) % 6 ].material.color.setHex( i * 99999 + at.f ); b.m[ 3 ].material.roughness = i / 9; } } ) ),
	wrapSharedMaterial: around( before( ( T, b, at ) => ( a, i ) => { a[ 4 ].color.setHex( i * 99999 + at.f ); a[ 4 ].opacity = i / 9; } ), { mat: T => { const m = new T.MeshPhongMaterial(); return () => m; } } ),
	wrapMaterialVersion: around( before( ( T, b, at ) => ( a, i ) => { if ( i === 2 && at.f > 1 ) { const { material: m } = b.m[ at.f ]; m.flatShading = ! m.flatShading; m.needsUpdate = true; } } ) ),
	wrapMoves: around( before( ( T, b, at ) => ( a, i ) => { const o = b.m[ ( i + at.f ) % 6 ]; o.position.y += 0.1; o.updateMatrixWorld(); } ) ),
	wrapMovesNodes: around( before( ( T, b, at ) => ( a, i ) => { const o = b.m[ ( i + at.f ) % 6 ]; o.rotation.y += 0.1; o.updateMatrixWorld(); } ), { mat: nodes } ),
	wrapUniforms: around( before( ( T, b, at ) => ( a, i ) => { b.m[ ( i + 1 ) % 6 ].material.userData.u.value = i + at.f / 8; } ), { mat: nodes } ),
	wrapNodeUpdate: around( before( ( T, b, at ) => ( a, i ) => { if ( i === 2 && at.f === 3 ) b.m[ 4 ].material.userData.u.onObjectUpdate( ( { object } ) => object.position.y ); } ), { mat: nodes } ),
	wrapNodeShared: around( before( ( T, b, at ) => ( a, i ) => { const { time } = b.m[ 1 ].material.userData; if ( i === 2 && at.f === 3 ) time.onObjectUpdate( ( { object } ) => object.position.x * 30 ); } ), { mat: nodes } ),
	wrapNodeUpdateStock: around( before( ( T, b, at ) => ( a, i ) => { if ( i === 2 && at.f === 3 ) { const { modelNormalMatrix, materialColor } = T.TSL; for ( const n of [ modelNormalMatrix, materialColor ] ) { const u = n.update, had = Object.hasOwn( n, 'update' ); if ( u ) n.update = function ( f ) { u.call( this, f ); if ( this.value?.isMatrix3 ) this.value.elements[ 0 ] += 0.5; }; const undo = at.undo; at.undo = () => { undo?.(); if ( had ) n.update = u; else delete n.update; }; } } if ( i === 5 && at.f === 4 ) at.undo?.(); } ) ),
	wrapGroup: around( before( ( T, b, at ) => ( a, i ) => { if ( i === 2 && at.f > 1 ) { T.TSL.renderGroup.needsUpdate = true; b.m[ 0 ].material.userData.v.value = at.f / 9; } } ), { mat: T => { const { uniform, color, renderGroup } = T.TSL, v = uniform( 0.1 ).setGroup( renderGroup ); return () => { const m = new T.MeshStandardNodeMaterial(); m.colorNode = color( 0x224466 ).mul( v ); m.userData.v = v; return m; }; } } ),
	wrapGroupPlain: around( before( ( T, b, at ) => ( a, i ) => { if ( i === 3 && at.f > 1 ) { b.camera.matrixWorldInverse.elements[ 12 ] += 0.5; T.TSL.renderGroup.needsUpdate = true; } } ) ),
	wrapGeometryBetween: around( before( ( T, b, at ) => ( a, i ) => { if ( i === 2 && at.f === 3 ) { b.geo.attributes.position.setX( 0, 2 ); b.geo.attributes.position.needsUpdate = true; } if ( i === 3 && at.f === 4 ) b.geo.setDrawRange( 0, 12 ); } ) ),
	wrapNested: around( before( nested ) ),
	wrapNestedNodes: around( before( nested ), { mat: nodes } ),
	wrapCompute: around( before( computes ), { mat: nodes } ),
	wrapLooks: around( after( ( T, b, at ) => ( a, i ) => { const n = T.TSL.modelWorldMatrix, v = n.uniformNode?.value ?? n.value; if ( at.f > 1 ) at.say( v ); } ) ),
	wrapLooksNodes: around( after( ( T, b, at ) => ( a, i ) => { const v = T.TSL.modelWorldMatrix.uniformNode?.value, n = T.TSL.modelNormalMatrix.value; if ( at.f > 1 ) at.say( v, Array.from( n.elements, x => Math.fround( x ) ) ); } ), { mat: nodes } ),
	wrapThrows: around( before( ( T, b, at ) => ( a, i ) => { if ( i === 3 && at.f === 2 ) throw new Error( 'mine' ); } ) ),
	wrapSetFunction( T, { renderer } ) { const b = base( T, 6, { mat: std( T ) } ); return { ...b, frame( f ) { spin( b.m ); renderer.setRenderObjectFunction( f % 4 === 3 ? null : ( ...a ) => { if ( a[ 0 ] !== b.m[ f ] ) renderer.renderObject( ...a ); } ); } }; },
	wrapOnOff( T, { renderer } ) { const b = base( T, 6, { mat: nodes( T ) } ), own = renderer.renderObject; return { ...b, frame( f ) { spin( b.m ); renderer.renderObject = f % 2 ? own : ( ...a ) => own.apply( renderer, a ); } }; },

};

// a tree: groups with meshes below them
const tree = ( T, n = 5 ) => { const b = base( T, 6, { mat: std( T ), shadow: true } ), g = []; for ( let i = 0; i < n; i ++ ) { const o = new T.Group(); for ( let k = 0; k < 3; k ++ ) { const c = new T.Mesh( b.geo, b.m[ ( i + k ) % 6 ].material ); c.position.set( k - 1, i - 2, 0 ); c.castShadow = true; o.add( c ); } b.scene.add( o ); g.push( o ); } return { ...b, g }; };
// an accessor of the application's over the field, as three's own or a plain property answers it
const over = ( o, name, get ) => { let v = o[ name ]; Object.defineProperty( o, name, { configurable: true, enumerable: true, get() { return get( v ); }, set( x ) { v = x; } } ); };
// one that goes on using what stood there
const through3 = ( T, o, name ) => { let p = o, d; while ( p !== null && ( d = Object.getOwnPropertyDescriptor( p, name ) ) === undefined ) p = Object.getPrototypeOf( p ); const was = d, held = { v: o[ name ] }; Object.defineProperty( o, name, { configurable: true, enumerable: true, get() { return was.get ? was.get.call( this ) : held.v; }, set( x ) { if ( was.set ) was.set.call( this, x ); else held.v = x; } } ); };

Object.assign( wrapCases, {

	appVisible( T ) { const b = tree( T ); let on = true; over( b.g[ 1 ], 'visible', v => v && on ); over( b.m[ 2 ], 'visible', v => v && ! on ); return { ...b, frame( f ) { spin( b.m ); spin( b.g ); on = f % 2 === 0; if ( f === 4 ) b.g[ 1 ].visible = false; } }; },
	appVisibleLate( T ) { const b = tree( T ); return { ...b, frame( f ) { spin( b.g ); if ( f === 2 ) over( b.g[ 1 ], 'visible', v => v ); if ( f === 3 ) b.g[ 3 ].add( b.g[ 1 ] ); if ( f === 5 ) { const o = b.g[ 1 ]; delete o.visible; o.visible = true; } } }; },
	appVisibleThrough( T ) { const b = tree( T ); through3( T, b.g[ 1 ], 'visible' ); through3( T, b.m[ 1 ], 'visible' ); return { ...b, frame( f ) { spin( b.g ); b.g[ 1 ].visible = f % 2 === 0; b.m[ 1 ].visible = f % 3 !== 0; } }; },
	appVisibleAnswers( T ) { const b = tree( T ), P = T.Object3D.prototype, d = Object.getOwnPropertyDescriptor( P, 'visible' ); let hidden = false; for ( const o of [ b.g[ 1 ], b.m[ 1 ] ] ) Object.defineProperty( o, 'visible', { configurable: true, enumerable: true, get: () => true, set( v ) { if ( d !== undefined ) d.set.call( this, v ); else hidden = v; } } ); void hidden; return { ...b, frame( f ) { spin( b.g ); b.g[ 1 ].visible = b.m[ 1 ].visible = f % 2 === 0; } }; },
	appLodHidden( T, { say } ) { const b = tree( T ), l = new T.LOD(); l.addLevel( b.g[ 0 ], 0 ); l.addLevel( b.g[ 1 ], 14 ); b.scene.add( l ); over( l, 'visible', v => v ); return { ...b, frame( f ) { say( b.g[ 0 ].visible, b.g[ 1 ].visible ); l.visible = f < 2 || f > 4; b.camera.position.z = f % 2 ? 11 : 16; } }; },
	appLayers( T ) { const b = tree( T ), L = new T.Layers(); over( b.g[ 2 ], 'layers', () => L ); b.g[ 0 ].children[ 1 ].layers = L; b.m[ 1 ].layers.test = function ( l ) { return ( this.mask & l.mask ) === 0; }; return { ...b, frame( f ) { spin( b.g ); L.set( f % 2 ); } }; },
	appLod( T ) { const b = tree( T ), l = new T.LOD(); l.addLevel( b.g[ 0 ], 0 ); l.addLevel( b.g[ 1 ], 14 ); b.scene.add( l ); over( l, 'visible', v => v ); return { ...b, frame( f ) { b.camera.position.z = f % 2 ? 11 : 16; } }; },
	appLight( T ) { const b = tree( T ); const p = new T.PointLight( 0xffaa88, 30 ); p.position.z = 3; b.scene.add( p ); let on = true; over( p, 'visible', v => v && on ); return { ...b, frame( f ) { on = f < 3; } }; },
	appRenderOrder( T ) { const b = tree( T ); let k = 0; over( b.g[ 2 ], 'renderOrder', () => k ); over( b.m[ 2 ], 'renderOrder', () => - k ); return { ...b, frame( f ) { k = f % 3 - 1; } }; },
	// the matrices are made before the render, and for its length the classes' own update does nothing
	appMethodSwap( T, { renderer } ) { const b = tree( T ), P = T.Object3D.prototype, own = P.updateMatrixWorld, C = T.PerspectiveCamera.prototype.updateMatrixWorld, render = renderer.render, d = Object.getOwnPropertyDescriptor( P, 'updateMatrixWorld' ); void C;
		renderer.render = function ( s, c ) { if ( s !== b.scene ) return render.call( this, s, c ); s.updateMatrixWorld(); P.updateMatrixWorld = function () {}; try { return render.call( this, s, c ); } finally { P.updateMatrixWorld = own; void d; } };
		return { ...b, frame( f ) { spin( b.g ); if ( f === 2 ) b.g[ 1 ].add( b.g[ 3 ] ); }, end() { P.updateMatrixWorld = own; } }; },
	appMethodSwapOther( T, { say } ) { const b = tree( T ), P = T.Group.prototype, had = Object.hasOwn( P, 'updateMatrixWorld' ); let n = 0; return { ...b, frame( f ) { spin( b.g ); if ( f % 2 ) { const s = T.Object3D.prototype.updateMatrixWorld; P.updateMatrixWorld = function ( x ) { n ++; return s.call( this, x ); }; } else if ( f === 2 ) P.updateMatrixWorld = T.Object3D.prototype.updateMatrixWorld; }, after() { say( n ); }, end() { if ( ! had ) P.updateMatrixWorld = T.Object3D.prototype.updateMatrixWorld; } }; },
	appMethodWithin( T, { say } ) { const b = tree( T ), P = T.Group.prototype, base3 = T.Object3D.prototype.updateMatrixWorld; let n = 0, on = false; const o = b.g[ 0 ]; o.updateMatrixWorld = function ( x ) { if ( on ) P.updateMatrixWorld = function ( y ) { n ++; return base3.call( this, y ); }; return base3.call( this, x ); }; return { ...b, frame( f ) { spin( b.g ); on = f % 2 === 1; }, after() { P.updateMatrixWorld = base3; say( n ); } }; },
	appChildren( T ) { const b = tree( T ), all = b.scene.children.slice(); return { ...b, frame( f ) { spin( b.g ); b.scene.children = f % 2 ? all.slice() : all.filter( o => o !== b.g[ 1 ] ); if ( f === 4 ) { b.scene.children.length = 0; b.scene.children.push( ...all ); } } }; },

} );

// Nothing in it is of use to our parts for so long that the scene is given back to three, by itself ( src/wasm/plain.js ), and taken again when it has grown.
// Hundreds of renders in which no object is drawn and the list of children is another one each time.
const idle = ( renderer, b, n ) => { const own = renderer.renderObject; renderer.renderObject = () => {}; for ( let i = 0; i < n; i ++ ) { b.g[ 0 ].position.x += 0.01; b.scene.children = b.scene.children.slice(); renderer.render( b.scene, b.camera ); } renderer.renderObject = own; };
const plainTree = T => { const b = tree( T ); b.scene.traverse( o => { o.castShadow = false; } ); return b; };

Object.assign( wrapCases, {

	restAuto( T, { renderer } ) { const b = plainTree( T ), more = tree( T, 9 ).g; return { ...b, frame( f ) { spin( b.g ); spin( b.m ); if ( f === 1 ) idle( renderer, b, 250 ); if ( f === 3 ) { const o = more.pop(); o.scale.x = 2; b.g[ 1 ].add( o ); b.g[ 2 ].children[ 0 ].attach( b.m[ 1 ] ); } if ( f === 4 ) { b.scene.add( ...more ); idle( renderer, b, 520 ); } } }; },
	restOwn( T, { renderer, say } ) { const b = plainTree( T ), { g, m } = b; over( g[ 1 ], 'matrixWorld', v => v ); through3( T, g[ 2 ], 'matrixWorld' ); through3( T, m[ 5 ], 'children' ); class Mine extends T.Group { get children() { return this.hide ? [] : this._kids ?? super.children; } set children( v ) { this._kids = v; } } const o = new Mine(); o.add( m[ 2 ] ); b.scene.add( o ); const held = m[ 3 ].matrixWorld;
		return { ...b, frame( f ) { spin( g ); spin( m ); o.rotation.z += 0.1; if ( f === 1 ) idle( renderer, b, 250 ); o.hide = f === 3; if ( f > 1 ) say( held, held === m[ 3 ].matrixWorld, m[ 0 ].matrix, m[ 0 ].matrixWorld, m[ 1 ].matrix, m[ 1 ].getWorldPosition( new T.Vector3() ).toArray() ); } }; },
	// the fields of cull.js and shadow.js on objects that are given back, written there, and taken in again ( f 3: the scene is another one )
	restFields( T, { renderer, say } ) { const b = plainTree( T ), { g, m } = b, more = tree( T, 9 ).g, ball = new T.SphereGeometry( 0.7, 6, 5 ), red = new T.MeshStandardMaterial( { color: 0xaa2200 } ), L = new T.Layers(), P = [ 'visible', 'frustumCulled', 'renderOrder', 'castShadow', 'receiveShadow' ]; L.set( 1 );
		return { ...b, frame( f ) { spin( g ); spin( m ); if ( f === 1 ) { idle( renderer, b, 250 ); m[ 0 ].geometry = ball; m[ 1 ].material = red; m[ 2 ].visible = false; m[ 3 ].layers.set( 2 ); g[ 2 ].children[ 0 ].layers = L; m[ 4 ].frustumCulled = false; m[ 5 ].renderOrder = 3; m[ 5 ].receiveShadow = true; } if ( f === 2 ) { m[ 2 ].visible = true; m[ 3 ].layers.enable( 0 ); } if ( f === 3 ) { b.scene.add( ...more ); idle( renderer, b, 520 ); } if ( f === 4 ) { m[ 0 ].material = red; m[ 1 ].geometry = ball; m[ 2 ].visible = false; L.enable( 0 ); } for ( const o of [ ...g, ...m ] ) say( P.map( n => o[ n ] ), o.layers.mask, o.geometry === ball, o.material === red ); } }; },
	restProgrammed( T, { renderer } ) { const b = plainTree( T ), { g, m } = b; g[ 1 ].position.x = 1.5; g[ 1 ].updateMatrix(); g[ 1 ].matrixAutoUpdate = false; g[ 2 ].position.x = - 1.5; g[ 2 ].updateMatrixWorld(); g[ 2 ].matrixWorldAutoUpdate = false; m[ 2 ].matrixWorldAutoUpdate = false; m[ 4 ].matrix.makeTranslation( 1, 1, 0 ); m[ 4 ].matrixAutoUpdate = false; const c = g[ 3 ].children[ 0 ]; g[ 3 ].updateMatrixWorld = () => {}; c.matrixAutoUpdate = false; return { ...b, frame( f ) { spin( g ); spin( m ); if ( f === 1 ) { idle( renderer, b, 250 ); c.position.x = 2; c.updateMatrix(); } if ( f === 2 ) { T.Object3D.prototype.updateMatrixWorld.call( c ); g[ 1 ].updateMatrix(); m[ 4 ].matrix.makeTranslation( - 1, 0, 0 ); m[ 4 ].matrixWorldNeedsUpdate = true; } if ( f === 3 ) g[ 1 ].remove( g[ 1 ].children[ 0 ] ); if ( f === 4 ) m[ 2 ].matrixWorldAutoUpdate = true; } }; },

	// something changes between any two draws, so that what was learned is never of use; then no more
	restRecords( T, { renderer } ) { const b = base( T, 6, { mat: std( T ) } ), still = b.geo.clone(), { position } = b.geo.attributes, draw = ( n, f ) => { for ( let i = 0; i < n; i ++ ) { for ( const o of b.m ) o.rotation.x += 0.1; f?.(); renderer.render( b.scene, b.camera ); } }; for ( let i = 3; i < 6; i ++ ) b.m[ i ].geometry = still; return { ...b, frame( f ) { spin( b.m ); if ( f === 1 ) draw( 60, () => { position.needsUpdate = true; } ); if ( f === 2 ) draw( 300 ); } }; },
	// most of it answers for itself: the projection is three's, and after a while not even tried. Then that is gone
	restProjection( T, { renderer } ) { const b = plainTree( T ), more = tree( T, 6 ).g; for ( const o of b.g ) over( o, 'visible', v => v ); const draw = n => { const own = renderer.renderObject; renderer.renderObject = () => {}; for ( let i = 0; i < n; i ++ ) renderer.render( b.scene, b.camera ); renderer.renderObject = own; }; return { ...b, frame( f ) { spin( b.g ); if ( f === 1 ) draw( 50 ); if ( f === 2 ) { b.scene.remove( ...b.g ); b.scene.add( ...more ); } if ( f === 3 ) draw( 170 ); } }; },
	// matrices that the application has read: of every object, and then it writes some of them, while the object is drawn too
	heldRead( T ) { const b = base( T, 6, { mat: std( T ), shadow: true } ); let sum = 0; return { ...b, frame() { spin( b.m ); for ( const o of b.scene.children ) sum += o.matrixWorld.elements[ 12 ]; void sum; } }; },
	heldReadNodes( T ) { const b = base( T, 6, { mat: nodes( T ) } ); let sum = 0; return { ...b, frame() { spin( b.m ); for ( const o of b.scene.children ) sum += o.matrixWorld.elements[ 12 ]; void sum; } }; },
	heldWritten( T ) { const b = base( T, 6, { mat: std( T ), shadow: true } ), held = b.m.map( o => o.matrixWorld ); b.m[ 1 ].onBeforeRender = () => { held[ 3 ].elements[ 12 ] += 0.3; held[ 1 ].elements[ 13 ] -= 0.2; }; return { ...b, frame( f ) { if ( f < 3 ) spin( b.m ); if ( f === 4 ) held[ 2 ].elements[ 0 ] = 3; if ( f === 5 ) b.scene.matrixWorldAutoUpdate = false; } }; },
	heldWrittenNodes( T ) { const b = base( T, 6, { mat: nodes( T ) } ), held = b.m.map( o => o.matrixWorld ); b.m[ 1 ].onBeforeRender = () => { held[ 3 ].elements[ 12 ] += 0.3; held[ 1 ].elements[ 13 ] -= 0.2; }; b.m[ 2 ].material.userData.u.onObjectUpdate( ( { object } ) => { object.matrixWorld.elements[ 14 ] += 0.1; return 0.5; } ); return { ...b, frame( f ) { if ( f < 3 ) spin( b.m ); } }; },
	heldWrittenInstances( T ) { const make = nodes( T ), b = base( T, 4, { mat: make } ), mine = make( 2 ), o = new T.InstancedMesh( b.geo, mine, 3 ), q = new T.Matrix4(), held = o.matrixWorld; let now = 0; for ( let i = 0; i < 3; i ++ ) o.setMatrixAt( i, q.makeTranslation( i, 0, 0 ) ); o.instanceMatrix.setUsage( T.DynamicDrawUsage ); b.scene.add( o ); mine.userData.u.onObjectUpdate( () => { if ( now === 4 ) held.elements[ 12 ] += 1; return 0.5; } ); return { ...b, frame( f ) { now = f; spin( b.m ); o.rotation.z += 0.1; } }; },
	heldWrittenMorph( T ) { const make = nodes( T ), b = base( T, 4, { mat: make } ), mine = make( 2 ), geo = b.geo.clone(); geo.morphAttributes.position = [ geo.attributes.position.clone() ]; const o = new T.Mesh( geo, mine ), held = o.matrixWorld; let now = 0; o.morphTargetInfluences[ 0 ] = 0.3; b.scene.add( o ); mine.userData.u.onObjectUpdate( () => { if ( now === 4 ) held.elements[ 12 ] += 1; return 0.5; } ); return { ...b, frame( f ) { now = f; spin( b.m ); o.rotation.z += 0.1; } }; },
	restPipelines( T, { renderer } ) { const m = new T.MeshStandardMaterial( { polygonOffset: true } ), b = base( T, 6, { mat: () => m } ), draw = ( n, f ) => { for ( let i = 0; i < n; i ++ ) { f( i ); renderer.render( b.scene, b.camera ); } }; return { ...b, frame( f ) { if ( f === 1 ) draw( 30, i => { m.polygonOffsetUnits = i; } ); if ( f === 2 ) draw( 60, () => {} ); if ( f === 3 ) m.polygonOffsetUnits = 2; } }; },

} );

/** turns left alone for a while ( draw records, pipelines ), and answered by the kernel all the same ( moved, pipelines ) */
export const backFloor = { restRecords: [ 100, 0, 1400, 0 ], restPipelines: [ 0, 50, 0, 150 ] };

/** trees given back to three, and objects taken again */
export const restFloor = { restAuto: [ 1, 20 ], restOwn: [ 1, 0 ], restFields: [ 1, 20 ], restProgrammed: [ 1, 0 ] };

/** projections the kernel must have made */
export const listFloor = { appVisible: 5, appVisibleLate: 8, appVisibleThrough: 8, restProjection: 30, appLayers: 8, appLight: 5, appRenderOrder: 8, appMethodSwap: 10, appMethodSwapOther: 10, appMethodWithin: 5, appChildren: 10 };

export const wrapFloor = { heldRead: [ 40, 0 ], heldReadNodes: [ 24, 15 ], wrapThrough: [ 24, 0 ], wrapThroughShadow: [ 40, 0 ], wrapThroughNodes: [ 24, 15 ], wrapSetFunction: [ 15, 0 ], wrapNested: [ 10, 0 ], wrapCompute: [ 20, 5 ] };

// one of the random programs, with a function around three's that does one of these things at some of the objects
export const wrapProgram = seed => {

	const inner = [ recordProgram, nodeProgram, kindProgram, valueProgram, meetProgram ][ seed % 5 ]( seed + 777 );
	const start = ( seed * 2654435761 + 7 ) >>> 0 || 1;

	const make = async ( T, how ) => {

		let s = start; const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }, int = n => Math.floor( rnd() * n );
		const P = await inner( T, how ), { renderer } = how, own = renderer.renderObject;
		const other = new T.MeshLambertMaterial( { color: 0x445566 } ), ball = new T.SphereGeometry( 0.7, 5, 4 ), rt = new T.RenderTarget( 40, 40 ), kinds = Array.from( { length: 1 + int( 3 ) }, () => int( 11 ) ), often = rnd() * 0.5;
		let depth = 0;

		const wrapper = function ( ...a ) {

			let twice = false;

			if ( rnd() < often ) {

				const k = kinds[ int( kinds.length ) ], o = a[ 0 ], m = a[ 4 ], mine = m.isShadowPassMaterial !== true;
				if ( k === 0 ) return;
				if ( k === 1 && mine ) a[ 4 ] = other;
				if ( k === 2 && o.isMesh && ! o.isInstancedMesh && ! o.isSkinnedMesh && ! o.isBatchedMesh && ! o.morphTargetInfluences && a[ 5 ] === null ) a[ 3 ] = ball;
				if ( k === 3 && m.color ) m.color.r = rnd();
				if ( k === 4 ) { o.position.y += 0.1; o.updateMatrixWorld(); }
				if ( k === 5 && mine ) m.opacity = rnd();
				if ( k === 6 && depth === 0 ) { depth ++; const was = renderer.getRenderTarget(); renderer.setRenderTarget( rt ); try { renderer.render( P.scene, P.camera ); } finally { renderer.setRenderTarget( was ); depth --; } }
				if ( k === 7 ) twice = true;
				if ( k === 8 && a[ 3 ].attributes.position ) a[ 3 ].attributes.position.needsUpdate = true;
				if ( k === 9 && mine ) m.side = int( 3 );
				if ( k === 10 && mine ) m.needsUpdate = true;

			}

			own.apply( renderer, a );
			if ( twice ) { a[ 0 ].position.x += 0.1; a[ 0 ].updateMatrixWorld(); own.apply( renderer, a ); }

		};

		const shadow = rnd() < 0.5;
		return Object.create( P, { frame: { value( f ) { renderer.renderObject = own; P.frame?.( f ); if ( rnd() < 0.85 ) renderer.renderObject = wrapper; void shadow; } } } );

	};

	make.options = inner.options;
	return make;

};
