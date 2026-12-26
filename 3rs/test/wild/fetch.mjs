// Fetches the apps of apps.mjs at their fixed commits and builds each three times: as shipped (own), on stock r188 (stock), on 3rs (3rs).
//   WILD=DIR [WHICH=own,stock,3rs] node 3rs/test/wild/fetch.mjs APP...    DIR: the work folder; DIR/threes/stock and DIR/threes/3rs hold the two packages (the published three
//                                                    of the release, and 3rs built as a package: the same package.json but for names, build/ with its .wasm files, src, examples/jsm)
// This is strangers' code: git, npm and the builds run in a container that sees one folder and nothing else of this machine, as an ordinary user,
// without npm's install scripts, on a network whose only way out is proxy.mjs (named hosts, 9 Mbit/s over all). The host only copies files.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { APPS } from './apps.mjs';

const W = path.resolve( process.env.WILD ), here = import.meta.dirname, IMAGE = 'node:22-bookworm', NET = 'wild3rs', PROXY = NET + '-proxy';
const docker = ( ...a ) => execFileSync( 'docker', a, { encoding: 'utf8' } ).trim(), quiet = ( ...a ) => spawnSync( 'docker', a, { encoding: 'utf8' } );
const LEASH = [ '--user', `${ process.getuid() }:${ process.getgid() }`, '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '1000' ];

if ( quiet( 'network', 'inspect', NET ).status !== 0 ) docker( 'network', 'create', '--internal', '-o', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', NET ); // isolated: not even this machine's own address
if ( quiet( 'inspect', PROXY ).status !== 0 ) {

	docker( 'create', '--name', PROXY, '--rm', ...LEASH, '--memory', '256m', '-v', path.join( here, 'proxy.mjs' ) + ':/proxy.mjs:ro', IMAGE, 'node', '/proxy.mjs', '0.0.0.0', '8779' );
	docker( 'network', 'connect', NET, PROXY ); docker( 'start', PROXY );

}

const inside = ( dir, script, env = {} ) => {

	const r = spawnSync( 'nice', [ '-n', '10', 'docker', 'run', '--rm', ...LEASH, '--memory', '5g', '--cpus', '2', '--network', NET, '-v', dir + ':/work', '-w', '/work',
		...Object.entries( { HOME: '/tmp', npm_config_ignore_scripts: 'true', npm_config_maxsockets: '2', npm_config_fund: 'false', npm_config_audit: 'false', npm_config_update_notifier: 'false', YARN_IGNORE_SCRIPTS: 'true', HTTPS_PROXY: `http://${ PROXY }:8779`, https_proxy: `http://${ PROXY }:8779`, ...env } ).flatMap( ( [ k, v ] ) => [ '-e', k + '=' + v ] ),
		IMAGE, 'sh', '-ec', script ], { stdio: 'inherit' } );
	if ( r.status !== 0 ) throw new Error( 'failed in the container: ' + script.slice( 0, 200 ) );

};

for ( const name of process.argv.slice( 2 ) ) {

	const app = APPS[ name ], dir = path.join( W, name ), src = path.join( dir, 'src' ), out = path.join( dir, 'out' );
	fs.mkdirSync( out, { recursive: true } );
	if ( ! app.like && ! fs.existsSync( path.join( src, '.git' ) ) ) inside( dir, `git init -q src; cd src; git remote add origin ${ app.repo }; git fetch -q --depth 1 origin ${ app.commit }; git checkout -q FETCH_HEAD` );
	if ( app.fetch && ! fs.existsSync( path.join( dir, 'extra' ) ) ) inside( dir, 'mkdir extra; cd extra; ' + app.fetch.map( ( [ file, url ] ) => `mkdir -p $(dirname ${ file }); ` + ( url.endsWith( '.tgz' ) ? `curl -sfL '${ url }' | tar xzO package/${ file } > ${ file }` : `curl -sfL '${ url }' -o ${ file }` ) ).join( '; ' ) );
	if ( app.like ) { fs.rmSync( out, { recursive: true, force: true } ); fs.symlinkSync( path.join( '..', app.like, 'out' ), out ); continue; }
	const tree = path.join( dir, 'tree' ); // the app's files, with the port applied; node_modules stays between the three builds
	for ( const which of ( process.env.WHICH || 'own,stock,3rs' ).split( ',' ) ) {

		fs.mkdirSync( tree, { recursive: true } );
		for ( const f of fs.readdirSync( tree ) ) if ( f !== 'node_modules' ) fs.rmSync( path.join( tree, f ), { recursive: true, force: true } );
		for ( const f of fs.readdirSync( src ) ) if ( f !== '.git' ) fs.cpSync( path.join( src, f ), path.join( tree, f ), { recursive: true, verbatimSymlinks: true } );
		for ( const [ file, from, to ] of [ ...( app.patch || [] ), ...( which === 'own' ? [] : app.port || [] ) ] ) { // app.patch: for the test's sake, in all three; app.port: what r188 needs, in stock and 3rs alike

			const p = path.join( tree, file ), text = fs.readFileSync( p, 'utf8' );
			if ( typeof from === 'string' ? ! text.includes( from ) : ! from.test( text ) ) throw new Error( `${ name }: ${ file } has no ${ from }` );
			fs.writeFileSync( p, typeof from === 'string' ? text.replaceAll( from, () => to ) : text.replace( from, to ) );

		}
		const upgraded = path.join( tree, 'node_modules/.upgraded' );
		if ( which === 'own' && fs.existsSync( upgraded ) ) fs.rmSync( path.join( tree, 'node_modules' ), { recursive: true } );
		if ( app.install && ! fs.existsSync( path.join( tree, 'node_modules' ) ) ) inside( tree, app.install );
		if ( which !== 'own' && app.upgrade && ! fs.existsSync( upgraded ) ) { inside( tree, app.upgrade ); fs.writeFileSync( upgraded, '' ); }
		const three = path.join( tree, 'node_modules/three' ), shipped = path.join( dir, 'three-own' );
		if ( app.install && ! fs.existsSync( shipped ) ) fs.renameSync( three, shipped );
		fs.mkdirSync( path.dirname( three ), { recursive: true } );
		fs.rmSync( three, { recursive: true, force: true } );
		if ( which !== 'own' || app.install ) fs.cpSync( which === 'own' ? shipped : path.join( W, 'threes', which ), three, { recursive: true, verbatimSymlinks: true } );
		if ( ! app.install ) fs.rmSync( path.join( tree, 'node_modules/.bin' ), { recursive: true, force: true } );
		if ( ! app.install ) fs.cpSync( path.join( W, 'tools/node_modules' ), path.join( tree, 'node_modules' ), { recursive: true, verbatimSymlinks: true } ); // esbuild
		console.log( `${ name } ${ which }: three ${ which === 'own' && ! app.install ? 'as in the page' : JSON.parse( fs.readFileSync( path.join( three, 'package.json' ) ) ).version }` );
		fs.rmSync( path.join( tree, 'node_modules/.cache' ), { recursive: true, force: true } );
		fs.rmSync( path.join( tree, 'node_modules/.vite' ), { recursive: true, force: true } );
		const build = typeof app.build === 'function' ? app.build( which ) : app.build;
		if ( build ) inside( tree, build, app.env );
		const to = path.join( out, which );
		fs.rmSync( to, { recursive: true, force: true } );
		fs.cpSync( path.join( tree, app.dist || '.' ), to, { recursive: true, verbatimSymlinks: true, filter: f => ! f.includes( 'node_modules' ) } );
		if ( app.install === undefined || app.dist === undefined ) continue;

	}
	console.log( `${ name }: built. node_modules: rm -rf ${ tree }` );

}
