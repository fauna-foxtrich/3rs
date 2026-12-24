// three-bvh-csg: two brushes, all operations, materials, moved between evaluations
import * as THREE from 'three';
import { Brush, Evaluator, Operation, OperationGroup, ADDITION, SUBTRACTION, INTERSECTION, DIFFERENCE, HOLLOW_SUBTRACTION } from 'three-bvh-csg';
import { stage, field } from './_kit.js';
export default ctx => {

	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene );
	const ma = new THREE.MeshStandardMaterial( { color: 0xff8800 } ), mb = new THREE.MeshStandardMaterial( { color: 0x0088ff } );
	const a = new Brush( new THREE.SphereGeometry( 1.2, 16, 12 ), ma ), b = new Brush( new THREE.BoxGeometry( 1.4, 1.4, 1.4 ), mb ); b.position.set( 0.5, 0.5, 0.5 ); a.updateMatrixWorld(); b.updateMatrixWorld();
	const ev = new Evaluator(), out = [];
	[ ADDITION, SUBTRACTION, INTERSECTION, DIFFERENCE, HOLLOW_SUBTRACTION ].forEach( ( op, i ) => { const r = new Brush( new THREE.BufferGeometry(), new THREE.MeshStandardMaterial() ); r.name = 'op' + i; r.position.x = i * 3 - 6; ev.evaluate( a, b, op, r ); scene.add( r ); out.push( [ op, r ] ); } );
	const root = new Operation( new THREE.BoxGeometry( 2, 0.5, 2 ), ma ), holes = new OperationGroup(); root.name = 'root';
	for ( let i = 0; i < 4; i ++ ) { const h = new Operation( new THREE.CylinderGeometry( 0.2, 0.2, 2, 12 ), mb ); h.operation = SUBTRACTION; h.position.set( i % 2 - 0.5, 0, ( i >> 1 ) - 0.5 ); holes.add( h ); }
	root.add( holes ); const hier = ev.evaluateHierarchy( root ); hier.position.y = - 2.4; hier.name = 'hier'; scene.add( hier );
	return { scene, camera, frames: 12, frame( f ) {

		f0.move( f ); b.rotation.y = f * 0.2; b.updateMatrixWorld();
		if ( f % 3 === 0 ) for ( const [ op, r ] of out ) { ev.evaluate( a, b, op, r ); ctx.note( 'n', [ r.geometry.attributes.position.count, r.geometry.drawRange.count ] ); }
		renderer.render( scene, camera ); if ( f === 7 ) ctx.pick( camera, scene );

	}, dispose() { f0.dispose(); for ( const [ , r ] of out ) { r.geometry.dispose(); [ r.material ].flat().forEach( m => m.dispose() ); r.removeFromParent(); } hier.geometry.dispose(); a.geometry.dispose(); b.geometry.dispose(); ma.dispose(); mb.dispose(); s.light.dispose(); } };

};
