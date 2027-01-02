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
	still: [ 207, 171 ], oneMoves: [ 207, 171 ], allMove: [ 207, 171 ], allMoveOwn: [ 207, 162 ], stillOwn: [ 207, 162 ], cameraMoves: [ 207, 170 ], cameraMovesOwn: [ 207, 161 ], cameraMovesKinds: [ 71, 162 ], culled: [ 175, 141 ],
	culledBack: [ 197, 149 ], parents: [ 207, 171 ], flip: [ 164, 169 ], flipAlone: [ 179, 169 ], nan: [ 207, 167 ], held: [ 207, 164 ], heldWritten: [ 207, 164 ], replacedMatrix: [ 207, 164 ], ownAccessor: [ 207, 164 ],
	movedMidList: [ 198, 153 ], receiveShadow: [ 164, 166 ], isStatic: [ 207, 166 ], count: [ 155, 166 ], visible: [ 182, 152 ], otherMaterial: [ 207, 169 ], otherGeometry: [ 164, 169 ], twinGeometry: [ 193, 170 ],
	renderOrder: [ 193, 162 ], comeAndGo: [ 189, 157 ], slotReused: [ 207, 156 ], kinds: [ 207, 162 ], lines: [ 326, 261 ], transparent: [ 49, 160 ], doublePass: [ 261, 85 ], becomesTransparent: [ 153, 136 ],
	manyMaterials: [ 1147, 0 ], eachGroupItsOwn: [ 485, 415 ], groupMoved: [ 312, 408 ], customSort: [ 171, 161 ], unsorted: [ 161, 160 ], sprites: [ 326, 171 ], instances: [ 203, 171 ], instancesMore: [ 260, 171 ],
	batched: [ 207, 162 ], morphs: [ 207, 36 ], drawRange: [ 99, 136 ], attribute: [ 207, 153 ], attributeReplaced: [ 171, 153 ], indexReplaced: [ 99, 136 ], indexTurned: [ 171, 153 ], dynamic: [ 207, 0 ],
	becomesDynamic: [ 207, 51 ], becomesDynamicQuietly: [ 207, 164 ], geometryDisposed: [ 171, 153 ], otherDisposed: [ 99, 109 ], sharedAttributes: [ 126, 99 ], wireframe: [ 99, 136 ], color: [ 207, 51 ], colorOwn: [ 207, 155 ],
	colorAndBack: [ 207, 0 ], backWhileHidden: [ 193, 160 ], backWhileOverridden: [ 171, 129 ], backWhileDeclined: [ 171, 113 ], texture: [ 189, 119 ], declinedAfterMoves: [ 171, 113 ], video: [ 207, 0 ], textureOwn: [ 175, 166 ],
	texturesEach: [ 224, 160 ], texturesLate: [ 171, 144 ], texturesLateStale: [ 135, 111 ], textureTransform: [ 661, 567 ], staleUntilMoved: [ 207, 167 ], textureAutoUpdate: [ 207, 168 ], textureMatrix: [ 207, 85 ],
	textureDisposed: [ 171, 153 ], textureResized: [ 171, 153 ], needsUpdate: [ 171, 102 ], materialDisposed: [ 171, 136 ], stencil: [ 171, 151 ], stencilBegins: [ 160, 157 ], offsetBegins: [ 171, 160 ], stencilTarget: [ 95, 108 ],
	coverage: [ 90, 140 ], customBlending: [ 79, 54 ], nodes: [ 207, 81 ], nodeAdded: [ 193, 156 ], nodesPerObject: [ 207, 0 ], sharedTexture: [ 207, 171 ], getter: [ 207, 153 ], light: [ 207, 171 ], lightAdded: [ 99, 102 ],
	castShadow: [ 117, 102 ], shadows: [ 207, 171 ], shadowSize: [ 171, 153 ], spotMap: [ 171, 119 ], spotMapOwn: [ 171, 97 ], fog: [ 135, 102 ], environment: [ 63, 18 ], environmentOwn: [ 188, 97 ], environmentTurns: [ 224, 128 ],
	envMapBegins: [ 207, 160 ], envMaps: [ 209, 0 ], envMapsPhong: [ 193, 168 ], background: [ 207, 171 ], override: [ 153, 119 ], clipping: [ 207, 171 ], clippingGroup: [ 135, 131 ], clippingMoved: [ 164, 148 ],
	clippingGrows: [ 121, 149 ], toneMapping: [ 206, 171 ], resized: [ 206, 153 ], targets: [ 168, 102 ], targetResized: [ 198, 136 ], viewport: [ 207, 171 ], twoCameras: [ 405, 342 ], sameTargetTwice: [ 416, 356 ],
	twoScenes: [ 405, 333 ], otherScene: [ 189, 135 ], nested: [ 396, 324 ], nestedSame: [ 386, 324 ], viewportCopy: [ 247, 180 ], transmission: [ 247, 162 ], bundleGroup: [ 148, 117 ], occlusion: [ 153, 102 ], info: [ 297, 225 ],
	callbacks: [ 188, 144 ], callbackLooks: [ 198, 162 ], callbackLater: [ 163, 162 ], callbackWrites: [ 129, 0 ], callbackShared: [ 198, 153 ], callbackShared2: [ 198, 151 ], callbackSwitches: [ 198, 153 ],
	callbackThrows: [ 161, 108 ], callbackRemoves: [ 163, 145 ], sceneCallback: [ 207, 0 ], blockRead: [ 207, 162 ], blockReadOnce: [ 207, 171 ], blockAsked: [ 193, 165 ], blockWritten: [ 193, 165 ], blockAskedAfter: [ 183, 158 ],
	blockAskedInside: [ 183, 157 ], fieldsPhongMaps: [ 1000, 639 ], fieldsPhongMapsOwn: [ 1214, 1230 ], fieldsClear: [ 1045, 648 ], fieldsClearOwn: [ 1232, 1202 ], fieldsStandard: [ 1015, 623 ], fieldsStandardOwn: [ 1230, 1199 ], fieldsStandardMaps: [ 682, 623 ], fieldsStandardMapsOwn: [ 936, 1199 ], fieldsGlass: [ 1906, 8 ], fieldsGlassOwn: [ 2682, 0 ],
	fieldsOffset: [ 531, 453 ], fieldsOffsetOwn: [ 799, 835 ], fieldsTested: [ 979, 639 ], fieldsTestedOwn: [ 1134, 1201 ], fieldsPhysicalPlain: [ 2386, 1158 ], fieldsPhysicalPlainOwn: [ 2644, 2295 ],
	fieldsPhysicalRough: [ 2242, 1109 ], fieldsPhysicalRoughOwn: [ 2502, 2290 ], fieldsPhysical: [ 2222, 0 ], fieldsPhysicalOwn: [ 2599, 0 ], fieldsPhysicalMaps: [ 1932, 0 ], fieldsPhysicalMapsOwn: [ 2435, 0 ],
	fieldsPhysicalMapped: [ 1999, 1125 ], fieldsPhysicalMappedOwn: [ 2392, 2292 ], fieldsPhong: [ 1054, 639 ], fieldsPhongOwn: [ 1269, 1230 ], fieldsBasic: [ 540, 429 ], fieldsBasicOwn: [ 755, 832 ], fieldsLambert: [ 975, 607 ],
	fieldsLambertOwn: [ 1190, 1169 ], fieldsToon: [ 829, 558 ], fieldsToonOwn: [ 1021, 1077 ], fieldsMatcap: [ 552, 445 ], fieldsMatcapOwn: [ 744, 863 ], fieldsNormal: [ 475, 380 ], fieldsNormalOwn: [ 641, 740 ],
	fieldsLine: [ 259, 299 ], fieldsLineOwn: [ 467, 587 ], fieldsDashed: [ 417, 364 ], fieldsDashedOwn: [ 625, 710 ], fieldsPoints: [ 298, 315 ], fieldsPointsOwn: [ 506, 618 ],
};
