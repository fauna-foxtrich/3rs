// Component 1: three's unit tests (test/unit/UnitTests.html and UnitTestsAddons.html), per test, head against base.
// The pages, the QUnit version and the browser flags are three's own; only the reporter differs: three's
// puppeteer.unit.js prints failures and a count, the gate needs every test's name and status.
import fs from 'node:fs';
import path from 'node:path';
import { GATE_DIR, launch, serve, baseTree, cacheGet, cacheSet, slug, portAt } from './common.mjs';

const PAGES = [ [ 'core', 'UnitTests.html' ], [ 'addons', 'UnitTestsAddons.html' ] ];

async function runPage( ctx, root, pageName, port ) {

	const t0 = Date.now();
	const srv = await serve( [ [ '/', root ], [ '/@gate/', path.join( GATE_DIR, 'pages' ) ] ], port );
	const browser = await launch( ctx, 'software' );
	try {

		const page = await browser.newPage();
		const consoleErrors = [];
		page.on( 'pageerror', e => consoleErrors.push( String( e.message || e ).slice( 0, 300 ) ) );
		await page.evaluateOnNewDocument( () => {

			window.__gateTests = [];
			// fetched organs (src/wasm/geom.js, "loading"; the base has none): the tests run with them from the first one on
			const eager = () => { window.QUnit.config.autostart = false; window.addEventListener( 'load', () => import( '/@gate/organs.js' ).then( m => m.organsHere( location.origin + '/' ) ).catch( () => {} ).then( () => window.QUnit.start() ) ); };
			const install = () => window.QUnit.on( 'testEnd', t => window.__gateTests.push( [ t.fullName.join( ' > ' ), t.status, t.status === 'failed' ? t.errors.map( e => String( e.message ) ).join( ' | ' ).slice( 0, 400 ) : '' ] ) );
			const both = () => { eager(); install(); };
			if ( window.QUnit ) both(); else { const i = setInterval( () => { if ( window.QUnit ) { clearInterval( i ); both(); } }, 1 ); }

		} );
		await page.goto( `${srv.url}/test/unit/${pageName}`, { waitUntil: 'networkidle0', timeout: 5 * 60000 } );
		await page.waitForFunction( () => window._QUnitStats !== undefined, { timeout: 15 * 60000 } );
		const counts = await page.evaluate( () => window._QUnitStats );
		const raw = await page.evaluate( () => window.__gateTests );
		const tests = {}, messages = {};
		for ( const [ name, status, message ] of raw ) {

			let key = name, n = 1;
			while ( key in tests ) key = `${name} #${++ n}`; // QUnit allows duplicate names; keep them apart, in run order
			tests[ key ] = status;
			if ( message ) messages[ key ] = message;

		}

		return { counts, tests, messages, pageErrors: consoleErrors.slice( 0, 5 ), chrome: await browser.version(), ms: Date.now() - t0 };

	} finally {

		await browser.close();
		srv.close();

	}

}

async function runTree( ctx, root, portBase ) {

	const out = {};
	for ( let i = 0; i < PAGES.length; i ++ ) {

		const [ suite, pageName ] = PAGES[ i ];
		if ( ! fs.existsSync( path.join( root, 'test/unit', pageName ) ) ) { out[ suite ] = { missing: true, tests: {}, messages: {}, counts: null, ms: 0 }; continue; }
		out[ suite ] = await runPage( ctx, root, pageName, portAt( ctx, portBase + i ) );

	}

	return out;

}

export async function unit( ctx ) {

	const key = 'unit-' + slug( ctx.chromeVersion );
	let baseCached = true;
	const basePromise = ( async () => {

		let r = cacheGet( ctx, ctx.base.sha, key );
		if ( ! r ) { baseCached = false; r = await runTree( ctx, await baseTree( ctx ), 2 ); cacheSet( ctx, ctx.base.sha, key, r ); }
		return r;

	} )();
	const [ head, base ] = await Promise.all( [ runTree( ctx, ctx.tree, 0 ), basePromise ] );

	const res = { status: 'pass', baseCached, suites: {}, regressions: [], flaky: [], fixed: [], added: [], newFailing: [], removed: [], msHead: 0, msBase: 0 };
	const suspects = {};
	for ( const [ suite ] of PAGES ) {

		const h = head[ suite ], b = base[ suite ];
		res.msHead += h.ms; res.msBase += b.ms;
		res.suites[ suite ] = { head: h.counts, base: b.counts, headTests: Object.keys( h.tests ).length, baseTests: Object.keys( b.tests ).length, pageErrors: h.pageErrors };
		if ( h.missing && ! b.missing ) res.regressions.push( { suite, test: '(the whole test page is gone)', base: 'present', head: 'missing', message: '' } );
		for ( const [ name, status ] of Object.entries( b.tests ) ) {

			const now = h.tests[ name ];
			if ( status === 'passed' && now !== 'passed' ) ( suspects[ suite ] = suspects[ suite ] || [] ).push( { suite, test: name, base: status, head: now || 'missing', message: h.messages[ name ] || '' } );
			if ( status !== 'passed' && now === 'passed' ) res.fixed.push( { suite, test: name, base: status } );
			if ( now === undefined && status !== 'passed' ) res.removed.push( { suite, test: name, base: status } );

		}

		for ( const [ name, status ] of Object.entries( h.tests ) ) if ( ! ( name in b.tests ) ) {

			if ( status === 'passed' ) res.added.push( { suite, test: name } );
			else if ( status === 'failed' ) res.newFailing.push( { suite, test: name, message: h.messages[ name ] || '' } );

		}

	}

	// A regression must reproduce: rerun the head page once and keep only tests that fail both times.
	for ( const [ suite, pageName ] of PAGES ) {

		const list = suspects[ suite ];
		if ( ! list ) continue;
		const again = list.some( s => s.head === 'failed' ) ? await runPage( ctx, ctx.tree, pageName, portAt( ctx, 0 ) ) : null;
		for ( const s of list ) {

			if ( again && again.tests[ s.test ] === 'passed' ) res.flaky.push( s ); else res.regressions.push( s );

		}

	}

	if ( res.regressions.length ) res.status = 'fail';
	res.plus = res.fixed.length + res.added.length;
	res.minus = res.regressions.length;
	res.summary = `+${res.plus} −${res.minus}` + ( res.plus ? ` (${res.fixed.length} fixed, ${res.added.length} new)` : '' ) + ( res.flaky.length ? `, ${res.flaky.length} flaky` : '' );
	return res;

}
