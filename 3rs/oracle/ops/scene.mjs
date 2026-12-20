// Scene-graph ops. Trees are described as flat node lists (see buildNodes in lib/build.mjs).
import * as THREE from 'three';
import { Rng } from '../lib/prng.mjs';
import { buildNodes, applyTRS, a3, a4 } from '../lib/build.mjs';

const { Vector3, Quaternion, Matrix4, Euler, Object3D } = THREE;
const PI = Math.PI;
const els = m => m.elements.slice();
const v3 = a => new Vector3( a[ 0 ], a[ 1 ], a[ 2 ] );
const trsOf = o => ( { position: a3( o.position ), quaternion: a4( o.quaternion ), scale: a3( o.scale ) } );

// Local-transform method calls replayed in order by Object3D.transformOps.
const LOCAL = {
	rotateX: ( o, a ) => o.rotateX( a ), rotateY: ( o, a ) => o.rotateY( a ), rotateZ: ( o, a ) => o.rotateZ( a ),
	rotateOnAxis: ( o, axis, a ) => o.rotateOnAxis( v3( axis ), a ),
	rotateOnWorldAxis: ( o, axis, a ) => o.rotateOnWorldAxis( v3( axis ), a ),
	translateX: ( o, d ) => o.translateX( d ), translateY: ( o, d ) => o.translateY( d ), translateZ: ( o, d ) => o.translateZ( d ),
	translateOnAxis: ( o, axis, d ) => o.translateOnAxis( v3( axis ), d ),
	applyQuaternion: ( o, q ) => o.applyQuaternion( new Quaternion( ...q ) ),
	applyMatrix4: ( o, m ) => o.applyMatrix4( new Matrix4().fromArray( m ) ),
	setRotationFromAxisAngle: ( o, axis, a ) => o.setRotationFromAxisAngle( v3( axis ), a ),
	setRotationFromEuler: ( o, e ) => o.setRotationFromEuler( new Euler( ...e ) ),
	setRotationFromMatrix: ( o, m ) => o.setRotationFromMatrix( new Matrix4().fromArray( m ) ),
	setRotationFromQuaternion: ( o, q ) => o.setRotationFromQuaternion( new Quaternion( ...q ) ),
	lookAt: ( o, p ) => o.lookAt( v3( p ) ),
};

const C = ( inputs, expected, run, tol = 'ulp' ) => ( { tol, sig: { kind: 'custom', inputs, expected }, run } );

export const ops = {
	'SceneGraph.updateMatrixWorld': C( '{nodes}', '{matrix: [m4 per node], matrixWorld: [m4 per node]}', ( { nodes } ) => {

		const o = buildNodes( nodes ); o[ 0 ].updateMatrixWorld();
		return { matrix: o.map( x => els( x.matrix ) ), matrixWorld: o.map( x => els( x.matrixWorld ) ) };

	} ),
	'SceneGraph.worldTransforms': C( '{nodes}', '[{position: v3, quaternion: quat, scale: v3, direction: v3} per node]  (getWorldPosition/Quaternion/Scale/Direction)', ( { nodes } ) => {

		const o = buildNodes( nodes ); o[ 0 ].updateMatrixWorld();
		return o.map( x => ( { position: a3( x.getWorldPosition( new Vector3() ) ), quaternion: a4( x.getWorldQuaternion( new Quaternion() ) ),
			scale: a3( x.getWorldScale( new Vector3() ) ), direction: a3( x.getWorldDirection( new Vector3() ) ) } ) );

	} ),
	'SceneGraph.attach': C( '{nodes, child: idx, parent: idx}', '{child: {position, quaternion, scale}, matrixWorld: [m4 per node]}  (root.updateMatrixWorld(); nodes[parent].attach(nodes[child]); root.updateMatrixWorld())', ( { nodes, child, parent } ) => {

		const o = buildNodes( nodes ); o[ 0 ].updateMatrixWorld();
		o[ parent ].attach( o[ child ] ); o[ 0 ].updateMatrixWorld();
		return { child: trsOf( o[ child ] ), matrixWorld: o.map( x => els( x.matrixWorld ) ) };

	} ),
	'SceneGraph.add': C( '{nodes, child: idx, parent: idx}', '{matrixWorld: [m4 per node]}  (plain re-parent with add(): local TRS kept)', ( { nodes, child, parent } ) => {

		const o = buildNodes( nodes ); o[ 0 ].updateMatrixWorld();
		o[ parent ].add( o[ child ] ); o[ 0 ].updateMatrixWorld();
		return { matrixWorld: o.map( x => els( x.matrixWorld ) ) };

	} ),
	'SceneGraph.lookAt': C( '{nodes, node: idx, target: v3}', '{quaternion: quat, matrixWorld: m4}  (world-space target; cameras look down -Z)', ( { nodes, node, target } ) => {

		const o = buildNodes( nodes ); o[ node ].lookAt( v3( target ) ); o[ 0 ].updateMatrixWorld();
		return { quaternion: a4( o[ node ].quaternion ), matrixWorld: els( o[ node ].matrixWorld ) };

	}, 'cond' ),
	'SceneGraph.localToWorld': C( '{nodes, node: idx, point: v3}', 'v3', ( { nodes, node, point } ) => a3( buildNodes( nodes )[ node ].localToWorld( v3( point ) ) ) ),
	'SceneGraph.worldToLocal': C( '{nodes, node: idx, point: v3}', 'v3', ( { nodes, node, point } ) => a3( buildNodes( nodes )[ node ].worldToLocal( v3( point ) ) ) ),
	'Object3D.transformOps': C( '{position, quaternion, scale, ops: [[methodName, ...args]]}', '{position, quaternion, rotation: euler, scale, matrix: m4}', inp => {

		const o = applyTRS( new Object3D(), inp );
		for ( const [ name, ...args ] of inp.ops ) LOCAL[ name ]( o, ...args );
		o.updateMatrix();
		return { ...trsOf( o ), rotation: [ o.rotation.x, o.rotation.y, o.rotation.z, o.rotation.order ], matrix: els( o.matrix ) };

	}, 'cond' ),
};

