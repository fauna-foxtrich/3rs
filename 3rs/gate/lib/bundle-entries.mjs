// The apps the bundle check builds. Changing this list changes what is measured: bump VERSION so that cached
// results of the reference commit are not compared with a different list.
export const VERSION = 1;
export const ENTRIES = {
	'Object3D only': "import { Object3D } from 'SRC/Three.Core.js'; console.log( new Object3D() );",
	'Scene+Mesh+BoxGeometry+camera': "import { Scene, Mesh, BoxGeometry, MeshBasicMaterial, PerspectiveCamera } from 'SRC/Three.Core.js'; const s = new Scene(); s.add( new Mesh( new BoxGeometry(), new MeshBasicMaterial() ) ); s.add( new PerspectiveCamera() ); s.updateMatrixWorld(); console.log( s );",
	'+Raycaster': "import { Scene, Mesh, BoxGeometry, MeshBasicMaterial, Raycaster } from 'SRC/Three.Core.js'; const s = new Scene(); s.add( new Mesh( new BoxGeometry(), new MeshBasicMaterial() ) ); console.log( new Raycaster().intersectObject( s ) );",
	'+AnimationMixer': "import { Scene, AnimationMixer } from 'SRC/Three.Core.js'; console.log( new AnimationMixer( new Scene() ) );",
	'WebGLRenderer app': "import { WebGLRenderer, Scene, Mesh, BoxGeometry, MeshStandardMaterial, PerspectiveCamera, DirectionalLight } from 'SRC/Three.js'; const r = new WebGLRenderer(); const s = new Scene(); s.add( new Mesh( new BoxGeometry(), new MeshStandardMaterial() ) ); s.add( new DirectionalLight() ); r.render( s, new PerspectiveCamera() );",
};
