// 3rs differential harness: the page that 3rs/diff/run.mjs opens. The work is in lib.js.
import { runDifferential } from './lib.js';

const qs = new URLSearchParams( location.search );
const parseOff = s => s === null ? undefined : s === 'true' ? true : s === '' ? [] : s.split( ',' );

try {

	window.__result = await runDifferential( {
		scenarios: ( qs.get( 'scenarios' ) || '' ).split( ',' ).filter( Boolean ),
		seeds: Number( qs.get( 'seeds' ) || 2 ),
		offA: parseOff( qs.get( 'offA' ) ) ?? true,
		offB: parseOff( qs.get( 'offB' ) ) ?? [],
		cfg: JSON.parse( qs.get( 'cfg' ) || '{}' ),
		entry: qs.get( 'entry' ) || 'src/Three.Core.js',
		selftest: qs.get( 'selftest' ) === '1'
	} );

} catch ( e ) {

	window.__result = { error: String( e && e.stack || e ) };

}