// ---------------------------------------------------------------- generation

const ID = { position: [ 0, 0, 0 ], quaternion: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] };

export function randomTRS( r, { uniform = 0.5, negative = 0.1, euler = 0.25 } = {} ) {

	let scale = r.bool( uniform ) ? Array( 3 ).fill( r.f( 0.5, 2 ) ) : r.vec( 3, 0.5, 2 );
	if ( r.bool( negative ) ) scale[ r.int( 0, 2 ) ] *= - 1;
	const t = { position: r.vec( 3, - 5, 5 ) };
	if ( r.bool( euler ) ) t.euler = [ ...r.vec( 3, - PI, PI ), r.pick( [ 'XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY' ] ) ]; else t.quaternion = r.unit( 4 );
	t.scale = scale;
	return t;

}

function randomTree( r, n, opts ) {

	const nodes = [];
	for ( let i = 0; i < n; i ++ ) nodes.push( { parent: i === 0 ? - 1 : ( opts && opts.chain ? i - 1 : r.int( 0, i - 1 ) ), ...randomTRS( r, opts ) } );
	return nodes;

}

const isAncestor = ( nodes, a, b ) => { for ( let p = b; p >= 0; p = nodes[ p ].parent ) if ( p === a ) return true; return false; }; // a is b or above b

