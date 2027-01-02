// What a pipeline depends on ( src/wasm/pipestate.js ): every field three compares, changed before the frame, in the middle of a list, and by three itself.
// For run.mjs. `pipeFloor`: how many objects the kernel must have answered for.
import { base } from './cases.mjs';

const values = T => ( {
	transparent: [ true, false ], blending: [ T.NoBlending, T.NormalBlending, T.AdditiveBlending, T.CustomBlending, T.MultiplyBlending ], premultipliedAlpha: [ true, false ],
	blendSrc: [ T.OneFactor, T.SrcAlphaFactor ], blendDst: [ T.ZeroFactor, T.OneMinusSrcAlphaFactor ], blendEquation: [ T.SubtractEquation, T.AddEquation ],
	blendSrcAlpha: [ T.OneFactor, null, T.ZeroFactor ], blendDstAlpha: [ T.OneFactor, null ], blendEquationAlpha: [ T.MaxEquation, null ],
	colorWrite: [ false, true ], depthWrite: [ false, true ], depthTest: [ false, true ], depthFunc: [ T.AlwaysDepth, T.GreaterDepth, T.LessEqualDepth ],
	stencilWrite: [ true, false ], stencilFunc: [ T.EqualStencilFunc, T.AlwaysStencilFunc ], stencilFail: [ T.ReplaceStencilOp, T.KeepStencilOp ], stencilZFail: [ T.InvertStencilOp, T.KeepStencilOp ],
	stencilZPass: [ T.IncrementStencilOp, T.KeepStencilOp ], stencilFuncMask: [ 0x0f, 0xff ], stencilWriteMask: [ 0xf0, 0xff ],
	polygonOffset: [ true, false ], polygonOffsetFactor: [ 1, - 1.5, 0, - 0 ], polygonOffsetUnits: [ 2, 0 ], side: [ T.BackSide, T.DoubleSide, T.FrontSide ], alphaToCoverage: [ true, false ], wireframe: [ true, false ]
} );

// a material on which each field shows: a stencil that is on, blending with factors of its own, an offset
const open = T => new T.MeshBasicMaterial( { transparent: true, blending: T.CustomBlending, stencilWrite: true, polygonOffset: true, polygonOffsetFactor: 3 } );
const fields = ( T, from ) => { const v = values( T ), k = Object.keys( v ), m = [ new T.MeshBasicMaterial(), open( T ) ], b = base( T, 6, { mat: i => m[ i % 2 ] } ), turn = f => { const p = k[ from + f - 1 ]; if ( p !== undefined && f > 0 ) for ( const x of f % 5 === 4 ? m : [ m[ 1 ] ] ) x[ p ] = x[ p ] === v[ p ][ 0 ] ? v[ p ][ 1 ] : v[ p ][ 0 ]; }; return { b, turn }; };

