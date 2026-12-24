// no library: the harness itself, with something for every kernel
export default ( { THREE, renderer } ) => {

	const r = renderer(); r.shadowMap.enabled = true;
	const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera( 50, 16 / 9, 0.1, 100 ); camera.position.z = 12;
	const light = new THREE.DirectionalLight(); light.position.set( 3, 5, 8 ); light.castShadow = true; scene.add( light );
	const geo = new THREE.TorusKnotGeometry( 0.4, 0.1, 32, 6 ), mat = new THREE.MeshStandardMaterial();
	const ms = []; for ( let i = 0; i < 60; i ++ ) { const m = new THREE.Mesh( geo, mat ); m.position.set( i % 10 - 4.5, ( i / 10 | 0 ) - 2.5, 0 ); m.castShadow = m.receiveShadow = true; scene.add( m ); ms.push( m ); }
	return { scene, camera, frame( f ) { ms.forEach( ( m, i ) => { m.rotation.y = f * 0.1 + i; } ); if ( f === 10 ) scene.remove( ms.pop() ); r.render( scene, camera ); }, dispose() { geo.dispose(); mat.dispose(); light.dispose(); } };

};