export function generate() {

	const sg = [], o3 = [], push = ( list, op, inputs, ...tags ) => list.push( { op, inputs, tags } );
	const r = new Rng( 'SceneGraph' );
	const HAND = [
		[ { parent: - 1, ...ID } ],
		[ { parent: - 1, ...ID }, { parent: 0, position: [ 1, 2, 3 ], quaternion: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] }, { parent: 1, position: [ 1, 0, 0 ], quaternion: [ 0, Math.SQRT1_2, 0, Math.SQRT1_2 ], scale: [ 2, 2, 2 ] } ],
		[ { parent: - 1, position: [ 0, 0, 0 ], quaternion: [ 0, 0, 0, 1 ], scale: [ 1, - 1, 1 ] }, { parent: 0, position: [ 0, 1, 0 ], euler: [ PI / 2, 0, 0, 'XYZ' ], scale: [ 1, 2, 3 ] }, { parent: 0, position: [ - 1, 0, 0 ], euler: [ 0, PI / 2, 0, 'ZYX' ], scale: [ 1, 1, 1 ] }, { parent: 1, position: [ 0, 0, 1 ], quaternion: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
		[ { parent: - 1, position: [ 1, 1, 1 ], quaternion: [ 0, 0, 0, 1 ], scale: [ 0, 0, 0 ] }, { parent: 0, position: [ 1, 2, 3 ], quaternion: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] }, { parent: 0, ...ID } ],
		[ { parent: - 1, position: [ 1e6, - 1e6, 1e-6 ], quaternion: [ 0, 0, 0, 1 ], scale: [ 1e3, 1e-3, 1 ] }, { parent: 0, position: [ 1e-3, 1e3, 0 ], quaternion: [ 0.5, 0.5, 0.5, 0.5 ], scale: [ 1, 1, 1 ] } ],
	];
	const trees = HAND.map( t => [ t, 'edge' ] );
	for ( let i = 0; i < 14; i ++ ) trees.push( [ randomTree( r, r.int( 3, 8 ) ), 'random' ] );
	for ( let i = 0; i < 3; i ++ ) trees.push( [ randomTree( r, 6, { chain: true } ), 'random' ] );
	for ( let i = 0; i < 3; i ++ ) trees.push( [ randomTree( r, 5, { uniform: 1, negative: 0, euler: 0 } ), 'random' ] ); // rigid+uniform scale: attach() is lossless here

	for ( const [ nodes, tag ] of trees ) {

		push( sg, 'SceneGraph.updateMatrixWorld', { nodes }, tag );
		push( sg, 'SceneGraph.worldTransforms', { nodes }, tag );
		const n = nodes.length;
		for ( let k = 0; k < 2 && n > 1; k ++ ) {

			const node = r.int( 0, n - 1 );
			push( sg, 'SceneGraph.localToWorld', { nodes, node, point: r.vec( 3, - 5, 5 ) }, tag );
			push( sg, 'SceneGraph.worldToLocal', { nodes, node, point: r.vec( 3, - 5, 5 ) }, tag );
			push( sg, 'SceneGraph.lookAt', { nodes: k === 1 ? nodes.map( ( x, i ) => i === node ? { ...x, type: 'PerspectiveCamera' } : x ) : nodes, node, target: r.vec( 3, - 8, 8 ) }, tag );

		}

		if ( n >= 3 ) for ( let k = 0, tries = 0; k < 2 && tries < 50; tries ++ ) {

			const child = r.int( 1, n - 1 ), parent = r.int( 0, n - 1 );
			if ( isAncestor( nodes, child, parent ) ) continue; // would create a cycle
			push( sg, 'SceneGraph.attach', { nodes, child, parent }, tag );
			if ( k === 0 ) push( sg, 'SceneGraph.add', { nodes, child, parent }, tag );
			k ++;

		}

	}

	// lookAt degenerate: target at the node's own world position; target straight along up.
	push( sg, 'SceneGraph.lookAt', { nodes: HAND[ 1 ], node: 1, target: [ 1, 2, 3 ] }, 'edge', 'hand' );
	push( sg, 'SceneGraph.lookAt', { nodes: HAND[ 1 ], node: 1, target: [ 1, 9, 3 ] }, 'edge', 'hand' );
	push( sg, 'SceneGraph.lookAt', { nodes: HAND[ 1 ], node: 1, target: [ 1, - 9, 3 ] }, 'edge', 'hand' );
	push( sg, 'SceneGraph.lookAt', { nodes: [ { parent: - 1, type: 'PerspectiveCamera', position: [ 0, 0, 5 ], quaternion: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ], node: 0, target: [ 0, 0, 0 ] }, 'edge', 'hand' );

	const q = new Rng( 'Object3D.transformOps' );
	const rotM = () => new Matrix4().makeRotationFromQuaternion( new Quaternion( ...q.unit( 4 ) ) ).elements.slice();
	const trsM = () => new Matrix4().compose( v3( q.vec( 3, - 3, 3 ) ), new Quaternion( ...q.unit( 4 ) ), v3( q.vec( 3, 0.5, 2 ) ) ).elements.slice();
	const mkOp = name => {

		switch ( name ) {

			case 'rotateX': case 'rotateY': case 'rotateZ': return [ name, q.f( - PI, PI ) ];
			case 'rotateOnAxis': case 'rotateOnWorldAxis': case 'setRotationFromAxisAngle': return [ name, q.unit( 3 ), q.f( - PI, PI ) ];
			case 'translateX': case 'translateY': case 'translateZ': return [ name, q.f( - 5, 5 ) ];
			case 'translateOnAxis': return [ name, q.unit( 3 ), q.f( - 5, 5 ) ];
			case 'applyQuaternion': case 'setRotationFromQuaternion': return [ name, q.unit( 4 ) ];
			case 'applyMatrix4': return [ name, trsM() ];
			case 'setRotationFromEuler': return [ name, [ ...q.vec( 3, - PI, PI ), q.pick( [ 'XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY' ] ) ] ];
			case 'setRotationFromMatrix': return [ name, rotM() ];
			case 'lookAt': return [ name, q.vec( 3, - 8, 8 ) ];

		}

	};
	const names = Object.keys( LOCAL );
	for ( const name of names ) for ( let i = 0; i < 3; i ++ ) push( o3, 'Object3D.transformOps', { ...randomTRS( q, { euler: 0 } ), ops: [ mkOp( name ) ] }, 'random' );
	for ( let i = 0; i < 12; i ++ ) { const ops = []; for ( let k = q.int( 2, 6 ); k > 0; k -- ) ops.push( mkOp( q.pick( names ) ) ); push( o3, 'Object3D.transformOps', { ...randomTRS( q, { euler: 0 } ), ops }, 'random' ); }
	push( o3, 'Object3D.transformOps', { ...ID, ops: [] }, 'edge', 'hand' );
	push( o3, 'Object3D.transformOps', { ...ID, ops: [ [ 'rotateX', PI ], [ 'rotateY', PI ], [ 'rotateZ', PI ] ] }, 'edge', 'hand' );
	push( o3, 'Object3D.transformOps', { ...ID, ops: [ [ 'lookAt', [ 0, 0, 0 ] ] ] }, 'edge', 'hand' );
	push( o3, 'Object3D.transformOps', { ...ID, ops: [ [ 'lookAt', [ 0, 5, 0 ] ] ] }, 'edge', 'hand' );
	push( o3, 'Object3D.transformOps', { ...ID, ops: [ [ 'rotateY', PI / 2 ], [ 'translateZ', 1 ] ] }, 'edge', 'hand' );

	return [ { area: 'scene', file: 'SceneGraph', cases: sg }, { area: 'scene', file: 'Object3D', cases: o3 } ];

}
