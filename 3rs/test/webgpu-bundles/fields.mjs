// A material's fields, one by one: each is given another value while its objects are drawn from bundles. For each class a case; `fieldsOf` names them for the mutants.
const V = T => { const t = k => { const x = new T.DataTexture( new Uint8Array( 64 ).map( ( _, i ) => i * k ), 4, 4 ); x.needsUpdate = true; x.other = () => t( k + 50 ); return x; }, c = () => new T.Color( 0.3, 0.6, 0.9 ); return {
	transparent: true, blending: T.AdditiveBlending, premultipliedAlpha: true, colorWrite: false, depthWrite: false, depthTest: false, depthFunc: T.GreaterDepth, stencilWrite: true, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 3, side: T.DoubleSide, alphaToCoverage: true, wireframe: true, forceSinglePass: true,
	alphaTest: 0.5, opacity: 0.5, aoMapIntensity: 0.5, bumpScale: 2, displacementScale: 2, displacementBias: 1, emissiveIntensity: 3, envMapIntensity: 2, lightMapIntensity: 2, metalness: 0.7, roughness: 0.3,
	alphaMap: t( 2 ), aoMap: t( 3 ), bumpMap: t( 4 ), displacementMap: t( 5 ), emissiveMap: t( 6 ), lightMap: t( 7 ), map: t( 8 ), metalnessMap: t( 9 ), normalMap: t( 10 ), roughnessMap: t( 11 ), color: c(), emissive: c(), normalScale: new T.Vector2( 2, 3 ),
	anisotropy: 0.5, anisotropyRotation: 1, attenuationDistance: 5, clearcoat: 0.5, clearcoatRoughness: 0.5, dispersion: 2, ior: 1.2, iridescence: 0.5, iridescenceIOR: 1.8, reflectivity: 0.2, sheen: 0.5, sheenRoughness: 0.3, specularIntensity: 0.4, thickness: 2, transmission: 0.5,
	anisotropyMap: t( 12 ), clearcoatMap: t( 13 ), clearcoatNormalMap: t( 14 ), clearcoatRoughnessMap: t( 15 ), iridescenceMap: t( 16 ), iridescenceThicknessMap: t( 17 ), sheenColorMap: t( 18 ), sheenRoughnessMap: t( 19 ), specularColorMap: t( 20 ), specularIntensityMap: t( 21 ), thicknessMap: t( 22 ), transmissionMap: t( 23 ),
	attenuationColor: c(), clearcoatNormalScale: new T.Vector2( 2, 3 ), sheenColor: c(), specularColor: c(), gradientMap: t( 24 ), matcap: t( 25 ), specularMap: t( 26 ), specular: c(), shininess: 90, dashSize: 1, dashOffset: 0.3, gapSize: 2, scale: 3, linewidth: 2, size: 5, rotation: 1, refractionRatio: 0.5,
	diffuseRoughness: 0.7, diffuseRoughnessMap: t( 27 ), retroreflectivity: 0.7, iridescenceThicknessMinimum: 200, iridescenceThicknessMaximum: 800 }; };
const MAPPED = [ 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'emissiveMap', 'lightMap', 'map', 'metalnessMap', 'normalMap', 'roughnessMap' ];
const PHYSICAL = { clearcoat: 1, sheen: 1, iridescence: 1, anisotropy: 1, transmission: 1, thickness: 1 };

