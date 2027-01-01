// Scenes with the numbers that apps get, and how much of each case has to come from bundles, at least: [ draws replayed, turns kept ], nine tenths of what run.mjs --counts says.
import { cases } from './cases.mjs';

const many = ( T, n, kinds, move ) => {

	const scene = new T.Scene(), camera = new T.PerspectiveCamera( 50, 16 / 9, 0.1, 200 ), l = new T.DirectionalLight( 0xffffff, 2 ), m = []; camera.position.z = 50; l.position.set( 1, 2, 3 ); scene.add( l );
	const geos = [ new T.BoxGeometry(), new T.SphereGeometry( 0.6, 6, 4 ) ], mats = Array.from( { length: kinds }, ( _, i ) => new T.MeshStandardMaterial( { color: i * 99999, side: i % 2 ? T.DoubleSide : T.FrontSide } ) );
	for ( let i = 0; i < n; i ++ ) { const o = new T.Mesh( geos[ kinds > 1 ? i % 2 : 0 ], mats[ i % kinds ] ); o.position.set( i % 40 - 20, ( i / 40 | 0 ) - 20, i % 7 * 0.3 ); scene.add( o ); m.push( o ); }
	return { scene, camera, frame( f ) { move( f, m, camera ); } };

};

const plain = ( n, kinds, move ) => Object.assign( T => many( T, n, kinds, move ), { frames: 16 } );
export const plainCases = {
	plainStill: plain( 1200, 1, () => {} ), plainKinds: plain( 1200, 6, () => {} ), plainCamera: plain( 1200, 1, ( f, m, c ) => { c.position.x = f; c.lookAt( 0, 0, 0 ); } ), plainTurn: plain( 1200, 1, ( f, m, c ) => { c.rotation.y = f * 0.04; } ),
	plainMove: plain( 1200, 1, ( f, m ) => { for ( const o of m ) o.rotation.x += 0.1; } ), plainSome: plain( 1200, 6, ( f, m ) => { for ( let i = f; i < m.length; i += 100 ) m[ i ].position.z += 1; } ), plainShort: plain( 40, 1, () => {} ),
	plainGrows: plain( 400, 2, ( f, m ) => { if ( f > 6 ) for ( let i = 0; i < 60; i ++ ) { const o = m[ i ].clone(); o.position.z = f; m[ 0 ].parent.add( o ); } } ), plainCase: cases.allMoveOwn,
};

