// Mutants of the solids organ: each edit below is made alone, the wasm rebuilt if it is Rust, and the two scenarios run in
// Node (3rs/diff/node-run.mjs); a mutant is caught when one of them fails. The tree is put back afterwards.
// usage: node 3rs/shape-test/mutants-solids.mjs [part of a mutant's name]      (about 6 s each; run it on Thor)
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const top = new URL( '../../', import.meta.url ).pathname;
const RS = '3rs/kernel/src/solids.rs', JS = 'src/wasm/solids.js', SH = 'src/wasm/shape.js', SR = '3rs/kernel/src/shape.rs';
const M = [ // file, from (its first occurrence, or the nth with a number as fourth), to
	[ RS, 'if max >= 65535', 'if max > 65535' ], [ RS, 'if max >= 65535', 'if max >= 65534' ], [ RS, 'if l > 0.0 { l } else { 1.0 }', 'l' ],
	[ RS, 'start + s as f64 / segments as f64 * length', 'start + s as f64 * length / segments as f64' ], [ RS, '(x / radius + 1.0) / 2.0', '(x / radius + 1.0 + 1e-12) / 2.0' ],
	[ RS, 'k.tri(i, i + 1, 0)', 'k.tri(i + 1, i, 0)' ], [ RS, 'radius += step', 'radius = radius + step * 1.0000001' ], [ RS, '(y / outer + 1.0)', '(y / inner + 1.0)' ],
	[ RS, 'let theta = u * length + start', 'let theta = x as f64 * length / rs as f64 + start' ], [ RS, 'let slope = (bottom - top) / height', 'let slope = (bottom - top) / height.abs()' ],
	[ RS, 'if top > 0.0 || y != 0', 'if y != 0' ], [ RS, 'if top > 0.0 || y != 0', 'if true' ], [ RS, 'if bottom > 0.0 || y != hs - 1', 'if true' ], [ RS, 'if bottom > 0.0 || y != hs - 1', 'if bottom >= 0.0 || y != hs - 1' ],
	[ RS, 's * 0.5 * sign + 0.5', 's * 0.5 + 0.5' ], [ RS, 'if open != 0 || !(radius > 0.0)', 'if !(radius > 0.0)' ], [ RS, 'k.tri(i + 1, i, c)', 'k.tri(i, i + 1, c)' ], [ RS, 'index += 2 * rs + 1', 'index += 2 * rs' ],
	[ RS, 'normalize(prev)', 'normalize((prev.0, prev.1, 1.0))' ], [ RS, 'prev = cur;', 'prev = m;' ], [ RS, 'i as f64 * inverse * length', 'i as f64 / segments as f64 * length' ], [ RS, 'k.tri(b + 1, a + 1, b)', 'k.tri(b, b + 1, a + 1)' ],
	[ RS, 'let v = start + j as f64 / rs as f64 * length', 'let v = j as f64 / rs as f64 * length + start * 1.0000000001' ], [ RS, '*q.add(2) = radius * c; // center', '*q.add(2) = c;' ],
	[ RS, 'knot(u + 0.01, p, q, radius)', 'knot(u + 0.011, p, q, radius)' ], [ RS, 'let qu = q / p * u', 'let qu = q * u / p' ], [ RS, '* su * 0.5', '* 0.5 * su * 1.0000001' ], [ RS, 'i as f64 / ts as f64 * p * PI * 2.0', 'i as f64 / ts as f64 * (p * PI * 2.0)' ],
	[ RS, 'if w > 1.0 {', 'if w > 1.5 {' ], [ RS, '} else if w <= 0.0 {', '} else if w < -1e300 {' ], [ RS, 'if iy <= caps {', 'if iy < caps {' ], [ RS, 'ny = 0.0;', 'ny = 1e-6;' ], [ RS, '-0.5 / rs as f64', '0.5 / rs as f64' ],
	[ RS, 'if azi < 0.0 && u[i] == 1.0', 'if u[i] == 1.0' ], [ RS, 'if azi < 0.0 && u[i] == 1.0', 'if false' ], [ RS, 'if t[i].p.0 == 0.0 && t[i].p.2 == 0.0', 'if false' ], [ RS, 'let s = 1.0 / 3.0;', 'let s = 0.333;' ],
	[ RS, 'if !nan && ', 'if ' ], [ RS, 'u[0] > 0.9 ||', 'u[0] > 0.95 ||' ], [ RS, 'u[0] < 0.1 ||', 'u[0] < 0.05 ||' ], [ RS, 'if *x < 0.2', 'if *x < 0.1' ], [ RS, 'if n == 0 { aj } else', 'if false { aj } else' ], [ RS, 'j as f64 / n as f64', 'j as f64 / cols as f64' ],
	[ RS, 'if x - f >= 0.5', 'if x - f > 0.5' ], [ RS, 'if x == 0.0 {\n        0', 'if false {\n        0' ], [ RS, '} else if x != x {', '} else if false {' ], [ RS, 'v.2 * 10000.0', 'v.2 * 10001.0' ], [ RS, 'if self.key(e as usize - 1) == k', 'if self.key(e as usize - 1)[0] == k[0]' ],
	[ RS, 'if h[0] == h[1] || h[1] == h[2] || h[2] == h[0]', 'if h[0] == h[1] || h[1] == h[2]' ], [ RS, '<= threshold', '< threshold' ], [ RS, 'if *q != MATCHED', 'if true' ], [ RS, '*q = MATCHED;', '' ], [ RS, 'm.index(c / 3 * 3 + (c + 1) % 3)', 'm.index(c)' ],
	[ RS, 'if v[0] >= m.count || v[1] >= m.count || v[2] >= m.count', 'if false' ], [ RS, 'if v[0] >= m.count || v[1] >= m.count || v[2] >= m.count', 'if false', 2 ], [ RS, 'let (a, b) = if h[j] < h[jn]', 'let (a, b) = if true' ], [ RS, 'rounded: false', 'rounded: true' ],
	[ JS, 'v.normalize === S.normalize &&', '' ], [ JS, 'v.lerp === S.lerp &&', '' ], [ JS, 'Math.atan2 === S.atan2 &&', '' ], [ JS, 'Vector2.prototype.set === S.set2', 'true' ], [ JS, 'v.dot === S.dot &&', '' ], [ JS, 'Math.round === S.round &&', '' ], [ JS, 'Triangle.getNormal === S.getNormal', 'true' ],
	[ JS, 'geometry.setIndex !== S.setIndex ||', '' ], [ JS, 'Number.isInteger( n ) && n >= 1', 'n >= 1' ], [ JS, 'Number.isInteger( n ) && n >= 1', 'Number.isInteger( n )' ], [ JS, 'const finite = Number.isFinite', 'const finite = isFinite' ], [ JS, 'if ( n < 2 ) return declined();', '' ],
	[ JS, 'ni === 0 || ni % 3 !== 0', 'ni === 0' ], [ JS, 'idx[ i ] * 3 + 2 < v.length', 'idx[ i ] * 3 < v.length + 9' ], [ JS, 'if ( uvFirst ) geometry', 'if ( false ) geometry' ], [ JS, 'if ( top ) groups.push', 'if ( bottom ) groups.push' ], [ JS, 'openEnded === false && radiusTop > 0', '! openEnded && radiusTop > 0' ],
	[ JS, 'normal = position.slice(), uv', 'normal = position, uv' ], [ JS, 'a.getX !== S.getX ) return - 1', 'false ) return - 1' ], [ JS, 'a.getY === S.getY &&', '' ], [ JS, 'a.itemSize >= 3 &&', '' ], [ JS, 'a.normalized === false && a.array.constructor', 'a.array.constructor' ],
	[ JS, 'U32.fill( 0,', 'if ( n > 1e9 ) U32.fill( 0,' ], [ JS, 'Math.ceil( count / 3 ) * 3', 'Math.floor( count / 3 ) * 3' ], [ JS, 'if ( start + corners > index.array.length ) return declined();', '' ], [ JS, 'n * position.itemSize > position.array.length', 'false' ], [ JS, "F32.slice( ptr >>> 2,", "F32.subarray( ptr >>> 2," ],
	[ JS, 'geometry.addGroup( start, groups[ i ], groups[ i + 1 ] );', 'geometry.addGroup( start, groups[ i ], i / 2 );' ],
	[ SH, 'if ( _reading === true ) return declined();', '' ], [ SH, '				_reading = true;\n', '' ], [ SH, "			_reading = false;\n", '' ], [ SH, 'path.getPoint !== PATH_getPoint ||', '' ], [ SH, 'path.getLength !== PATH_getLength ||', '' ], [ SH, '|| path.getCurveLengths !== PATH_getCurveLengths', '' ],
	[ SH, 'c.getLength !== C_getLength ||', '' ], [ SH, '|| spacedMode( c, kind ) === 0', '' ], [ SH, '|| ( kind < 10 ) !== ( kinds[ 0 ] < 10 )', '' ], [ SH, '|| c.needsUpdate ) return null', ') return null' ], [ SH, 'if ( path.autoClose ) points.push( points[ 0 ] )', '' ], [ SH, 'if ( ends[ nc - 1 ] < 0 ) return null;', '' ],
	[ SR, 'if segment_length == 0.0 { 0.0 } else', 'if false { 0.0 } else' ], [ SR, '!(*ends.add(i) >= d)', '!(*ends.add(i) > d)' ], [ SR, 'if is_line(kind) { u } else { u_to_t(lengths, il, u) }', 'u_to_t(lengths, il, u)' ],
];
const sh = ( cmd, args, env = {} ) => spawnSync( cmd, args, { cwd: top, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 90000 } );
const build = () => sh( 'sh', [ '3rs/build.sh' ] );
const tests = () => [ 'solids-ops.js', 'solids-paths.js' ].every( s => sh( 'node', [ '3rs/diff/node-run.mjs', s, '2' ], { CFG: '{"alwaysWasm":true}' } ).status === 0 );
if ( build().status !== 0 || tests() === false ) { console.log( 'the tree itself does not build or pass' ); process.exit( 2 ); }
const missed = [];
let n = 0;

for ( const [ file, from, to, nth = 1 ] of M ) {

	const name = `${file.split( '/' ).pop()}: ${from.trim()} -> ${to.trim()}${nth > 1 ? ' #' + nth : ''}`;
	if ( process.argv[ 2 ] && ! name.includes( process.argv[ 2 ] ) ) continue;
	n ++;
	const text = fs.readFileSync( top + file, 'utf8' );
	let at = - 1;
	for ( let k = 0; k < nth; k ++ ) at = text.indexOf( from, at + 1 );
	if ( at < 0 ) { console.log( 'NO SUCH TEXT', name ); missed.push( name ); continue; }
	fs.writeFileSync( top + file, text.slice( 0, at ) + to + text.slice( at + from.length ) );
	let verdict;
	try { verdict = file.endsWith( '.rs' ) && build().status !== 0 ? 'DOES NOT BUILD' : tests() ? 'MISSED' : 'caught'; } finally { fs.writeFileSync( top + file, text ); }
	if ( verdict !== 'caught' ) missed.push( name );
	console.log( verdict.padEnd( 8 ), name );

}

build();
console.log( `${n - missed.length} of ${n} caught` );
for ( const m of missed ) console.log( 'not caught:', m );
