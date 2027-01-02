// Scenes for check.mjs and gpu.mjs: programs as those of ../webgpu-reads/cases.mjs
import { base } from '../webgpu-reads/cases.mjs';

const colours = [ 0xff4020, 0x20ff40, 0x4020ff, 0xffff20, 0x20ffff, 0xff20ff ];
const mats = ( T, o = {} ) => i => new T.MeshStandardMaterial( { color: colours[ i % 6 ], roughness: 0.3 + i * 0.1, ...o } );
const orders = ( m, l ) => m.forEach( ( o, i ) => { o.renderOrder = l[ i ]; } );
const move = m => m.forEach( ( o, i ) => { o.rotation.y += 0.2 + i * 0.05; o.position.y = Math.sin( i + o.rotation.y ); } );

const solid = order => T => { // opaque, one mirrored, moving, changing colour, and at frame 3 another geometry

	const b = base( T, 6, { mat: mats( T ) } ); b.m[ 4 ].scale.x = - 1; orders( b.m, order );
	return { ...b, frame( f ) { move( b.m ); b.m[ 1 ].material.color.setHex( colours[ ( f + 1 ) % 6 ] ); b.m[ 0 ].material.color.setHex( colours[ f % 6 ] ); if ( f === 3 ) { const g = new T.BoxGeometry( 1, 2, 0.5 ); for ( const o of b.m ) o.geometry = g; } } };

};
const group = kind => T => { const b = base( T, 6, { mat: mats( T ) } ), g = new T[ kind ](); g.add( b.m[ 1 ], b.m[ 2 ] ); b.scene.add( g ); return b; };
const twins = ( x, y ) => T => { const b = base( T, 3, { mat: mats( T ) } ); b.m[ 1 ].position.copy( b.m[ 0 ].position ); b.m[ 1 ].material = new T.MeshBasicMaterial( { color: 0xffffff } ); orders( b.m, [ x, y, 3 ] ); return b; };
const between = ( x, y ) => T => { const b = base( T, 3, { mat: mats( T ) } ); b.m[ 1 ].material.depthTest = false; b.m.forEach( o => { o.position.x *= 0.3; } ); orders( b.m, [ x, y, 3 ] ); return b; };
const equalDepth = ( x, y ) => T => { const b = base( T, 3, { mat: i => i ? new T.MeshBasicMaterial( { color: colours[ i ], depthFunc: T.EqualDepth } ) : mats( T )( 0 ) } ); for ( const o of b.m ) o.position.set( 0, 0, 0 ); orders( b.m, [ 0, x, y ] ); return b; };

export const scenes = {
	solid: solid( [ 0, 1, 2, 3, 4, 5 ] ), solidSwapped: solid( [ 0, 2, 1, 3, 5, 4 ] ),
	glass( T ) { const b = base( T, 4, { mat: mats( T, { transparent: true, opacity: 0.5 } ) } ); b.m.forEach( ( o, i ) => { o.position.set( i * 0.3, 0, i * 0.4 ); } ); return { ...b, frame() { move( b.m ); } }; },
	shadows( T ) { const b = base( T, 5, { shadow: true, mat: mats( T ) } ), floor = new T.Mesh( new T.BoxGeometry( 12, 0.2, 6 ), new T.MeshPhongMaterial( { color: 0x888888 } ) ); floor.position.y = - 1.5; floor.receiveShadow = true; b.scene.add( floor ); return { ...b, frame() { move( b.m ); } }; },
	group: group( 'Group' ), bundleGroup: group( 'BundleGroup' ),
	twins: twins( 0, 1 ), twinsSwapped: twins( 1, 0 ), between: between( 0, 1 ), betweenSwapped: between( 1, 0 ), equalDepth: equalDepth( 1, 2 ), equalDepthSwapped: equalDepth( 2, 1 )
};
