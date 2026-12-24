// updateMatrixWorld overridden after the first update: on the object, its class, a user's class, Mesh.prototype, Object3D.prototype, by a new prototype
const T = await import( process.argv[ 2 ] + '/src/Three.js' );
const up = function ( f ) { this.position.y += 1; T.Object3D.prototype.updateMatrixWorld.call( this, f ); };
const base = T.Object3D.prototype.updateMatrixWorld;
class U extends T.Mesh {} class W extends T.Mesh { updateMatrixWorld( f ) { this.position.y += 1; super.updateMatrixWorld( f ); } }
for ( const [ n, C, f, undo ] of [
	[ 'own property', T.Mesh, o => { o.updateMatrixWorld = up; } ], [ 'user class prototype', U, () => { U.prototype.updateMatrixWorld = up; } ],
	[ 'setPrototypeOf', T.Mesh, o => Object.setPrototypeOf( o, W.prototype ) ], [ '__proto__', T.Mesh, o => { o.__proto__ = W.prototype; } ], [ 'setPrototypeOf before any update', T.Mesh, null ],
	[ 'Mesh.prototype', T.Mesh, () => { T.Mesh.prototype.updateMatrixWorld = up; }, () => { delete T.Mesh.prototype.updateMatrixWorld; } ],
	[ 'Object3D.prototype', T.Mesh, () => { T.Object3D.prototype.updateMatrixWorld = function ( f ) { this.position.y += 1; base.call( this, f ); }; }, () => { T.Object3D.prototype.updateMatrixWorld = base; } ] ] ) {
	const s = new T.Scene(), o = new C(), k = new T.Object3D(); o.add( k ); s.add( o ); if ( f === null ) Object.setPrototypeOf( o, W.prototype ); s.updateMatrixWorld(); if ( f ) f( o ); s.updateMatrixWorld(); s.updateMatrixWorld();
	console.log( n, o.position.y, o.matrixWorld.elements[ 13 ], k.matrixWorld.elements[ 13 ] ); if ( undo ) undo();
}
