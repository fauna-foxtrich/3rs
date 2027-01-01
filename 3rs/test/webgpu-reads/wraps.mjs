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
const nodes = T => { const { uniform, color, positionLocal } = T.TSL; let n = 0; const time = uniform( 0 ).onRenderUpdate( () => ++ n ); return i => { const m = new T.MeshStandardNodeMaterial(), u = uniform( i / 8 ); m.colorNode = color( 0x335577 ).mul( u ); if ( i % 2 ) m.positionNode = positionLocal.add( time.mul( 0.01 ) ); m.userData.u = u; return m; }; };
const before = f => ( T, b, at ) => { const g = f( T, b, at ); return ( own, a, i ) => { if ( i >= 0 ) g( a, i ); through( own, a, at.renderer ); }; };
const after = f => ( T, b, at ) => { const g = f( T, b, at ); return ( own, a, i ) => { through( own, a, at.renderer ); if ( i >= 0 ) g( a, i ); }; };
const nested = ( T, b, at ) => { const rt = new T.RenderTarget( 32, 32 ), c = b.camera.clone(); let inside = false; return ( a, i ) => { if ( i !== 2 || inside || at.f < 2 ) return; inside = true; const r = at.renderer, was = r.getRenderTarget(); spin( b.m ); r.setRenderTarget( rt ); r.render( b.scene, c ); r.setRenderTarget( was ); inside = false; }; };
const computes = ( T, b, at ) => { const { Fn, storage, uniform, instanceIndex } = T.TSL, u = uniform( 1 ); let n = 0; const time = uniform( 0 ).onRenderUpdate( () => ++ n ), k = Fn( () => { storage( new T.StorageBufferAttribute( 4, 4 ), 'vec4', 4 ).element( instanceIndex ).x.assign( u.add( time ) ); } )().compute( 4 ); return ( a, i ) => { if ( i === 2 && at.f > 1 ) { u.value = at.f; at.renderer.compute( k ); } }; };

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
	wrapNodeUpdateStock: around( before( ( T, b, at ) => ( a, i ) => { if ( i === 2 && at.f === 3 ) { const { modelNormalMatrix, materialColor } = T.TSL; for ( const n of [ modelNormalMatrix, materialColor ] ) { const u = n.update, had = Object.hasOwn( n, 'update' ); if ( u ) n.update = function ( f ) { u.call( this, f ); if ( this.value?.isMatrix3 ) this.value.elements[ 0 ] += 0.5; }; const undo = at.undo; at.undo = () => { undo?.(); if ( had ) n.update = u; else delete n.update; }; } } if ( i === 5 && at.f === 4 ) at.undo?.(); } ) ),
	wrapGroup: around( before( ( T, b, at ) => ( a, i ) => { if ( i === 2 && at.f > 1 ) { T.TSL.renderGroup.needsUpdate = true; b.m[ 0 ].material.userData.v.value = at.f / 9; } } ), { mat: T => { const { uniform, color, renderGroup } = T.TSL, v = uniform( 0.1 ).setGroup( renderGroup ); return () => { const m = new T.MeshStandardNodeMaterial(); m.colorNode = color( 0x224466 ).mul( v ); m.userData.v = v; return m; }; } } ),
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
	appLayers( T ) { const b = tree( T ), L = new T.Layers(); over( b.g[ 2 ], 'layers', () => L ); b.g[ 0 ].children[ 1 ].layers = L; b.m[ 1 ].layers.test = function ( l ) { return ( this.mask & l.mask ) === 0; }; return { ...b, frame( f ) { spin( b.g ); L.set( f % 2 ); } }; },
	appLod( T ) { const b = tree( T ), l = new T.LOD(); l.addLevel( b.g[ 0 ], 0 ); l.addLevel( b.g[ 1 ], 14 ); b.scene.add( l ); over( l, 'visible', v => v ); return { ...b, frame( f ) { b.camera.position.z = f % 2 ? 11 : 16; } }; },
	appLight( T ) { const b = tree( T ); const p = new T.PointLight( 0xffaa88, 30 ); p.position.z = 3; b.scene.add( p ); let on = true; over( p, 'visible', v => v && on ); return { ...b, frame( f ) { on = f < 3; } }; },
	appRenderOrder( T ) { const b = tree( T ); let k = 0; over( b.g[ 2 ], 'renderOrder', () => k ); over( b.m[ 2 ], 'renderOrder', () => - k ); return { ...b, frame( f ) { k = f % 3 - 1; } }; },
	// the matrices are made before the render, and for its length the classes' own update does nothing
	appMethodSwap( T, { renderer } ) { const b = tree( T ), P = T.Object3D.prototype, own = P.updateMatrixWorld, C = T.PerspectiveCamera.prototype.updateMatrixWorld, render = renderer.render, d = Object.getOwnPropertyDescriptor( P, 'updateMatrixWorld' ); void C;
		renderer.render = function ( s, c ) { if ( s !== b.scene ) return render.call( this, s, c ); s.updateMatrixWorld(); P.updateMatrixWorld = function () {}; try { return render.call( this, s, c ); } finally { P.updateMatrixWorld = own; void d; } };
		return { ...b, frame( f ) { spin( b.g ); if ( f === 2 ) b.g[ 1 ].add( b.g[ 3 ] ); }, end() { P.updateMatrixWorld = own; } }; },
	appMethodSwapOther( T, { say } ) { const b = tree( T ), P = T.Group.prototype, had = Object.hasOwn( P, 'updateMatrixWorld' ); let n = 0; return { ...b, frame( f ) { spin( b.g ); if ( f % 2 ) { const s = T.Object3D.prototype.updateMatrixWorld; P.updateMatrixWorld = function ( x ) { n ++; return s.call( this, x ); }; } else if ( f === 2 ) P.updateMatrixWorld = T.Object3D.prototype.updateMatrixWorld; }, after() { say( n ); }, end() { if ( ! had ) P.updateMatrixWorld = T.Object3D.prototype.updateMatrixWorld; } }; },
	appChildren( T ) { const b = tree( T ), all = b.scene.children.slice(); return { ...b, frame( f ) { spin( b.g ); b.scene.children = f % 2 ? all.slice() : all.filter( o => o !== b.g[ 1 ] ); if ( f === 4 ) { b.scene.children.length = 0; b.scene.children.push( ...all ); } } }; },

} );

/** projections the kernel must have made */
export const listFloor = { appVisible: 5, appVisibleLate: 8, appVisibleThrough: 8, appLayers: 8, appLight: 5, appRenderOrder: 8, appMethodSwap: 10, appMethodSwapOther: 10, appChildren: 10 };

export const wrapFloor = { wrapThrough: [ 24, 0 ], wrapThroughShadow: [ 40, 0 ], wrapThroughNodes: [ 24, 15 ], wrapSetFunction: [ 15, 0 ], wrapNested: [ 10, 0 ], wrapCompute: [ 20, 10 ] };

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
