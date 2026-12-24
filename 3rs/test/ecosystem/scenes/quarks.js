// three.quarks: the batched renderer with a sprite burst, trails and mesh particles; systems stopped, cloned, serialised and disposed
import * as THREE from 'three';
import { BatchedRenderer, ParticleSystem, RenderMode, ConstantValue, IntervalValue, ConstantColor, ConeEmitter, SphereEmitter, SizeOverLife, PiecewiseBezier, Bezier, Vector4 as V4, RotationOverLife, ApplyForce, Vector3 as V3, ColorOverLife, ColorRange, QuarksLoader, QuarksUtil } from 'three.quarks';
import { stage, field } from './_kit.js';
export default ctx => {

	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene ), br = new BatchedRenderer(); br.name = 'quarks'; scene.add( br );
	const tex = new THREE.DataTexture( new Uint8Array( 64 ).fill( 200 ), 4, 4 ); tex.needsUpdate = true;
	const mk = ( mode, more = {} ) => { const p = new ParticleSystem( { duration: 0.3, looping: true, startLife: new IntervalValue( 0.1, 0.4 ), startSpeed: new ConstantValue( 4 ), startSize: new IntervalValue( 0.1, 0.4 ), startColor: new ConstantColor( new V4( 1, 0.6, 0.2, 1 ) ), worldSpace: true, emissionOverTime: new ConstantValue( 120 ), emissionBursts: [ { time: 0.05, count: new ConstantValue( 20 ), cycle: 1, interval: 0.01, probability: 1 } ], shape: new ConeEmitter( { radius: 0.3, angle: 0.4 } ), material: new THREE.MeshBasicMaterial( { map: tex, transparent: true, blending: THREE.AdditiveBlending } ), renderMode: mode, renderOrder: 1, ...more } ); p.addBehavior( new SizeOverLife( new PiecewiseBezier( [ [ new Bezier( 1, 0.9, 0.4, 0 ), 0 ] ] ) ) ); p.emitter.name = 'ps' + mode; return p; };
	const a = mk( RenderMode.BillBoard ), b = mk( RenderMode.Trail, { rendererEmitterSettings: { startLength: new ConstantValue( 8 ), followLocalOrigin: false } } ), c = mk( RenderMode.Mesh, { instancingGeometry: new THREE.BoxGeometry(), material: new THREE.MeshStandardMaterial(), startRotation: new ConstantValue( 0 ), shape: new SphereEmitter( { radius: 0.5 } ) } );
	const all = [ a, b, c ]; all.forEach( ( p, i ) => { p.emitter.position.x = i * 2 - 2; f0.g.add( p.emitter ); br.addSystem( p ); } );
	let copy = null;
	return { scene, camera, frames: 40, frame( f ) {

		f0.move( f ); a.emitter.rotation.x = f * 0.1; if ( f === 12 ) { copy = a.emitter.clone(); copy.position.y = 1; scene.add( copy ); br.addSystem( copy.system ); } if ( f === 20 ) b.pause(); if ( f === 26 ) b.play(); if ( f === 30 ) c.dispose();
		if ( f === 15 ) ctx.note( 'json', JSON.stringify( a.emitter.toJSON() ).length );
		br.update( 1 / 60 ); renderer.render( scene, camera ); ctx.note( 'n', all.map( p => p.particleNum ) ); if ( f === 18 ) ctx.pick( camera, f0.g );

	}, dispose() { a.dispose(); b.dispose(); if ( copy ) copy.system.dispose(); br.batches.forEach( x => x.dispose() ); f0.dispose(); tex.dispose(); s.light.dispose(); } };

};
