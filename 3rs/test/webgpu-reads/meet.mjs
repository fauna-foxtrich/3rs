// Where the two organs meet ( src/wasm/project.js makes the lists, src/wasm/record.js answers for what is in them ): mostly plain meshes, enough of them for the
// kernel's walk, that move, change lists ( glassy, double pass ), come and go ( visible, layers, frustum ), are drawn by several cameras and sorted in
// both ways, with shadows, and hooks that do any of this in the middle of a list. For run.mjs --random ( 'randomMeet' + seed ).
export const meetProgram = seed => {

	const start = ( seed * 3266489917 + 101 ) >>> 0 || 1; let s = start;
	const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }, int = n => Math.floor( rnd() * n ), one = a => a[ int( a.length ) ], chance = p => rnd() < p;

	const make = ( T, { renderer, say } ) => {

		s = start; // both trees play the same
		const scene = new T.Scene(), geos = [ new T.BoxGeometry(), new T.SphereGeometry( 0.6, 6, 4 ), new T.BoxGeometry( 2, 0.3, 0.3 ) ];
		geos[ 2 ].clearGroups(); geos[ 2 ].addGroup( 0, 18, 0 ); geos[ 2 ].addGroup( 18, 18, 1 );
		const names = [ 'MeshBasicMaterial', 'MeshLambertMaterial', 'MeshStandardMaterial', 'MeshPhongMaterial' ];
		const mats = Array.from( { length: 2 + int( 5 ) }, () => new T[ one( names ) ]( { color: int( 0xffffff ), transparent: chance( 0.3 ), side: int( 3 ), opacity: chance( 0.3 ) ? 0.5 : 1 } ) );
		const light = new T.DirectionalLight( 0xffffff, 2 ); light.position.set( 3, 4, 10 ); light.castShadow = chance( 0.5 ); light.shadow.mapSize.set( 64, 64 ); scene.add( light );
		const cams = [ new T.PerspectiveCamera( 50, 16 / 9, 0.1, 100 ), new T.PerspectiveCamera( 30, 16 / 9, 1, 40 ), new T.OrthographicCamera( - 8, 8, 5, - 5, 0.1, 50 ) ];
		cams.forEach( ( c, i ) => { c.position.set( i * 2 - 2, i, 16 ); c.lookAt( 0, 0, 0 ); if ( i === 1 ) c.layers.enable( 1 ); } ); if ( chance( 0.3 ) ) scene.add( cams[ 1 ] );
		const objs = [], groups = [], N = 12 + int( 30 ), rts = [ new T.RenderTarget( 48, 48 ), new T.RenderTarget( 64, 32, { type: T.HalfFloatType } ) ];
		let camera = cams[ 0 ], depth = 0, frame = 0;

		for ( let i = 0; i < N; i ++ ) {

			let o; const k = int( 22 );
			if ( k === 0 ) { o = new T.Group(); } else if ( k === 1 ) o = new T.Sprite( new T.SpriteMaterial() ); else if ( k === 2 ) { o = new T.InstancedMesh( geos[ 0 ], one( mats ), 2 ); o.setMatrixAt( 1, new T.Matrix4().makeTranslation( 0, 1, 0 ) ); }
			else if ( k === 3 ) o = new T.Mesh( geos[ 2 ], [ one( mats ), one( mats ) ] ); else o = new T.Mesh( one( geos ), one( mats ) );
			o.position.set( rnd() * 12 - 6, rnd() * 7 - 3.5, chance( 0.3 ) ? 0 : rnd() * 6 - 3 ); o.castShadow = chance( 0.6 ); o.receiveShadow = chance( 0.6 ); if ( chance( 0.15 ) ) o.renderOrder = int( 4 ) - 1; if ( chance( 0.1 ) ) o.layers.set( 1 );
			( groups.length && chance( 0.3 ) ? one( groups ) : objs.length && chance( 0.15 ) ? one( objs ) : scene ).add( o ); objs.push( o ); if ( k === 0 ) groups.push( o );

		}

		const meshes = objs.filter( o => o.isMesh && ! o.isInstancedMesh && ! Array.isArray( o.material ) );

		const act = () => {

			const o = one( objs ), p = meshes.length ? one( meshes ) : o, m = one( mats ), c = one( cams ), g = one( geos ), v = rnd() * 4 - 2, i = int( 3 ), k = int( 27 ), rt = one( rts );
			return () => {

				if ( k < 3 ) o.position.setComponent( i, v * 2 );
				else if ( k < 6 ) { o.position.setComponent( i, v ); o.updateMatrixWorld( true ); }
				else if ( k === 6 ) o.scale.setComponent( i, v || 1 );
				else if ( k === 7 ) o.visible = ! o.visible;
				else if ( k === 8 ) o.layers.toggle( i % 2 );
				else if ( k === 9 ) c.layers.toggle( 1 );
				else if ( k < 12 ) m.transparent = ! m.transparent;
				else if ( k === 12 ) m.side = i;
				else if ( k === 13 ) m.forceSinglePass = ! m.forceSinglePass;
				else if ( k === 14 ) o.renderOrder = i - 1;
				else if ( k === 15 ) { if ( p.isMesh && p !== o ) p.material = m; }
				else if ( k === 16 ) { if ( p.isMesh && ! p.isInstancedMesh ) p.geometry = g; }
				else if ( k === 17 ) { if ( depth === 0 ) camera = c; }
				else if ( k === 18 ) { c.position.x += v; if ( depth > 0 ) c.updateMatrixWorld(); }
				else if ( k === 19 ) o.position.x = o.position.x > 50 ? 0 : 60; // out of every frustum, and back
				else if ( k === 20 ) { if ( m.color ) m.color.r = Math.abs( v ) / 2; }
				else if ( k === 21 ) m.opacity = m.opacity === 1 ? 0.5 : 1;
				else if ( k === 22 ) { if ( depth === 0 ) renderer.sortObjects = ! renderer.sortObjects; }
				else if ( k === 23 ) light.castShadow = ! light.castShadow;
				else if ( k === 24 ) { if ( o.parent !== scene ) scene.add( o ); else scene.attach( o ); }
				else if ( k === 25 ) void o.matrixWorld.elements[ 12 ];
				else if ( depth < 2 ) { depth ++; const was = renderer.getRenderTarget(); renderer.setRenderTarget( rt ); try { renderer.render( scene, c ); } finally { renderer.setRenderTarget( was ); depth --; } }

			};

		};

		const HOOKS = [ 'onBeforeRender', 'onBeforeRender', 'onAfterRender', 'onBeforeShadow', 'onAfterShadow' ];
		for ( let i = int( 5 ); i > 0; i -- ) { const o = one( objs ), f = Array.from( { length: 1 + int( 2 ) }, act ), every = chance( 0.4 ), when = 1 + int( 5 ); o[ one( HOOKS ) ] = ( ...a ) => { if ( depth < 1 && ( every || when === frame ) ) { depth ++; try { for ( const x of f ) x(); } finally { depth --; } } }; }
		if ( chance( 0.15 ) ) scene.onBeforeRender = act();
		if ( chance( 0.1 ) ) renderer.setOpaqueSort( ( a, b ) => a.material.id - b.material.id || a.z - b.z || a.id - b.id );
		if ( chance( 0.1 ) ) renderer.setTransparentSort( ( a, b ) => a.renderOrder - b.renderOrder || a.id - b.id );
		if ( chance( 0.1 ) ) scene.fog = new T.Fog( 0x223344, 1, 40 );

		const part = 0.2 + 0.8 * rnd(), turn = chance( 0.6 ), views = chance( 0.35 ) ? 1 + int( 2 ) : 0;

		return { scene, get camera() { return camera; }, frame( f ) {

			frame = f;
			for ( const o of objs ) if ( rnd() < part ) { o.position.y += rnd() - 0.5; if ( turn ) o.rotation.y += rnd(); }
			for ( let i = int( 4 ); i > 0; i -- ) act()();
			for ( let i = 0; i < views; i ++ ) { renderer.setRenderTarget( rts[ i ] ); renderer.render( scene, cams[ ( f + i + 1 ) % 3 ] ); renderer.setRenderTarget( null ); act()(); }

		}, after() { const o = one( objs ); if ( o.isMesh ) say( o.visible, o.layers.mask, o.renderOrder ); } };

	};

	make.options = { reversedDepthBuffer: start % 10 < 3 };
	return make;

};