export const floor = {
	plainStill: [ 11700, 14000 ], plainKinds: [ 11700, 14000 ], plainCamera: [ 11700, 14000 ], plainTurn: [ 9600, 12400 ], plainMove: [ 11700, 14000 ], plainSome: [ 0, 13900 ], plainShort: [ 0, 0 ], plainGrows: [ 3300, 5600 ], plainCase: [ 0, 0 ],
	still: [ 207, 171 ], oneMoves: [ 207, 171 ], allMove: [ 207, 171 ], allMoveOwn: [ 207, 162 ], stillOwn: [ 207, 162 ], cameraMoves: [ 207, 161 ], cameraMovesOwn: [ 207, 153 ], cameraMovesKinds: [ 71, 144 ],
	culled: [ 175, 132 ], culledBack: [ 197, 149 ], parents: [ 207, 171 ], flip: [ 164, 169 ], flipAlone: [ 179, 169 ], nan: [ 207, 167 ], held: [ 207, 164 ], heldWritten: [ 207, 164 ],
	replacedMatrix: [ 207, 164 ], movedMidList: [ 198, 153 ], receiveShadow: [ 164, 166 ], isStatic: [ 207, 166 ], count: [ 155, 166 ], visible: [ 182, 152 ], otherMaterial: [ 207, 169 ], otherGeometry: [ 164, 169 ],
	twinGeometry: [ 193, 170 ], renderOrder: [ 193, 155 ], comeAndGo: [ 189, 157 ], slotReused: [ 207, 154 ], kinds: [ 207, 162 ], lines: [ 326, 261 ], transparent: [ 49, 148 ], doublePass: [ 261, 85 ],
	becomesTransparent: [ 153, 134 ], manyMaterials: [ 1147, 0 ], eachGroupItsOwn: [ 485, 415 ], groupMoved: [ 312, 408 ], customSort: [ 171, 151 ], unsorted: [ 161, 160 ], sprites: [ 326, 171 ], instances: [ 203, 171 ],
	batched: [ 207, 162 ], morphs: [ 207, 36 ], drawRange: [ 99, 136 ], attribute: [ 207, 153 ], attributeReplaced: [ 171, 153 ], indexReplaced: [ 99, 136 ], dynamic: [ 207, 0 ], becomesDynamic: [ 207, 51 ],
	geometryDisposed: [ 171, 153 ], otherDisposed: [ 99, 109 ], sharedAttributes: [ 126, 99 ], wireframe: [ 99, 136 ], color: [ 207, 51 ], colorOwn: [ 207, 155 ], colorAndBack: [ 207, 0 ], backWhileHidden: [ 193, 160 ],
	backWhileOverridden: [ 171, 129 ], texture: [ 189, 85 ], textureOwn: [ 175, 163 ], textureMatrix: [ 207, 85 ], textureDisposed: [ 171, 51 ], textureResized: [ 171, 51 ], needsUpdate: [ 171, 102 ], materialDisposed: [ 171, 136 ],
	stencil: [ 171, 151 ], stencilTarget: [ 86, 75 ], customBlending: [ 79, 54 ], nodes: [ 207, 81 ], getter: [ 207, 153 ], light: [ 207, 171 ], lightAdded: [ 99, 102 ], castShadow: [ 117, 102 ],
	shadows: [ 207, 171 ], shadowSize: [ 171, 51 ], spotMap: [ 171, 119 ], fog: [ 135, 102 ], environment: [ 63, 18 ], background: [ 207, 171 ], override: [ 153, 119 ], clipping: [ 207, 171 ],
	clippingGroup: [ 135, 129 ], toneMapping: [ 206, 171 ], resized: [ 206, 153 ], targets: [ 168, 102 ], targetResized: [ 198, 85 ], viewport: [ 207, 171 ], twoCameras: [ 405, 342 ], sameTargetTwice: [ 416, 356 ],
	twoScenes: [ 405, 333 ], otherScene: [ 189, 135 ], nested: [ 396, 324 ], nestedSame: [ 386, 324 ], transmission: [ 247, 162 ], bundleGroup: [ 148, 117 ], occlusion: [ 153, 102 ], info: [ 297, 225 ],
	callbacks: [ 188, 144 ], callbackLater: [ 163, 162 ], callbackWrites: [ 129, 0 ], callbackSwitches: [ 198, 153 ], callbackThrows: [ 161, 108 ], callbackRemoves: [ 163, 145 ], sceneCallback: [ 207, 0 ], blockRead: [ 207, 162 ],
	blockReadOnce: [ 207, 171 ], blockAsked: [ 193, 165 ], blockWritten: [ 193, 165 ], blockAskedInside: [ 183, 157 ], fieldsStandard: [ 941, 380 ], fieldsStandardOwn: [ 1026, 898 ], fieldsStandardMaps: [ 770, 380 ], fieldsStandardMapsOwn: [ 873, 592 ],
	fieldsPhysicalPlain: [ 905, 8 ], fieldsPhysicalPlainOwn: [ 679, 797 ], fieldsPhysical: [ 923, 0 ], fieldsPhysicalOwn: [ 1018, 0 ], fieldsPhysicalMaps: [ 797, 0 ], fieldsPhysicalMapsOwn: [ 934, 0 ], fieldsPhong: [ 941, 364 ], fieldsPhongOwn: [ 1026, 898 ],
	fieldsBasic: [ 941, 575 ], fieldsBasicOwn: [ 1026, 907 ], fieldsLambert: [ 941, 396 ], fieldsLambertOwn: [ 1026, 899 ], fieldsToon: [ 923, 8 ], fieldsToonOwn: [ 998, 851 ], fieldsMatcap: [ 923, 8 ], fieldsMatcapOwn: [ 1004, 782 ],
	fieldsNormal: [ 986, 623 ], fieldsNormalOwn: [ 1026, 909 ], fieldsLine: [ 959, 704 ], fieldsLineOwn: [ 1041, 910 ], fieldsDashed: [ 959, 656 ], fieldsDashedOwn: [ 1041, 909 ], fieldsPoints: [ 959, 688 ], fieldsPointsOwn: [ 1041, 910 ],
};
