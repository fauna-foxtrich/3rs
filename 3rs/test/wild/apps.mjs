// The apps: what they are, how each is built, what r188 needs of it, and the session played. None of their code is in this repository.
//   fetch     [ file, url ]: what the page takes from other hosts; served from extra/ (hosts below)
//             ( of a .tgz of the npm registry the file of that name in it )
//   like      an app whose three builds this one uses
//   hosts     url prefix -> file or folder of extra/, three/ (the three of that build) or models/ (three's examples'), for the server of run.mjs
//   patch     changes for the test's sake in all three builds; port: what stock r188 needs, applied to stock and 3rs alike
//   upgrade   a command for stock and 3rs, for a tool too old for r188
//   calm      how many empty tasks in a row count as nothing more to come before the next frame (2)
//   sparse    the software renderer draws only the frames a picture is taken of (every call is still made and recorded); 'screen': those into a target, as an environment, are always drawn
//   loose     its first console lines come in no fixed order ( a service worker, a database ): compared without their order
//   redraw    a function that makes an app draw which draws only what changed, before a picture
//   play( p ) the session: p.tick, key, click ... (run.mjs)
export const APPS = {}, ours = build => ! /^(own|stock\d?)$/.test( build ); // any other build is one of 3rs: 3rs, r10, r11 ...: DIR/threes/BUILD, DIR/APP/out/BUILD