export const pipeCases = {

	pipeMidRow( T ) { const { b, turn } = fields( T, 0 ), k = Object.keys( values( T ) ); let n = 0; b.m[ 2 ].onBeforeRender = () => { if ( b.f > 0 ) turn( 1 + n ++ % k.length ); }; b.m[ 3 ].onAfterRender = () => { if ( b.f > 2 ) turn( 1 + n ++ % k.length ); }; return { ...b, frame( f ) { b.f = f; } }; },
	pipeDouble( T ) { const m = new T.MeshStandardMaterial( { transparent: true, side: T.DoubleSide } ), b = base( T, 6, { mat: i => i % 3 ? m : new T.MeshStandardMaterial( { transparent: true } ) } ); return { ...b, frame( f ) { b.m[ f % 6 ].position.z += 1; if ( f === 3 ) m.forceSinglePass = true; if ( f === 4 ) m.side = T.BackSide; } }; },
	pipeDoubleBack( T ) { const m = new T.MeshBasicMaterial( { transparent: true, side: T.DoubleSide } ), b = base( T, 4, { mat: () => m } ); return { ...b, frame( f ) { m.side = [ 2, 2, 1, 2, 0, 1 ][ f ]; } }; }, // drawn as front, then really back
	pipeGlass( T ) { const m = new T.MeshPhysicalMaterial( { transmission: 0.5, side: T.DoubleSide } ), b = base( T, 5, { mat: i => i % 2 ? m : new T.MeshStandardMaterial() } ); return { ...b, frame( f ) { b.m[ f % 5 ].position.y += 0.2; if ( f === 4 ) m.side = T.FrontSide; } }; },
	pipeOverride( T ) { const b = base( T, 6, { mat: i => new T.MeshStandardMaterial( { transparent: i % 2 === 1, side: i % 3 } ) } ), o = new T.MeshBasicMaterial(); return { ...b, frame( f ) { b.scene.overrideMaterial = f === 1 || f > 3 ? o : null; if ( f === 4 ) b.m[ 0 ].material.transparent = true; if ( f === 5 ) o.depthTest = false; } }; },
	pipeTargets( T, { renderer } ) { const b = base( T, 4 ), rt = [ new T.RenderTarget( 32, 32 ), new T.RenderTarget( 32, 32, { type: T.HalfFloatType, samples: 4 } ), new T.RenderTarget( 32, 32, { depthBuffer: false } ), new T.RenderTarget( 32, 32, { stencilBuffer: true } ), new T.RenderTarget( 32, 32, { count: 2 } ), new T.RenderTarget( 32, 32, { type: T.HalfFloatType } ) ]; // ( the first and the last share a render context )
		 return { ...b, frame( f ) { for ( const t of f % 2 ? rt : rt.slice().reverse() ) { if ( f === 3 ) { t.dispose(); t.texture.type = T.FloatType; } if ( f === 4 ) { t.samples = 4 - t.samples; t.dispose(); } renderer.setRenderTarget( t ); renderer.render( b.scene, b.camera ); } renderer.setRenderTarget( null ); if ( f === 2 ) renderer.outputColorSpace = T.LinearSRGBColorSpace; } }; },
	pipeKinds( T ) { const b = base( T, 3 ), m = new T.LineBasicMaterial(), g = new T.BufferGeometry().setFromPoints( [ 0, 1, 2, 3 ].map( i => new T.Vector3( i, i % 2, 0 ) ) ); g.setIndex( [ 0, 1, 2, 3 ] ); const l = [ new T.Line( g, m ), new T.LineSegments( g, m ), new T.Points( g, new T.PointsMaterial() ), new T.Sprite( new T.SpriteMaterial() ) ]; b.scene.add( ...l ); return { ...b, frame( f ) { if ( f === 2 ) g.setIndex( new T.Uint32BufferAttribute( [ 3, 1, 2, 0 ], 1 ) ); if ( f === 3 ) m.depthTest = false; if ( f === 4 ) l[ 0 ].geometry = new T.BufferGeometry().setFromPoints( [ new T.Vector3(), new T.Vector3( 1, 1, 1 ) ] ); } }; },
	pipeOdd( T ) { const m = new T.MeshBasicMaterial( { polygonOffset: true } ), b = base( T, 4, { mat: () => m } ); return { ...b, frame( f ) { m.polygonOffsetFactor = [ '2', '3', 0, null, NaN, NaN ][ f ]; } }; }, // ( strings first: a row that is another at each look is left alone soon )
	pipeGeometry( T ) { const g = n => { const x = new T.BoxGeometry(), uv = x.attributes.uv, i = new T.InterleavedBuffer( new Float32Array( uv.count * n ).map( ( _, k ) => k / 100 ), n ); x.setAttribute( 'uv', new T.InterleavedBufferAttribute( i, 2, 0 ) ); return x; }, two = [ g( 2 ), g( 5 ) ], t = new T.DataTexture( new Uint8Array( 16 ).fill( 9 ), 2, 2 ); t.needsUpdate = true; const b = base( T, 5 ), m = new T.MeshBasicMaterial( { map: t } ); for ( const o of b.m ) { o.geometry = two[ 0 ]; o.material = m; } return { ...b, frame( f ) { if ( f > 1 ) b.m[ f % 3 ].geometry = two[ f % 2 ]; } }; }, // the same attributes, another layout
	pipeMirror( T ) { const b = base( T, 5 ); return { ...b, frame( f ) { b.m[ f % 5 ].scale.x *= - 1; } }; },
	pipeClipping( T ) { const b = base( T, 5 ), g = new T.ClippingGroup(); g.clippingPlanes = [ new T.Plane( new T.Vector3( 0, 1, 0 ), 1 ) ]; g.add( b.m[ 1 ], b.m[ 2 ] ); b.scene.add( g ); return { ...b, frame( f ) { if ( f === 2 ) g.clippingPlanes.push( new T.Plane( new T.Vector3( 1, 0, 0 ), 1 ) ); if ( f === 3 ) g.enabled = false; if ( f === 5 ) g.clipIntersection = g.enabled = true; } }; }

};
for ( let i = 0; i < 6; i ++ ) pipeCases[ 'pipeFields' + i ] = T => { const { b, turn } = fields( T, i * 5 ); return { ...b, frame: turn }; }; // five fields each