// `first`: what it is made with, so that its features are in the shader and a value is only a value
const kinds = {
	Standard: T => new T.MeshStandardMaterial(), StandardMaps: ( T, v ) => new T.MeshStandardMaterial( Object.fromEntries( MAPPED.map( k => [ k, v[ k ].other() ] ) ) ),
	Glass: T => new T.MeshStandardMaterial( { transparent: true, opacity: 0.5, polygonOffset: true, side: T.DoubleSide } ), Offset: T => new T.MeshBasicMaterial( { polygonOffset: true, side: T.DoubleSide } ),
	Clear: T => new T.MeshStandardMaterial( { transparent: true, opacity: 0.5 } ), Tested: ( T, v ) => new T.MeshStandardMaterial( { alphaTest: 0.1, map: v.map.other(), bumpMap: v.bumpMap.other(), displacementMap: v.displacementMap.other() } ),
	PhysicalPlain: T => new T.MeshPhysicalMaterial( { clearcoat: 1, sheen: 1, iridescence: 1, diffuseRoughness: 0.2, retroreflectivity: 0.2 } ), PhysicalRough: ( T, v ) => new T.MeshPhysicalMaterial( { iridescence: 1, iridescenceThicknessMap: v.map.other(), diffuseRoughness: 1, diffuseRoughnessMap: v.map.other() } ),
	Physical: T => new T.MeshPhysicalMaterial( PHYSICAL ), PhysicalMaps: ( T, v ) => new T.MeshPhysicalMaterial( { ...PHYSICAL, ...Object.fromEntries( Object.keys( v ).filter( k => k.endsWith( 'Map' ) && ! MAPPED.includes( k ) && ! [ 'gradientMap', 'specularMap' ].includes( k ) ).slice( 0, 8 ).map( k => [ k, v[ k ].other() ] ) ) } ),
	PhysicalMapped: ( T, v ) => new T.MeshPhysicalMaterial( { clearcoat: 1, sheen: 1, iridescence: 1, ...Object.fromEntries( [ 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'iridescenceMap', 'iridescenceThicknessMap', 'sheenColorMap', 'sheenRoughnessMap', 'specularColorMap', 'specularIntensityMap' ].map( k => [ k, v[ k ].other() ] ) ) } ),
	Phong: T => new T.MeshPhongMaterial(), PhongMaps: ( T, v ) => new T.MeshPhongMaterial( { specularMap: v.specularMap.other(), map: v.map.other() } ), Basic: T => new T.MeshBasicMaterial(), Lambert: T => new T.MeshLambertMaterial(), Toon: ( T, v ) => new T.MeshToonMaterial( { gradientMap: v.map.other() } ), Matcap: ( T, v ) => new T.MeshMatcapMaterial( { matcap: v.map.other() } ), Normal: T => new T.MeshNormalMaterial(),
	Line: T => new T.LineBasicMaterial(), Dashed: T => Object.assign( new T.LineDashedMaterial(), { dashOffset: 0.1 } ), Points: T => new T.PointsMaterial(),
};

const COUNT = { Basic: 27, Clear: 39, Dashed: 23, Glass: 39, Lambert: 38, Line: 19, Matcap: 28, Normal: 24, Offset: 27, Phong: 40, PhongMaps: 40, Physical: 75, PhysicalMapped: 75, PhysicalMaps: 75, PhysicalPlain: 75, PhysicalRough: 75, Points: 20, Standard: 39, StandardMaps: 39, Tested: 39, Toon: 35 }; // of fields ( FIELDS=1 says them )

export const fieldCases = {};

for ( const name in kinds ) for ( const how of [ 'shared', 'own' ] ) fieldCases[ 'fields' + name + ( how === 'own' ? 'Own' : '' ) ] = Object.assign( T => {

	const values = V( T ), mats = Array.from( { length: how === 'own' ? 10 : 1 }, () => kinds[ name ]( T, values ) ), fields = Object.keys( values ).filter( k => mats[ 0 ][ k ] !== undefined );
	const scene = new T.Scene(), camera = new T.PerspectiveCamera( 50, 16 / 9, 0.1, 100 ), g = new T.BoxGeometry(), l = new T.DirectionalLight( 0xffffff, 2 ); camera.position.z = 12; l.position.set( 1, 2, 3 ); scene.add( l, new T.AmbientLight( 0xffffff, 0.2 ) );
	const C = name === 'Points' ? T.Points : name === 'Line' || name === 'Dashed' ? T.LineSegments : T.Mesh;
	for ( let i = 0; i < 10; i ++ ) { const o = new C( g, mats[ i % mats.length ] ); if ( name === 'Dashed' ) o.computeLineDistances(); o.position.set( i - 5, 0, 0 ); scene.add( o ); }
	let was = null;

	if ( process.env.FIELDS ) console.log( `${name}: ${fields.length},` );

	return { scene, camera, frame( f ) { // four frames for each: another value, as it is, back, as it is ( one that is in the shader or the textures is learned in the second ). Not the first two objects' own: these are three's in every frame

		if ( f < 3 ) return;
		const i = ( f - 3 ) >> 2, k = fields[ i ], m = mats[ mats.length > 1 ? 2 + i % ( mats.length - 2 ) : 0 ], step = ( f - 3 ) % 4;
		if ( k === undefined || step % 2 === 1 ) return;
		const v = m[ k ], thing = v !== null && typeof v === 'object' && v.isTexture !== true;
		if ( step === 0 ) { was = thing ? v.clone() : v; if ( thing ) v.copy( values[ k ] ); else m[ k ] = values[ k ]; } else if ( thing ) v.copy( was ); else m[ k ] = was;

	} };

}, { frames: 3 + 4 * ( COUNT[ name ] ?? 90 ) } );
