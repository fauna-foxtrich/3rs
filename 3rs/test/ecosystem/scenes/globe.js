// globe.gl: points (merged and not), arcs, hex bins, polygons, labels, rings, HTML; transitions run on tween.js
import Globe from 'globe.gl';
export default async ctx => {

	ctx.canvas.remove();
	const el = document.createElement( 'div' ); el.style.cssText = 'position:absolute;left:0;top:0;width:320px;height:180px'; document.body.appendChild( el );
	const N = 40, pts = Array.from( { length: N }, ( _, i ) => ( { lat: Math.sin( i * 7 ) * 80, lng: i * 9 - 180, size: i % 5 / 10 + 0.05, color: [ 'red', 'white', 'blue' ][ i % 3 ], text: 'c' + i } ) );
	const poly = ( x, y, r ) => ( { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ [ [ x, y ], [ x + r, y ], [ x + r, y + r ], [ x, y + r ], [ x, y ] ] ] } } );
	const g = new Globe( el, { animateIn: true, waitForGlobeReady: false } ).width( 320 ).height( 180 ).showAtmosphere( true ).showGraticules( true ).pointsData( pts ).pointAltitude( 'size' ).pointColor( 'color' ).onPointHover( p => ctx.note( 'hover', p ? p.text : 'none' ) )
		.arcsData( pts.slice( 0, 20 ).map( ( p, i ) => ( { startLat: p.lat, startLng: p.lng, endLat: pts[ i + 10 ].lat, endLng: pts[ i + 10 ].lng } ) ) ).arcDashLength( 0.5 ).arcDashGap( 0.5 ).arcDashAnimateTime( 1000 )
		.polygonsData( [ poly( 0, 0, 20 ), poly( 30, 10, 15 ) ] ).polygonAltitude( 0.05 ).hexBinPointsData( pts ).hexBinPointWeight( 'size' ).hexBinResolution( 2 ).ringsData( pts.slice( 0, 5 ) ).ringMaxRadius( 8 ).ringRepeatPeriod( 200 );
	ctx.use( g.renderer() ); const ev = ( t, x, y ) => el.querySelector( 'canvas' ).dispatchEvent( new PointerEvent( t, { clientX: x, clientY: y, bubbles: true, pointerId: 1, pointerType: 'mouse' } ) );
	return { scene: () => g.scene(), camera: () => g.camera(), frames: 40, redraw: () => g.renderer().render( g.scene(), g.camera() ), frame( f ) { if ( f === 8 ) g.pointsData( pts.slice( 5, 30 ) ); if ( f === 12 ) g.pointOfView( { lat: 20, lng: 40, altitude: 1.5 }, 200 ); if ( f === 18 ) g.pointsMerge( true ); if ( f === 25 ) g.arcsData( [] ).polygonsData( [ poly( 0, 0, 30 ) ] ); if ( f % 5 === 0 ) ev( 'pointermove', 60 + f * 5, 90 ); }, dispose() { g._destructor(); } };

};