export const pipeFloor = { pipeFields0: 15, pipeFields1: 15, pipeFields2: 15, pipeFields3: 15, pipeFields4: 15, pipeFields5: 15, pipeMidRow: 15, pipeDouble: 5, pipeKinds: 20, pipeMirror: 20, pipeTargets: 40 };

export const pipeProgram = seed => {

	const start = ( seed * 2246822519 + 77 ) >>> 0 || 1; let s = start;
	const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }, int = n => Math.floor( rnd() * n ), one = a => a[ int( a.length ) ], chance = p => rnd() < p;

	return ( T, { renderer } ) => {

		s = start;
		const v = values( T ), k = Object.keys( v ), mats = Array.from( { length: 1 + int( 4 ) }, ( _, i ) => i === 1 ? open( T ) : new T[ one( [ 'MeshBasicMaterial', 'MeshLambertMaterial', 'MeshPhysicalMaterial' ] ) ]( { transparent: chance( 0.4 ), side: int( 3 ) } ) );
		if ( chance( 0.2 ) && mats[ 0 ].isMeshPhysicalMaterial ) mats[ 0 ].transmission = 0.5;
		const b = base( T, 5 + int( 6 ), { shadow: chance( 0.3 ), mat: () => one( mats ) } ), line = new T.LineBasicMaterial(), rts = [ new T.RenderTarget( 32, 32 ), new T.RenderTarget( 32, 32, { type: T.HalfFloatType, samples: 4 } ), new T.RenderTarget( 32, 32, { stencilBuffer: true } ) ];
		if ( chance( 0.5 ) ) b.scene.add( new T.Line( b.geo, line ), new T.LineSegments( b.geo, line ), new T.Points( b.geo, new T.PointsMaterial() ) );
		mats.push( line ); const over = new T.MeshBasicMaterial(); let depth = 0;

		const act = () => { const m = one( mats ), p = one( k ), x = one( v[ p ] ), o = one( b.m ), n = one( mats.slice( 0, - 1 ) ), rt = one( rts ), c = int( 16 ); return () => {

			if ( c < 9 ) m[ p ] = x;
			else if ( c === 9 ) o.material = n;
			else if ( c === 10 ) o.scale.x *= - 1;
			else if ( c === 11 ) m.needsUpdate = true;
			else if ( c === 12 ) { if ( depth === 0 ) b.scene.overrideMaterial = b.scene.overrideMaterial ? null : over; }
			else if ( c === 13 ) over[ p ] = x;
			else if ( c === 14 ) o.position.x += 0.5;
			else if ( depth < 2 ) { depth ++; const was = renderer.getRenderTarget(); renderer.setRenderTarget( rt ); try { renderer.render( b.scene, b.camera ); } finally { renderer.setRenderTarget( was ); depth --; } }

		}; };

		for ( let i = int( 4 ); i > 0; i -- ) { const f = act(), g = chance( 0.3 ) ? act() : null; let n = 0; const at = 1 + int( 8 ), every = chance( 0.3 ); one( b.m )[ chance( 0.7 ) ? 'onBeforeRender' : 'onAfterRender' ] = () => { n ++; if ( depth === 0 && ( every || n === at ) ) { depth ++; try { f(); g?.(); } finally { depth --; } } }; }

		return { ...b, frame() { for ( let i = int( 5 ); i > 0; i -- ) act()(); if ( chance( 0.5 ) ) b.m[ int( b.m.length ) ].rotation.y += 0.3; } };

	};

};

// found by the long runs: mirrored and back between two draws ( the matrix in between was computed and never drawn ): the front face is the old one
pipeCases.pipeMirrorAndBack = pipeProgram( 818082 ); pipeCases.pipeMirrorAndBack2 = pipeProgram( 848514 );
