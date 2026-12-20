// One build per page (no shared inline caches): ?tree=stock|trunk&kind=static&n=10000&shadow=1
import { build } from './scenes.js';
const q = new URLSearchParams( location.search );
const tree = q.get( 'tree' ), pre = '/@' + tree + '/';
const THREE = await import( pre + 'src/Three.js' );
// page history (as in the whole-frame bench's long run): build, render and dispose these scenes first
for ( const h of ( q.get( 'pre' ) || '' ).split( ',' ).filter( Boolean ) ) {
	const [ k, n, sh ] = h.split( ':' );
	const p = await build( THREE, k, Number( n ), { shadow: sh === 'shadow', prefix: pre } );
	for ( let i = 0; i < 60; i ++ ) { await new Promise( r => requestAnimationFrame( r ) ); if ( p.mutate ) p.mutate( i ); p.renderer.render( p.scene, p.camera ); }
	p.dispose();
}
const s = await build( THREE, q.get( 'kind' ), Number( q.get( 'n' ) ), { shadow: q.get( 'shadow' ) === '1', prefix: pre } );
let f = 0;
const median = a => { const t = Float64Array.from( a ).sort(); return ( t[ ( t.length - 1 ) >> 1 ] + t[ t.length >> 1 ] ) / 2; };
window.prof = {
	async frames( n ) {
		const cpu = [], sh = [];
		for ( let i = 0; i < n; i ++ ) {
			await new Promise( r => requestAnimationFrame( r ) );
			s.timers.shadow = 0;
			const t0 = performance.now();
			if ( s.mutate ) s.mutate( f );
			s.renderer.render( s.scene, s.camera ); f ++;
			cpu.push( performance.now() - t0 ); sh.push( s.timers.shadow );
		}
		return { cpu: median( cpu ), shadow: median( sh ), calls: s.renderer.info.render.calls };
	},
	async stats() {
		if ( tree === 'stock' ) return null;
		const m = await import( pre + 'src/wasm/shadow.js' );
		return { coverage: m.coverage, shadowStats: m.shadowStats };
	},
};
window.ready = true;