// ---- 1. a tower defence game about servers. three as a prebuilt script from a CDN, no bundler
APPS[ 'server-survival' ] = {
	repo: 'https://github.com/pshenok/server-survival', commit: '26f4f62a28de49950150696f85f7381c2e3b07e9', licence: 'MIT', three: 'r128, three.min.js from cdnjs', tool: 'none',
	fetch: [ [ 'tailwind.js', 'https://cdn.tailwindcss.com' ], [ 'three.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js' ] ],
	hosts: { 'https://cdn.tailwindcss.com': 'extra/tailwind.js', 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js': 'extra/three.min.js' },
	// r188 has no script that sets a global THREE: one is made from the module, as its migration notes advise
	port: [ [ 'index.html', 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js', 'three.global.js' ] ],
	build: which => which === 'own' ? null : `echo "${ ours( which ) ? 'import \'three/inline-wasm\'; ' : '' }import * as THREE from 'three'; globalThis.THREE = { ...THREE };" > entry.js; node_modules/.bin/esbuild entry.js --bundle --minify --sourcemap --format=iife --outfile=three.global.js; rm entry.js`,
	size: [ 1600, 900 ],
	async play( p ) {

		const at = pos => p.page.evaluate( async pos => { const { camera } = await import( '/game.js' ); const v = new THREE.Vector3( ...pos ).project( camera ); return [ ( v.x + 1 ) * innerWidth / 2, ( 1 - v.y ) * innerHeight / 2 ]; }, pos ); // where a place on the board is on the screen
		const say = () => p.note( 'state', () => [ STATE.gameMode, STATE.money | 0, STATE.services.map( s => s.type ).join(), STATE.requests.length, STATE.score && STATE.score.total, + STATE.elapsedGameTime.toFixed( 2 ), + ( STATE.reputation || 0 ).toFixed( 1 ) ] );
		const tool = async id => { await p.page.evaluate( async id => { const t = await import( '/src/ui/toolbar.js' ), c = t.categoryForTool( id ); if ( c !== null ) t.setToolbarCategory( c ); }, id ); await p.tick( 1 ); await p.on( '#tool-' + id ); };
		const put = async ( id, x, z ) => { await tool( id ); await p.click( ...await at( [ x, 0, z ] ) ); };
		const place = n => p.page.evaluate( n => { const s = n < 0 ? STATE.internetNode : STATE.services[ n ]; return s.position.toArray(); }, n );
		const link = async ( a, b ) => { await tool( 'connect' ); await p.click( ...await at( await place( a ) ) ); await p.click( ...await at( await place( b ) ) ); };
		const build = async () => { for ( const [ id, x, z ] of [ [ 'waf', - 24, 0 ], [ 'alb', - 14, 0 ], [ 'lambda', - 4, 0 ], [ 'db', 8, - 8 ], [ 's3', 8, 8 ] ] ) await put( id, x, z ); for ( const [ a, b ] of [ [ - 1, 0 ], [ 0, 1 ], [ 1, 2 ], [ 2, 3 ], [ 2, 4 ] ] ) await link( a, b ); };
		await p.tick( 30 ); await p.shot( 'menu' );
		await p.on( '[onclick="startGame()"]' ); await p.tick( 60 ); await p.on( '[onclick="window.tutorial?.skip()"]' ); await p.tick( 20 );
		await p.shot( 'start' ); await build(); await p.shot( 'built' ); await say();
		await p.on( '[onclick="handleGameState(1)"]' );
		for ( let i = 0; i < 6; i ++ ) { await p.tick( 240 ); await p.move( ...await at( await place( i % 5 ) ) ); await p.tick( 60 ); await say(); }
		await p.shot( 'playing' );
		await p.key( 'KeyE', 60 ); await p.key( 'KeyW', 40 ); await p.move( 800, 420 ); for ( let i = 0; i < 8; i ++ ) { await p.wheel( - 100 ); await p.tick( 2 ); } await p.shot( 'turned' );
		await p.key( 'KeyT' ); await p.tick( 30 ); await p.shot( 'from-above' ); await p.key( 'KeyT' ); await p.key( 'KeyR' ); await p.key( 'KeyL' );
		await p.drag( 1000, 600, 800, 450, 2 );
		await p.resize( 1100, 700 ); await p.tick( 60 ); await p.shot( 'smaller' ); await p.hide( 60 ); await p.resize( 1600, 900 );
		await p.on( '[onclick="handleGameState(3)"]' ); await p.tick( 3600 ); await p.shot( 'later' ); await say(); // a minute, three times as fast
		await tool( 'delete' ); if ( await p.ask( () => STATE.services.length > 4 ) ) await p.click( ...await at( await place( 4 ) ) ); await p.tick( 600 ); await p.shot( 'without-storage' ); await say();
		await p.ask( () => restartGame() ); await p.tick( 30 ); await say(); await build(); await p.ask( () => handleGameState( 3 ) ); await p.tick( 600 ); await p.shot( 'again' ); await say();
		await p.ask( () => restartGame() ); await p.tick( 10 ); await p.ask( () => startSandbox() ); await p.tick( 30 ); await build(); await p.ask( () => { setBurstCount( 100 ); handleGameState( 1 ); for ( const t of [ 'READ', 'WRITE', 'STATIC', 'MALICIOUS' ] ) spawnBurst( t ); } );
		await p.tick( 90 ); await p.shot( 'burst' ); await p.tick( 600 ); await say();
		await p.ask( () => { openCampaignSelect(); startCampaignLevel( 1 ); } ); await p.tick( 30 ); await p.shot( 'level' ); await p.ask( () => campaignStartCurrentLevel() ); await p.tick( 120 ); await say();

	}
};

// ---- 2. a block game: terrain of instanced cubes, laid out in a worker. Vite 2
APPS[ 'minecraft' ] = {
	repo: 'https://github.com/vyse12138/minecraft-threejs', commit: 'ead87efbd95eb2092a1b341b7c3cc6c78187904d', licence: 'MIT', three: 'r137', tool: 'Vite 2',
	install: 'npx --yes yarn@1.22.22 install --frozen-lockfile --ignore-scripts --non-interactive --network-concurrency 2', build: 'node_modules/.bin/vite build --sourcemap', dist: 'dist',
	workers: /^generate/, workerReplies: true, sparse: 'screen',
	// since r155 lights are in physical units and a point light fades with the square of the distance: these stand 870 away
	port: [ [ 'src/core/index.ts', 'THREE.PointLight(0xffffff, 0.5)', 'THREE.PointLight(0xffffff, 0.5 * Math.PI, 0, 0)' ], [ 'src/core/index.ts', 'THREE.PointLight(0xffffff, 0.2)', 'THREE.PointLight(0xffffff, 0.2 * Math.PI, 0, 0)' ], [ 'src/core/index.ts', 'THREE.AmbientLight(0x404040)', 'THREE.AmbientLight(0x404040, Math.PI)' ],
		// since r152 an InstancedMesh is culled and picked by a sphere of its own, worked out once: who changes the matrices has to say so
		[ 'src/terrain/index.ts', 'block.instanceMatrix.needsUpdate = true\n', 'block.instanceMatrix.needsUpdate = true; block.boundingSphere = null\n' ], [ 'src/terrain/index.ts', 'this.cloud.instanceMatrix.needsUpdate = true', 'this.cloud.instanceMatrix.needsUpdate = true; this.cloud.boundingSphere = null' ],
		// 0.2 * 28724 instances: the last one lies half outside its buffer, which r137's raycast passed over and r188's meets (NaN)
		[ 'src/terrain/index.ts', 'this.maxCount * this.blocksFactor[i]\n', 'Math.floor(this.maxCount * this.blocksFactor[i])\n' ],
		[ 'src/control/index.ts', 'this.tempMesh.instanceMatrix.needsUpdate = true', 'this.tempMesh.instanceMatrix.needsUpdate = true; this.tempMesh.boundingSphere = null' ],
		[ 'src/terrain/highlight/index.ts', 'const position = this.camera.position', 'this.instanceMesh.boundingSphere = null; const position = this.camera.position' ] ],
	async play( p ) {

		await p.tick( 30 ); await p.shot( 'menu' );
		await p.text( 'Play' ); await p.tick( 180 ); await p.shot( 'landed' );
		await p.down( 'KeyW' ); for ( let i = 0; i < 20; i ++ ) { await p.turn( 12, i % 5 - 2 ); await p.tick( 20 ); if ( i % 4 === 3 ) await p.key( 'Space' ); } await p.up( 'KeyW' ); await p.shot( 'walked' );
		await p.turn( 0, 420 ); await p.tick( 20 ); await p.shot( 'looking-down' );
		await p.press( 0 ); await p.tick( 240 ); await p.release( 0 ); await p.shot( 'dug' ); // held: a block every third of a second
		await p.turn( 300, - 260 ); await p.key( 'Digit7' ); await p.tick( 10 );
		for ( const d of [ 2, 5, 3, 4, 6, 7 ] ) { await p.key( 'Digit' + d ); await p.press( 2 ); await p.tick( 5 ); await p.release( 2 ); await p.turn( 60, 0 ); await p.tick( 15 ); } await p.shot( 'built' );
		await p.wheel( 100 ); await p.tick( 10 ); await p.wheel( 100 ); await p.tick( 10 );
		await p.key( 'KeyQ' ); await p.down( 'Space' ); await p.tick( 60 ); await p.up( 'Space' ); await p.turn( 0, - 100 ); // flying, over several borders of the terrain worked out in the worker
		await p.down( 'KeyW' ); for ( let i = 0; i < 30; i ++ ) { await p.turn( i < 15 ? 6 : - 14, 0 ); await p.tick( 60 ); if ( i === 14 ) await p.shot( 'flying' ); } await p.up( 'KeyW' ); await p.shot( 'far-away' );
		await p.resize( 1200, 700 ); await p.tick( 30 ); await p.shot( 'larger' ); await p.hide( 60 );
		await p.key( 'KeyQ' ); await p.tick( 180 ); await p.shot( 'fallen' );
		await p.key( 'KeyE' ); await p.tick( 10 ); await p.shot( 'paused' );
		await p.text( 'Save and Exit' ); await p.tick( 200 ); await p.shot( 'saved' ); await p.note( 'save', () => { const b = JSON.parse( localStorage.block ); return [ b.length, b.filter( b => b.placed ).length, b.filter( b => typeof b.x !== 'number' ).length, localStorage.position ]; } );
		await p.text( 'Load Game' ); await p.tick( 180 ); await p.shot( 'loaded' );
		await p.down( 'KeyS' ); await p.tick( 300 ); await p.up( 'KeyS' ); await p.key( 'KeyE' ); await p.tick( 5 ); await p.text( 'Exit' ).catch( () => p.text( 'Save and Exit' ) ); await p.tick( 30 );
		await p.text( 'Play' ); await p.tick( 300 ); await p.shot( 'new-game' ); // another seed

	}
};

// ---- 3. a shooter: skinned enemies with root motion, ammo.js, decals. webpack 5
APPS[ 'fps' ] = {
	repo: 'https://github.com/mohsenheydari/three-fps', commit: '625a18c2240687796a0440190cfe3dd7f3ce45a2', licence: 'MIT', three: 'r127', tool: 'webpack 5',
	install: 'npx --yes yarn@1.22.22 install --frozen-lockfile --ignore-scripts --non-interactive --network-concurrency 2', build: 'NODE_OPTIONS=--openssl-legacy-provider node_modules/.bin/webpack --mode production', dist: 'build',
	upgrade: 'npx --yes yarn@1.22.22 upgrade webpack@5.97.1 three-pathfinding@1.3.0 --ignore-scripts --non-interactive --network-concurrency 2', // the locked webpack 5.30 cannot parse r188 ( static {} ), the app asks for ^5.14; three-pathfinding 0.14 calls Color.convertGammaToLinear when it is loaded, gone since r136 or so
	sparse: 'screen',
	patch: [ [ 'src/entry.js', '_APP = new FPSGameApp()', 'globalThis.APP = _APP = new FPSGameApp()' ], [ 'src/entry.js', 'Mutant Punch.fbx', 'mutant punch.fbx' ] ], // so that the session can aim; and a file name in the wrong case
	port: [ ...[ 'libs/stats.module', 'loaders/FBXLoader', 'loaders/GLTFLoader', 'loaders/OBJLoader' ].map( f => [ 'src/entry.js', `jsm/${ f }'`, `jsm/${ f }.js'` ] ),
		[ 'src/entry.js', "{  SkeletonUtils } from 'three/examples/jsm/utils/SkeletonUtils'", "* as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js'" ],
		[ 'src/entities/Level/BulletDecals.js', "geometries/DecalGeometry'", "geometries/DecalGeometry.js'" ],
		[ 'src/AmmoLib.js', "math/ConvexHull'", "math/ConvexHull.js'" ],
		[ 'src/entry.js', 'this.renderer.outputEncoding = THREE.sRGBEncoding;', '' ] ],
	async play( p ) {

		const aim = async ( what, up = 1.2 ) => { const [ dx, dy ] = await p.page.evaluate( ( what, up ) => {

			const c = APP.camera, e = Array.isArray( what ) ? { x: what[ 0 ], y: what[ 1 ], z: what[ 2 ] } : APP.entityManager.Get( what ).Position;
			const x = e.x - c.position.x, y = e.y + ( Array.isArray( what ) ? 0 : up ) - c.position.y, z = e.z - c.position.z;
			const a = APP.entityManager.Get( 'Player' ).GetComponent( 'PlayerControls' ).angles; let yaw = a.y - Math.atan2( - x, - z ); yaw -= Math.round( yaw / 2 / Math.PI ) * 2 * Math.PI;
			return [ yaw / 0.002, ( a.x - Math.atan2( y, Math.hypot( x, z ) ) ) / 0.002 ];

		}, what, up ); await p.turn( Math.round( dx ), Math.round( dy ) ); };
		const say = () => p.note( 'state', () => { const m = APP.entityManager.Get( 'Mutant0' ), c = m.GetComponent( 'CharacterController' ); return [ ...APP.camera.position.toArray(), ...m.Position.toArray(), c.health, c.stateMachine.currentState && c.stateMachine.currentState.Name, current_ammo.innerText, max_ammo.innerText, health_progress.style.width, APP.scene.children.length ]; } );
		// along the game's own navigation mesh, as its enemy walks
		const walk = async ( to, frames ) => { await p.down( 'KeyW' ); for ( let i = 0; i < frames; i += 10 ) {

			const next = await p.page.evaluate( to => { const V = APP.camera.position.constructor, me = APP.camera.position.clone(); me.y = 0; const t = Array.isArray( to ) ? new V( ...to ) : APP.entityManager.Get( to ).Position.clone(); t.y = 0; if ( me.distanceTo( t ) < 1 ) return null; const way = APP.entityManager.Get( 'Level' ).GetComponent( 'Navmesh' ).FindPath( me, t ); const n = way && way.find( v => Math.hypot( v.x - me.x, v.z - me.z ) > 0.4 ) || t; return [ n.x, APP.camera.position.y, n.z ]; }, to );
			if ( next === null ) break; await aim( next ); await p.tick( 10 );

		} await p.up( 'KeyW' ); };
		await p.tick( 30 ); await p.shot( 'menu' );
		await p.on( '#start_game' ); await p.tick( 30 ); await p.click( 800, 450 ); await p.tick( 10 ); await p.shot( 'start' ); await say();
		for ( const [ x, y ] of [ [ 300, 0 ], [ 300, 80 ], [ 300, - 160 ], [ 2242, 80 ] ] ) { await p.turn( x, y ); await p.tick( 10 ); }
		await p.press( 0 ); await p.tick( 60 ); for ( let i = 0; i < 20; i ++ ) { await p.turn( 20, 4 ); await p.tick( 8 ); } await p.release( 0 ); await p.shot( 'holes' ); await say(); // the magazine runs out, the rifle is reloaded
		await p.tick( 200 ); await p.key( 'Space' ); await p.tick( 20 ); await p.shot( 'jumping' );
		await walk( [ 14.37, 1, 10.45 ], 400 ); await p.shot( 'at-the-box' ); await say(); // ammunition
		await walk( 'Mutant0', 500 ); await aim( 'Mutant0' ); await p.tick( 2 ); await p.shot( 'enemy' ); await say();
		for ( let i = 0; i < 6; i ++ ) { await aim( 'Mutant0' ); await p.tick( 40 ); if ( i === 3 ) await p.shot( 'attacked' ); } await say();
		await p.down( 'KeyS' ); await p.press( 0 ); for ( let i = 0; i < 12; i ++ ) { await aim( 'Mutant0' ); await p.tick( 10 ); if ( i === 5 ) { await p.up( 'KeyS' ); await p.shot( 'firing' ); } } await p.release( 0 ); await say();
		await p.key( 'KeyR' ); for ( let i = 0; i < 10; i ++ ) { await aim( 'Mutant0' ); await p.tick( 20 ); }
		await p.press( 0 ); for ( let i = 0; i < 40; i ++ ) { await aim( 'Mutant0' ); await p.tick( 10 ); } await p.release( 0 ); await p.tick( 180 ); await aim( 'Mutant0', 0.2 ); await p.tick( 5 ); await p.shot( 'dead' ); await say();
		await p.resize( 1100, 700 ); await p.tick( 30 ); await p.shot( 'smaller' ); await p.hide( 60 ); await p.resize( 1600, 900 );
		for ( const to of [ [ 32.77, 1, 33.84 ], [ 20, 1.5, 0 ], [ 0, 1.5, 20 ], [ 14, 1.5, 10 ] ] ) { await walk( to, 300 ); await p.key( 'Space' ); await say(); } await p.shot( 'elsewhere' );
		await p.ask( () => document.getElementById( 'start_game' ).click() ); await p.tick( 60 ); await p.shot( 'new-game' ); await say(); // NEW GAME once more, in the same page
		await walk( 'Mutant0', 600 ); await p.press( 0 ); for ( let i = 0; i < 20; i ++ ) { await aim( 'Mutant0' ); await p.tick( 10 ); } await p.release( 0 ); await p.shot( 'second-fight' ); await say();

	}
};

// ---- 4. a model viewer for many formats. esbuild
APPS[ 'o3dv' ] = {
	repo: 'https://github.com/kovacsv/Online3DViewer', commit: 'd025663dcdd101527e87971d9ae2cf16f02949b4', licence: 'MIT', three: 'r176', tool: 'esbuild',
	// of its development tools only esbuild is needed
	install: `node -e "const f = 'package.json', fs = require( 'fs' ), p = JSON.parse( fs.readFileSync( f ) ); p.devDependencies = { esbuild: p.devDependencies.esbuild }; fs.writeFileSync( f, JSON.stringify( p ) )" && npm install --ignore-scripts --no-audit --no-fund`,
	build: which => `${ ours( which ) ? 'sed -i "1i import \'three/inline-wasm\';" source/website/index.js && ' : '' }npm run build_website_dev && rm -rf dist && mkdir dist && cp -r website build dist/`, dist: 'dist',
	path: '/website/index.html',
	async play( p ) {

		const button = async alt => { await p.on( `.ov_toolbar_button [alt="${ alt }"], .ov_toolbar_button[alt="${ alt }"]` ); await p.tick( 50 ); }; // a view moves for 40 frames
		const say = () => p.note( 'state', () => [ location.hash.slice( - 40 ), document.querySelector( '#main_file_name' ).innerText, ...[ ...document.querySelectorAll( '.ov_property_table_row' ) ].slice( 0, 7 ).map( r => r.innerText.replace( /\s+/g, ' ' ) ) ] );
		const load = async files => { await p.ask( files => { location.hash = '#model=' + files; }, files ); await p.tick( 120 ); await say(); };
		const orbit = async () => { await p.drag( 400, 300, 600, 370 ); await p.drag( 600, 370, 340, 230 ); for ( let i = 0; i < 4; i ++ ) { await p.wheel( - 100 ); await p.tick( 2 ); } };
		await p.tick( 30 ); await p.shot( 'menu' );
		await p.on( 'a[href*="solids.obj"]' ); await p.tick( 120 ); await say(); await p.shot( 'solids' );
		for ( const [ x, y ] of [ [ 355, 318 ], [ 473, 290 ], [ 572, 318 ], [ 365, 420 ] ] ) { await p.move( x, y ); await p.tick( 3 ); await p.click( x, y ); await p.tick( 5 ); } await p.shot( 'picked' );
		await orbit(); await p.shot( 'turned' ); await button( 'Fit model to window' );
		await p.on( '.ov_panel_set_menu_button[alt="Settings"]' ); await p.tick( 5 ); await p.on( '.ov_toggle' ); await p.tick( 10 ); await p.shot( 'edges' );
		await button( 'Measure' ); await p.move( 473, 290 ); await p.tick( 3 ); await p.click( 473, 290 ); await p.tick( 3 ); await p.move( 357, 290 ); await p.tick( 3 ); await p.click( 357, 290 ); await p.tick( 5 ); await p.note( 'measured', () => document.querySelector( '.ov_measure_panel' )?.innerText ); await p.shot( 'measured' ); await button( 'Measure' );
		await button( 'Orthographic camera' ); await button( 'Set Z axis as up vector' ); await button( 'Flip up vector' ); await p.shot( 'orthographic' ); await button( 'Perspective camera' ); await button( 'Set Y axis as up vector' );
		await button( 'Dark mode' ); await p.shot( 'dark' ); await button( 'Light mode' );
		for ( const [ name, files ] of [ [ 'gltf', 'DamagedHelmet.glb' ], [ '3ds', 'cubes.3ds,assets/models/texture.png' ], [ 'fbx', 'Y_Bot.fbx' ], [ 'dae', 'X_Bot.dae' ], [ '3mf', 'rhombicuboctahedron.3mf' ], [ 'amf', 'rook.amf' ], [ 'bim', 'MultipleMeshes.bim' ], [ 'stl', 'utah_teapot.stl' ], [ 'off', 'cube.off' ], [ 'ply', 'cow.ply' ], [ 'wrl', 'extrusion3.wrl' ], [ 'car', 'car.glb' ] ] ) {

			await load( 'assets/models/' + files ); await p.shot( name ); await orbit(); await p.click( 480, 340 ); await p.tick( 5 );

		}
		await p.shot( 'car-turned' ); await p.on( '.ov_toggle' ).catch( () => {} ); await p.tick( 10 ); await p.shot( 'without-edges' );
		await p.resize( 1100, 700 ); await p.tick( 20 ); await p.shot( 'smaller' ); await p.hide( 60 ); await p.resize( 1600, 900 ); await p.tick( 20 );
		await button( 'Create snapshot' ); await p.shot( 'snapshot' ); await p.key( 'Escape' );
		await load( 'assets/models/logo.obj,assets/models/logo.mtl' ); await p.shot( 'last' );

	}
};

// ---- 4b. the same viewer with a real building: Schependomlaan, 49 MB of IFC ( buildingSMART's community samples, CC BY 4.0 ), read by web-ifc
APPS[ 'o3dv-building' ] = {
	...APPS.o3dv, like: 'o3dv', size: [ 1600, 900 ], sparse: 'screen', redraw: () => { dispatchEvent( new Event( 'resize' ) ); },
	fetch: [ [ 'building.ifc', 'https://raw.githubusercontent.com/ThatOpen/engine_web-ifc/6c1656c5e4b976381fad8a196dc645ef6ad0d92d/tests/ifcfiles/public/schependomlaan.ifc' ],
		[ 'web-ifc-api-iife.js', 'https://registry.npmjs.org/web-ifc/-/web-ifc-0.0.68.tgz' ], [ 'web-ifc.wasm', 'https://registry.npmjs.org/web-ifc/-/web-ifc-0.0.68.tgz' ] ],
	hosts: { 'https://cdn.jsdelivr.net/npm/web-ifc@0.0.68/': 'extra/', 'https://building/': 'extra/' },
	async play( p ) {

		await p.ask( () => { const f = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function () { f.call( this, { block: 'nearest' } ); }; } ); // not smoothly: that goes by the browser's own clock
		await p.tick( 10 ); await p.ask( () => { location.hash = '#model=' + location.origin + '/__1/building.ifc'; } );
		await p.tick( 10 ); await p.until( () => globalThis.WebIFC !== undefined ); await p.tick( 120 ); await p.tick( 120 ); await p.note( 'state', () => [ document.querySelector( '#main_file_name' ).innerText, ...[ ...document.querySelectorAll( '.ov_property_table_row' ) ].slice( 0, 7 ).map( r => r.innerText.replace( /\s+/g, ' ' ) ) ] ); await p.shot( 'building' );
		const orbit = async ( n, from = 0 ) => { let x = 800, y = 450; await p.move( x, y ); await p.press( 0 ); for ( let i = from; i < from + n; i ++ ) { x += Math.cos( i / 70 ) * 4; y += Math.sin( i / 45 ) * 2; await p.move( Math.round( x ), Math.round( y ) ); await p.tick( 1 ); } await p.release( 0 ); await p.tick( 1 ); }; // each frame another view
		await orbit( 300 ); await p.shot( 'turned' );
		for ( let i = 0; i < 6; i ++ ) { await p.wheel( - 100 ); await p.tick( 1 ); } await orbit( 200, 300 ); await p.shot( 'nearer' );
		for ( const [ x, y ] of [ [ 800, 450 ], [ 700, 500 ], [ 900, 400 ] ] ) { await p.click( x, y ); await p.tick( 3 ); } await p.note( 'picked', () => [ ...document.querySelectorAll( '.ov_property_table_row' ) ].slice( 0, 5 ).map( r => r.innerText.replace( /\s+/g, ' ' ) ) ); await p.shot( 'picked' );
		for ( let i = 0; i < 10; i ++ ) { await p.wheel( 100 ); await p.tick( 1 ); } await orbit( 200, 500 ); await p.shot( 'farther' );
		await p.resize( 1200, 800 ); await p.tick( 5 ); await orbit( 100 ); await p.shot( 'smaller' );

	}
};

// ---- 5. a glTF viewer. Vite 6
APPS[ 'gltf-viewer' ] = {
	repo: 'https://github.com/donmccurdy/three-gltf-viewer', commit: 'e10c599170ae0552fd74660bce15fbbe93f7f11a', licence: 'MIT', three: 'r176', tool: 'Vite 6',
	install: 'npx --yes yarn@1.22.22 install --frozen-lockfile --ignore-scripts --non-interactive --network-concurrency 2', build: 'node_modules/.bin/vite build --sourcemap', dist: 'dist',
	fetch: [ 'venice_sunset_1k.exr', 'footprint_court_2k.exr' ].map( f => [ f, 'https://storage.googleapis.com/donmccurdy-static/' + f ] ),
	hosts: { 'https://storage.googleapis.com/donmccurdy-static/': 'extra/', 'https://unpkg.com/three@0.': 'three@', 'https://models/': 'models/' }, // its decoders come from the npm package of the three it finds
	patch: [ [ 'src/viewer.js', 'new DRACOLoader(MANAGER)', 'new DRACOLoader(MANAGER).setWorkerLimit(1)' ] ], // with more the meshes come in another order each time, with stock three too
	workerReplies: true, size: [ 1280, 800 ], sparse: 'screen',
	// the package's .wasm files are assets of the bundle, which Vite sees to
	async play( p ) {

		const open = async ( files, frames = 120 ) => { // as dropped on the page
			await p.ask( async files => { const m = new Map(); for ( const f of files ) { const name = f.split( '/' ).pop(); m.set( ( files.length > 1 ? '/model/' : '/' ) + name, new File( [ await ( await fetch( '/__2/' + f ) ).arrayBuffer() ], name ) ); } VIEWER.app.load( m ); }, files );
			await p.tick( frames ); await p.note( files[ 0 ], () => { let n = 0, t = 0; VIEWER.scene && VIEWER.scene.traverse( o => { n ++; if ( o.geometry ) t += o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count; } ); return [ n, t, renderer.info.render.calls, renderer.info.memory.geometries, renderer.info.memory.textures ]; } );
		};
		const pick = ( name, value ) => p.ask( ( name, value ) => { const li = [ ...document.querySelectorAll( '.dg li.cr' ) ].find( l => l.querySelector( '.property-name' )?.textContent === name ), s = li.querySelector( 'select' ); s.value = [ ...s.options ].find( o => o.textContent === value ).value; s.dispatchEvent( new Event( 'change', { bubbles: true } ) ); }, name, value );
		const orbit = async () => { await p.drag( 500, 400, 650, 450 ); await p.tick( 20 ); for ( let i = 0; i < 3; i ++ ) { await p.wheel( - 100 ); await p.tick( 3 ); } await p.tick( 20 ); };
		await p.tick( 30 ); await p.shot( 'menu' );
		await open( [ 'Soldier.glb' ] ); await p.shot( 'soldier' ); await orbit(); await p.shot( 'soldier-turned' );
		await p.text( 'Display' ); await p.tick( 5 );
		for ( const t of [ 'skeleton', 'grid', 'wireframe', 'autoRotate' ] ) { await p.text( t ); await p.tick( 30 ); } await p.shot( 'skeleton-grid-wireframe' ); for ( const t of [ 'skeleton', 'grid', 'wireframe', 'autoRotate' ] ) { await p.text( t ); await p.tick( 5 ); }
		await open( [ 'LittlestTokyo.glb' ], 240 ); await p.shot( 'tokyo' ); await orbit(); await p.shot( 'tokyo-turned' ); // Draco
		await p.text( 'background' ); await pick( 'environment', 'Venice Sunset' ); await p.tick( 60 ); await p.shot( 'venice' );
		await open( [ 'DamagedHelmet/glTF/DamagedHelmet.gltf', 'DamagedHelmet/glTF/DamagedHelmet.bin', ...[ 'albedo', 'AO', 'emissive', 'metalRoughness', 'normal' ].map( t => `DamagedHelmet/glTF/Default_${ t }.jpg` ) ] ); await p.shot( 'helmet' );
		await pick( 'toneMapping', 'ACES Filmic' ); await pick( 'environment', 'Footprint Court (HDR Labs)' ); await p.tick( 60 ); await orbit(); await p.shot( 'helmet-court' );
		await open( [ 'coffeemat.glb' ] ); await p.shot( 'coffee-machine' ); // KTX2, meshopt
		await open( [ 'facecap.glb' ] ); await p.tick( 200 ); await p.shot( 'face' ); // morph targets
		await open( [ 'RobotExpressive/RobotExpressive.glb' ] ); await p.text( 'playAll' ); await p.tick( 120 ); await p.shot( 'robot' );
		await open( [ 'IridescentDishWithOlives.glb' ] ); await p.shot( 'olives' ); await orbit(); // transmission
		await open( [ 'ShadowmappableMesh.glb' ] ); await p.shot( 'mesh' ); await open( [ 'Horse.glb' ] ); await p.shot( 'horse' );
		await p.resize( 1000, 600 ); await p.tick( 30 ); await p.shot( 'smaller' ); await p.hide( 60 );
		await pick( 'environment', 'None' ); await p.tick( 20 ); await open( [ 'ferrari.glb' ] ); await orbit(); await p.shot( 'ferrari' );

	}
};

// ---- 6. a runner in react-three-fiber with bloom. Create React App (webpack 4 as shipped)
const BUFFERS = /<(\/?)(\w+)BufferGeometry/g, cube = f => `src/components/${ f }.js`;
APPS[ 'cuberun' ] = {
	repo: 'https://github.com/akarlsten/cuberun', commit: 'b3581ac0fbaa4293c571d8935c11cb454b29be03', licence: 'MIT', three: 'r129', tool: 'react-three-fiber 6, Create React App 4 (webpack 4)',
	install: 'npx --yes yarn@1.22.22 install --frozen-lockfile --ignore-scripts --non-interactive --network-concurrency 2', build: which => `DISABLE_ESLINT_PLUGIN=true CI=false ${ which === 'own' ? 'npx --yes --package node-linux-x64@16.20.2 node ' : '' }node_modules/.bin/react-scripts build`, dist: 'build', // its tools as shipped do not run in a node later than 16
	// webpack 4 cannot read r188 and fiber 6 and drei 5 use what it no longer has: the oldest releases that do
	upgrade: 'rm yarn.lock; npx --yes yarn@1.22.22 add react@18.2.0 react-dom@18.2.0 react-scripts@5.0.1 @react-three/fiber@8.17.10 @react-three/drei@9.121.4 --ignore-scripts --non-interactive --network-concurrency 2',
	hosts: { 'https://www.gstatic.com/draco/versioned/decoders/1.4.0/': 'three/examples/jsm/libs/draco/gltf/' },
	workerReplies: true, calm: 8, size: [ 1280, 720 ], sparse: 'screen', // calm: React works in tasks of its own
	patch: [ [ 'src/state/useStore.js', 'export { useStore, mutation }', 'globalThis.GAME = { useStore, mutation }\nexport { useStore, mutation }' ], [ cube( 'Cubes' ), 'return temp\n', 'return globalThis.CUBES = temp\n' ], [ cube( 'FixedCubes' ), 'return temp\n', 'return globalThis.FIXED = temp\n' ] ], // so that the session can see where it steers
	port: [ ...[ 'Ship', 'Cubes', 'FixedCubes', 'Ground', 'Hyperspace', 'Arch' ].map( f => [ cube( f ), BUFFERS, '<$1$2Geometry' ] ),
		...[ 'Cubes', 'FixedCubes' ].map( f => [ cube( f ), '<instancedMesh ', '<instancedMesh frustumCulled={false} ' ] ), // as in r129; now culled by a sphere worked out once
		[ cube( 'Effects' ), /import \{ SSAOPass \} .*\n/, '' ], [ cube( 'Effects' ), ' SSAOPass,', '' ], // imported, never used, gone
		[ cube( 'Effects' ), /from '(three\/examples\/jsm\/[^']*)'/g, "from '$1.js'" ], [ cube( 'Effects' ), 'renderPass attachArray="passes"', 'renderPass attach="passes-0"' ], [ cube( 'Effects' ), 'unrealBloomPass attachArray="passes"', 'unrealBloomPass attach="passes-1"' ], [ cube( 'Effects' ), 'shaderPass attachArray="passes"', 'shaderPass attach="passes-2"' ] ],
	async play( p ) {

		const steer = () => { // looks two and a half seconds ahead with each choice of key

			const { useStore, mutation: m } = GAME, ship = useStore.getState().ship.current; if ( ! ship ) return 0;
			const near = [ ...CUBES, ...FIXED ].filter( c => c.z < ship.position.z + 15 && c.z > ship.position.z - 600 ), v = Math.max( m.gameSpeed, 0.1 ) * 165, dt = 0.05; let best = - 1, choice = 0;
			for ( const key of [ 0, - 1, 1 ] ) for ( const long of key ? [ 0.1, 0.3, 0.6, 1, 1.6 ] : [ 0 ] ) {

				let x = ship.position.x, z = ship.position.z, h = m.horizontalVelocity, t = 0;
				for ( ; t < 2.5; t += dt ) { if ( t < long ) h = Math.max( - 0.7, Math.min( 0.7, h + key * 2 * dt ) ); else h = Math.abs( h ) < 2 * dt ? 0 : h - Math.sign( h ) * 2 * dt; x += h * 165 * dt; z -= v * dt; if ( Math.abs( x ) > 270 || near.some( c => Math.hypot( c.x - x, c.z - z ) < 15 ) ) break; }
				const score = t - long * 0.01 - Math.abs( x ) * 1e-4; if ( score > best + 1e-6 ) { best = score; choice = key; }

			}
			return choice;

		};
		const say = () => p.note( 'state', () => [ ...GAME.useStore.getState().ship.current.position.toArray(), GAME.mutation.gameSpeed, GAME.mutation.score, GAME.useStore.getState().level, GAME.useStore.getState().gameOver, GAME.mutation.globalColor.getHexString() ] );
		const run = async frames => { let held = 0; for ( let i = 0; i < frames; i += 6 ) { const k = await p.ask( steer ); if ( k !== held ) { if ( held ) await p.up( held < 0 ? 'KeyA' : 'KeyD' ); if ( k ) await p.down( k < 0 ? 'KeyA' : 'KeyD' ); held = k; } await p.tick( 6 ); } if ( held ) await p.up( held < 0 ? 'KeyA' : 'KeyD' ); };
		await p.tick( 60 ); await p.shot( 'menu' ); await p.on( '.game__menu-button' ); await p.tick( 60 ); await p.shot( 'started' ); await say();
		for ( const n of [ 1, 2, 3, 4, 5, 6, 7, 8 ] ) { await run( 480 ); await p.shot( 'run-' + n ); await say(); if ( n === 3 ) { await p.resize( 1000, 700 ); await p.tick( 5 ); await p.shot( 'smaller' ); await p.hide( 10 ); await p.resize( 1280, 720 ); } }
		await p.down( 'KeyD' ); await p.tick( 480 ); await p.up( 'KeyD' ); await p.shot( 'game-over' ); await say(); // into the wall
		await p.reloading( () => p.text( 'RESTART' ) ); await p.tick( 60 ); await p.on( '.game__menu-button' ); await run( 480 ); await p.shot( 'again' ); await say();

	}
};

// ---- 7. a CAD program in the browser, with a real machine open: the Voron Legacy printer as its makers publish it ( STEP, 69 MB, GPL-3.0 ). Rspack
APPS[ 'chili3d' ] = {
	repo: 'https://github.com/xiangechen/chili3d', commit: '8719c3c693ec7b5e862414b0ca336e72ae8f0406', licence: 'AGPL-3.0', three: 'r187', tool: 'Rspack 2',
	install: 'npm ci --ignore-scripts', build: 'npx rspack build --devtool source-map', dist: 'dist',
	fetch: [ [ 'legacy.step', 'https://raw.githubusercontent.com/VoronDesign/Voron-Legacy/f89a32d7e21395170373096b9fd7d5918b2facdd/CAD/VORON_Legacy_Assembly.step' ] ],
	hosts: { 'https://machine/': 'extra/' }, path: '/?url=/__0/legacy.step', size: [ 1600, 900 ], sparse: 'screen', loose: true, redraw: () => { ECO.move( 760, 600 ); }, // it draws when the mouse moves
	async play( p ) {

		const say = () => p.note( 'state', () => [ document.body.innerText.match( /Errors: \d+/ )?.[ 0 ], document.querySelector( '[class*=property]' )?.innerText.slice( 0, 200 ) ] );
		const orbit = async ( n, from = 0 ) => { let x = 760, y = 550; await p.move( x, y ); await p.down( 'ShiftLeft' ); await p.press( 1 ); for ( let i = from; i < from + n; i ++ ) { x += Math.cos( i / 70 ) * 4; y += Math.sin( i / 45 ) * 2; await p.move( Math.round( x ), Math.round( y ) ); await p.tick( 1 ); } await p.release( 1 ); await p.up( 'ShiftLeft' ); await p.tick( 1 ); };
		await p.tick( 120 ); await say(); await p.shot( 'machine' );
		await orbit( 300 ); await p.shot( 'turned' );
		for ( let i = 0; i < 100; i ++ ) { await p.move( 600 + i * 3, 450 + ( i * 7 ) % 60 ); await p.tick( 1 ); } await p.shot( 'pointed-at' ); // the part under the mouse lights up
		await p.click( 760, 560 ); await p.tick( 10 ); await say(); await p.shot( 'selected' );
		await p.key( 'Delete' ); await p.tick( 10 ); await p.shot( 'deleted' ); await p.down( 'ControlLeft' ); await p.key( 'KeyZ' ); await p.up( 'ControlLeft' ); await p.tick( 10 ); await p.shot( 'undone' );
		for ( let i = 0; i < 5; i ++ ) { await p.wheel( - 100 ); await p.tick( 1 ); } await orbit( 200, 300 ); await p.shot( 'nearer' );
		await p.resize( 1300, 800 ); await p.tick( 20 ); await orbit( 100, 500 ); await say(); await p.shot( 'smaller' );

	}
};
