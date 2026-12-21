// Scenes for the render seam S6 hook bits (3rs/reports/render-s6.md), run by this directory's run.mjs beside
// organ/mv's scenes. Same contract: build( THREE, name, n, renderer, R ) -> { frames, frame( f ) }; `R` records.
//
// hookbits: shared materials (long runs, so most draws are planned FAST), a shadow-casting sun, and every way an
// object can come to have a hook after the organs have classified it, or a receiveShadow the plan has to carry:
//   frame 0  plain; receiveShadow alternates along the runs (true / false), a few objects hold a non-boolean
//   frame 1  hooks assigned through the accessor on classified objects (render and shadow hooks); the hooks read
//            other objects' public matrices and flip the next object's receiveShadow (user code mid-list)
//   frame 2  those hooks deleted (their bits stay: STOCK, but no replan); new objects: a subclass with class-method
//            hooks, a subclass with class-field hooks, an object whose hook was put there by Object.defineProperty
//            before it was ever rendered
//   frame 3  the last two removed; a hook put on a subclass's prototype after its object was classified (hooksJS)
//   frame 4  receiveShadow values shuffled
//   frame 5  plain
// Few hooked objects at a time: the replay replans after each, and after MAX_REPLANS (4) the list is three's loop.

export const SCENES = { hookbits: [ 2000 ] };

export function build( THREE, name, n, renderer, R ) {

	let seed = 13579;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
	const W = 640, H = 360;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color( 0x202428 );
	const camera = new THREE.PerspectiveCamera( 50, W / H, 0.5, 5000 );
	const side = Math.ceil( Math.sqrt( n ) );
	camera.position.set( 3, - 2, side * 2.3 + 10 );
	camera.lookAt( 0, 0, 0 );
	scene.add( new THREE.AmbientLight( 0xffffff, 0.4 ) );
	const sun = new THREE.DirectionalLight( 0xffffff, 2 );
	sun.position.set( side * 0.3, side * 0.4, side * 1.5 );
	sun.castShadow = true; sun.shadow.mapSize.set( 256, 256 );
	const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
	scene.add( sun );
	renderer.shadowMap.enabled = true;

	const box = new THREE.BoxGeometry( 1, 1, 1 ), ball = new THREE.SphereGeometry( 0.6, 6, 4 );
	const mats = [ new THREE.MeshStandardMaterial( { color: 0x88aacc } ), new THREE.MeshLambertMaterial( { color: 0xcc8844 } ) ];
	const meshes = [];

	class Plain2 extends THREE.Mesh {} // gets a prototype hook at frame 3
	class Classy extends THREE.Mesh {

		onBeforeRender() { read( 60, this ); }
		onBeforeShadow() { read( 62, this ); }

	}
	class Fieldy extends THREE.Mesh {

		onAfterRender = () => { read( 64, this ); };
		onAfterShadow = () => { read( 66, this ); };

	}

	const read = ( tag, o ) => { R.add( tag, o.modelViewMatrix.elements ); R.add( tag + 1, o.normalMatrix.elements ); };
	const ODD = [ 1, 0, 'yes', null, undefined, 2 ];

	function place( m, i ) {

		m.position.set( ( ( i % side ) - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, ( rnd() - 0.5 ) * 4 );
		m.rotation.set( rnd() * 6, rnd() * 6, rnd() * 6 );
		if ( rnd() < 0.05 ) m.scale.set( - 1, 1, 1 ); // a front-face flip inside a run

	}

	for ( let i = 0; i < n; i ++ ) {

		const C = i === 777 ? Plain2 : THREE.Mesh;
		const m = new C( i % 7 === 0 ? ball : box, mats[ i < n / 2 ? 0 : 1 ] );
		place( m, i );
		m.castShadow = i % 3 !== 0;
		m.receiveShadow = i % 2 === 0;
		if ( i % 101 === 50 ) m.receiveShadow = ODD[ i % ODD.length ];
		scene.add( m ); meshes.push( m );

	}

	const floor = new THREE.Mesh( new THREE.PlaneGeometry( side * 3, side * 3 ), mats[ 0 ] ); floor.position.z = - 4; floor.receiveShadow = true; scene.add( floor );

	function dump() { if ( R.dumpNow === false ) return; scene.traverse( o => read( 30, o ) ); read( 30, camera ); }
	function moveSome( f ) {

		for ( let i = f % 10; i < meshes.length; i += 10 ) { const m = meshes[ i ]; m.position.z += Math.sin( f + i ); m.rotation.x += 0.1; }
		camera.position.x += 0.37;

	}

	const hooked = [], added = [];

	const frame = f => {

		if ( f === 1 ) {

			const a = meshes[ 300 ], next = meshes[ 301 ], b = meshes[ 1200 ], c = meshes[ 1500 ];
			a.onBeforeRender = function () { read( 40, this ); read( 42, next ); next.receiveShadow = ! next.receiveShadow; };
			b.onAfterRender = function () { read( 44, this ); read( 42, meshes[ 1201 ] ); };
			c.onBeforeShadow = function () { read( 46, this ); };
			hooked.push( a, b, c );

		}

		if ( f === 2 ) {

			for ( const m of hooked ) { delete m.onBeforeRender; delete m.onAfterRender; delete m.onBeforeShadow; }
			for ( let j = 0; j < 3; j ++ ) {

				const C = j === 0 ? Classy : ( j === 1 ? Fieldy : THREE.Mesh );
				const m = new C( box, mats[ j % 2 ] );
				place( m, 400 + j * 500 );
				m.castShadow = true; m.receiveShadow = j !== 1;
				if ( j === 2 ) Object.defineProperty( m, 'onBeforeRender', { value: function () { read( 68, this ); }, writable: true, configurable: true } );
				scene.add( m ); meshes.push( m ); added.push( m );

			}

		}

		if ( f === 3 ) {

			scene.remove( added[ 1 ], added[ 2 ] );
			Plain2.prototype.onBeforeRender = function () { read( 70, this ); };

		}

		if ( f === 4 ) for ( let i = 1; i < n; i += 13 ) meshes[ i ].receiveShadow = rnd() < 0.3 ? ODD[ i % ODD.length ] : rnd() < 0.5;

		moveSome( f );
		renderer.render( scene, camera );
		dump();

	};

	return { frames: 6, frame, scene, camera };

}
