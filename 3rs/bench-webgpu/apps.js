// Habits of applications that reach into three, put upon a scene of page.js:   same:3000:moved=1:app=groups+wrap+swap
//
//   groups   the meshes hang in groups of eight, and the groups move
//   wrap     a function of the application's in the place of renderer.renderObject: counts, and calls three's
//   swap     the matrices are brought up to date before render(), and for its length Object3D.prototype.updateMatrixWorld does nothing
//   lists    the scene's list of children is written again in every frame, without what the application takes for hidden
//   own      accessors of the application's over `visible` and `matrixWorld` of the groups
//   reads    the application looks at matrixWorld, parent and children of every mesh, every frame
//   filters  the scene goes to a texture, and twelve passes over it follow, into targets of one format, each with a number of its own that changes
//   kernels  six compute kernels, compiled ahead, each with a number of its own, are dispatched from callbacks while the scene is drawn: the GPU can run
//            them beside each other and beside the passes
//   stream   a geometry that all meshes share is written in every frame, so that no draw record is good for long
//
// What they have in common: 3rs can do less for such a scene, or nothing, and must not cost it anything then. Results: 3rs/reports/webgpu-apps.md
export function habits( W, names ) {

	const { T, S, renderer, meshes } = W, has = n => names.includes( n ), groups = [], P = T.Object3D.prototype;
	for ( const n of names ) if ( [ 'groups', 'wrap', 'swap', 'lists', 'own', 'reads', 'filters', 'kernels', 'stream' ].includes( n ) === false ) throw new Error( 'no such habit: ' + n );

	if ( has( 'groups' ) ) for ( let i = 0; i < meshes.length; i += 8 ) { const g = new T.Group(); S.add( g ); g.add( ...meshes.slice( i, i + 8 ) ); groups.push( g ); }
	if ( has( 'own' ) ) for ( const g of groups ) { let on = true; const m = g.matrixWorld, get = { configurable: true, enumerable: true }; Object.defineProperty( g, 'visible', { ...get, get: () => on, set: v => { on = v; } } ); Object.defineProperty( g, 'matrixWorld', { ...get, get: () => m, set: v => m.copy( v ) } ); }
	if ( has( 'wrap' ) ) { const draw = renderer.renderObject; W.drawn = 0; renderer.renderObject = function ( ...a ) { W.drawn ++; draw.apply( this, a ); }; }

	const { mutate } = W, render = renderer.render, all = S.children.slice(), position = meshes[ 0 ].geometry.attributes.position; let sum = 0;

	W.mutate = function appMutate( f ) {

		mutate( f );
		for ( let i = 0; i < groups.length; i ++ ) groups[ i ].rotation.z = Math.sin( f * 0.03 + i ) * 0.1;
		if ( has( 'stream' ) ) position.needsUpdate = true;
		if ( has( 'lists' ) ) S.children = all.filter( ( o, i ) => i < 8 || ( i + f ) % 64 !== 0 );
		if ( has( 'reads' ) ) for ( const o of meshes ) sum += o.matrixWorld.elements[ 12 ] + o.parent.children.length;

	};

	if ( has( 'swap' ) ) renderer.render = function ( s, c ) {

		if ( s !== S ) return render.call( this, s, c );
		const was = P.updateMatrixWorld;
		s.updateMatrixWorld(); c.updateMatrixWorld();
		P.updateMatrixWorld = function () {};
		try { return render.call( this, s, c ); } finally { P.updateMatrixWorld = was; }

	};

	if ( has( 'kernels' ) ) {

		const { Fn, storage, uniform, instanceIndex, float, Loop } = T.TSL, n = 1 << 18;

		for ( let i = 0; i < 6; i ++ ) {

			const step = uniform( 0 ), to = storage( new T.StorageBufferAttribute( n, 1 ), 'float', n );
			const kernel = Fn( () => { const x = float( instanceIndex ).mul( 0.001 ).add( step ).toVar(); Loop( 400, () => { x.assign( x.sin().mul( 1.7 ).add( x.mul( 0.3 ) ) ); } ); to.element( instanceIndex ).assign( x ); } )().compute( n );
			renderer.compileComputeAsync( kernel );
			meshes[ ( i + 1 ) * ( meshes.length >> 3 ) ].onBeforeRender = () => { step.value = W.f / 60 + i; renderer.compute( kernel ); };

		}

	}

	if ( has( 'filters' ) ) {

		const { uniform, texture, uv, vec2 } = T.TSL, target = () => new T.RenderTarget( 1280, 720, { type: T.HalfFloatType } ), first = target(), draw = renderer.render; let from = first;

		const passes = Array.from( { length: 12 }, ( _, i ) => {

			const m = new T.NodeMaterial(), shift = uniform( 0 ), to = i < 11 ? target() : null, t = from.texture;
			m.fragmentNode = texture( t, uv() ).mul( 0.6 ).add( texture( t, uv().add( vec2( shift, 0 ) ) ).mul( 0.2 ) ).add( texture( t, uv().add( vec2( 0, shift ) ) ).mul( 0.2 ) );
			from = to;
			return { quad: new T.QuadMesh( m ), shift, to };

		} );

		renderer.render = function ( s, c ) {

			if ( s !== S ) return draw.call( this, s, c );
			this.setRenderTarget( first ); draw.call( this, s, c );
			for ( let i = 0; i < 12; i ++ ) { const { quad, shift, to } = passes[ i ]; shift.value = ( 1 + Math.sin( W.f * 0.05 + i ) ) / 1000; this.setRenderTarget( to ); quad.render( this ); }

		};

	}

	W.sum = () => sum;

}
