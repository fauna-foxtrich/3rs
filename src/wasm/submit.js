// 3rs SPIKE organ "submit": the per-draw loop of WebGLRenderer.renderObjects.
// Not for merge. Routes one render list through one of:
//   mode 0 'stock'  three's loop, untouched
//   mode 1 'mv'     three's loop, but modelView / normal matrices, the front-face sign and the "uniform differs
//                   from the previous draw" bits come from one Rust call; uploads read wasm memory directly
//   mode 2 'cmd'    Rust classifies every item and emits a command word per draw; JS replays it. Draws that
//                   continue a run (same material + program as the previous draw) never enter setProgram /
//                   setMaterial / bindingStates; everything else is a STOCK command (three's own renderObject)
//   mode 3 'record' stock, while recording every GL call of the list (prototype patch, measurement only)
//   mode 4 'replay' replays the recording with zero decision logic: the ceiling
//   mode 5 'jsc'    control: the same run-continuation skip as 'cmd', but decided and computed entirely in JS
//                   (no wasm call, three's own matrix math and uniform setters). Shows how much of 'cmd' needs Rust.
//
// Columns / regions (all in the slab's EXTRA region, written per render list, nothing persistent):
//   VIEW  f64[16]          camera.matrixWorldInverse        JS writes, Rust reads
//   ITEMS u32[CHUNK*4]     slot, material.id, geometry.id, flags|listIndex<<8   JS writes, Rust reads
//   CMD   u32[CHUNK*1.5+2] command words                    Rust writes, JS reads
//   PAY   f32[CHUNK*41]    mv16 nm9 mm16 per fast draw      Rust writes, GL reads
//   SYNC  f64[(CHUNK/2+1)*41] uniform-cache values at the end of each fast run   Rust writes, JS reads

import { kI, kForeign, memory, EXTRA_BASE, EXTRA_BYTES, _kernel as ex } from './slab.js';
import { Object3D } from '../core/Object3D.js';
import { Material } from '../materials/Material.js';
import { BackSide, DoubleSide } from '../constants.js';

const CHUNK = 65536;
const W = 41;

const VIEW_B = EXTRA_BASE;
const ITEMS_B = VIEW_B + 16 * 8;
const CMD_B = ITEMS_B + CHUNK * 16;
const PAY_B = CMD_B + ( CHUNK * 6 + 8 );
const SYNC_B = ( PAY_B + CHUNK * W * 4 + 7 ) & ~ 7;
const END_B = SYNC_B + ( CHUNK / 2 + 1 ) * W * 8;

const kStamp = Symbol( '3rs_sub_stamp' );
const kFlags = Symbol( '3rs_sub_flags' );
const kCtx = Symbol( '3rs_sub_ctx' );

const NOOP_BEFORE = Object3D.prototype.onBeforeRender;
const NOOP_AFTER = Object3D.prototype.onAfterRender;
const MAT_NOOP_BEFORE = Material.prototype.onBeforeRender;

const B_MV = 1 << 2, B_NM = 2 << 2, B_MM = 4 << 2, B_FLIPCHG = 8 << 2, B_CW = 16 << 2, B_RECVCHG = 32 << 2, B_GEOCHG = 64 << 2;

export const MODES = { stock: 0, mv: 1, cmd: 2, record: 3, replay: 4, jsc: 5 };

export function createSubmit( d ) {

	// d: { gl, state, bindingStates, properties, attributes, info, renderObject, renderObjectPre, gated }
	if ( EXTRA_BYTES === 0 || END_B > EXTRA_BASE + EXTRA_BYTES ) return null;

	const gl = d.gl, state = d.state, bindingStates = d.bindingStates, properties = d.properties, attributes = d.attributes;
	const renderObject = d.renderObject, renderObjectPre = d.renderObjectPre;

	const F64 = new Float64Array( memory.buffer );
	const F32 = new Float32Array( memory.buffer );
	const U32 = new Uint32Array( memory.buffer );
	const VIEW = F64.subarray( VIEW_B >> 3, ( VIEW_B >> 3 ) + 16 );
	const ITEMS = ITEMS_B >> 2, CMD = CMD_B >> 2, PAY = PAY_B >> 2, SYNC = SYNC_B >> 3;

	let stamp = 1;

	const S = {
		mode: 0,
		geoTrust: false, // assume geometry attributes / index / drawRange never change after first validation
		crossings: 0,
		tSubmit: 0, tPack: 0, tBuild: 0, tReplay: 0, // ms, accumulated; caller resets
		nFast: 0, nStock: 0, nSync: 0, nSetup: 0, nBindFast: 0, // counters, accumulated
		route,
		recording: null, replayCursor: 0, nGeneric: 0,
		startRecord, stopRecord
	};

	// ---- eligibility (JS side; cached per material / geometry per stamp) ---------------------------

	function matFlags( m ) {

		let f = 0;
		if ( ( m.isMeshBasicMaterial === true || m.isMeshLambertMaterial === true || m.isMeshStandardMaterial === true ) &&
			m.onBeforeRender === MAT_NOOP_BEFORE && m.wireframe !== true && m.uniformsGroups === undefined &&
			! ( m.transparent === true && m.side === DoubleSide && m.forceSinglePass === false ) ) {

			f = 1;
			if ( m.vertexColors === true ) f |= 2;
			if ( !! m.normalMap || m.anisotropy > 0 ) f |= 4;

		}

		m[ kStamp ] = stamp; m[ kFlags ] = f;
		return f;

	}

	function geoFlags( g ) {

		let f = 0;
		const a = g.attributes, ma = g.morphAttributes;

		if ( g.isInstancedBufferGeometry !== true && ma.position === undefined && ma.normal === undefined && ma.color === undefined ) {

			const index = g.index, position = a.position, dr = g.drawRange;
			let s = dr.start, e = dr.start + dr.count;
			if ( index !== null ) { s = Math.max( s, 0 ); e = Math.min( e, index.count ); } else if ( position !== undefined && position !== null ) { s = Math.max( s, 0 ); e = Math.min( e, position.count ); }
			const c = e - s;

			if ( ! ( c < 0 || c === Infinity ) ) {

				f = 1;
				if ( !! a.color && a.color.itemSize === 4 ) f |= 2;
				if ( !! a.tangent ) f |= 4;

			}

		}

		g[ kStamp ] = stamp; g[ kFlags ] = f;
		return f;

	}

	function pack( list, base, end, layerMask ) {

		let p = ITEMS;

		for ( let i = base; i < end; i ++ ) {

			const it = list[ i ], o = it.object;
			if ( ( o.layers.mask & layerMask ) === 0 ) continue; // layers.test

			const m = it.material, g = it.geometry;
			let fl = 0;

			if ( o.isMesh === true && o[ kForeign ] === false && it.group === null &&
				o.onBeforeRender === NOOP_BEFORE && o.onAfterRender === NOOP_AFTER &&
				o.isInstancedMesh !== true && o.isSkinnedMesh !== true && o.isBatchedMesh !== true ) {

				const mf = m[ kStamp ] === stamp ? m[ kFlags ] : matFlags( m );

				if ( ( mf & 1 ) !== 0 ) {

					const gf = g[ kStamp ] === stamp ? g[ kFlags ] : geoFlags( g );
					if ( ( gf & 1 ) !== 0 ) fl = 1 | ( o.receiveShadow === true ? 2 : 0 ) | ( ( ( mf & gf ) >> 1 ) << 2 );

				}

			}

			U32[ p ] = o[ kI ]; U32[ p + 1 ] = m.id; U32[ p + 2 ] = g.id; U32[ p + 3 ] = fl | ( ( i - base ) << 8 );
			p += 4;

		}

		return ( p - ITEMS ) >> 2;

	}

	// ---- per-program context and per-(program, geometry) draw entries ------------------------------

	function makeCtx( program ) {

		const u = program.getUniforms(), map = u.map;
		const mv = map.modelViewMatrix, nm = map.normalMatrix, mm = map.modelMatrix;
		return program[ kCtx ] = {
			uniforms: u,
			mvU: mv !== undefined ? mv : null, nmU: nm !== undefined ? nm : null, mmU: mm !== undefined ? mm : null,
			mv: mv !== undefined ? mv.addr : null, nm: nm !== undefined ? nm.addr : null, mm: mm !== undefined ? mm.addr : null,
			geo: new Map()
		};

	}

	// Binds the VAO for (geometry, program) exactly as bindingStates.setup would, and returns the draw parameters.
	// Full stock setup (attribute / index validation and upload) runs once per entry per stamp; after that only the bind.
	function resolveGeo( pc, object, material, program, geometry ) {

		let e = pc.geo.get( geometry );

		if ( e === undefined || ( e.stamp !== stamp && e.stamp !== - 1 ) ) {

			const index = geometry.index;
			bindingStates.setup( object, material, program, geometry, index );
			S.nSetup ++;

			if ( e === undefined ) { e = { stamp: 0, vao: null, indexed: false, count: 0, type: 0, offset: 0 }; pc.geo.set( geometry, e ); }

			const dr = geometry.drawRange, position = geometry.attributes.position;
			let s = dr.start, en = dr.start + dr.count;
			if ( index !== null ) { s = Math.max( s, 0 ); en = Math.min( en, index.count ); } else if ( position !== undefined && position !== null ) { s = Math.max( s, 0 ); en = Math.min( en, position.count ); }

			e.vao = bindingStates.getCurrentState();
			e.count = en - s;

			if ( index !== null ) {

				const at = attributes.get( index );
				e.indexed = true; e.type = at.type; e.offset = s * at.bytesPerElement;

			} else {

				e.indexed = false; e.offset = s;

			}

			e.stamp = S.geoTrust === true ? - 1 : stamp;

		} else {

			bindingStates.bindState( e.vao );
			S.nBindFast ++;

		}

		return e;

	}

	function syncCaches( pc, s ) {

		let c;
		if ( pc.mvU !== null ) { c = pc.mvU.cache; for ( let j = 0; j < 16; j ++ ) c[ j ] = F64[ s + j ]; }
		if ( pc.nmU !== null ) { c = pc.nmU.cache; for ( let j = 0; j < 9; j ++ ) c[ j ] = F64[ s + 16 + j ]; }
		if ( pc.mmU !== null ) { c = pc.mmU.cache; for ( let j = 0; j < 16; j ++ ) c[ j ] = F64[ s + 25 + j ]; }

	}

	// ---- mode 2: command buffer replay --------------------------------------------------------------

	function replayCmd( list, base, nc, scene, camera ) {

		let dirty = true, material = null, mp = null, program = null, pc = null, backSide = false, e = null;
		let calls = 0, tris = 0, nFast = 0, nStock = 0;

		for ( let k = CMD, kend = CMD + nc; k < kend; k ++ ) {

			const w = U32[ k ], kind = w & 3, idx = w >>> 10;

			if ( kind === 1 ) {

				const it = list[ base + idx ], o = it.object;
				let geoDirty = ( w & B_GEOCHG ) !== 0;

				if ( dirty === true ) {

					material = it.material;
					mp = properties.get( material );
					program = mp.currentProgram;
					pc = program[ kCtx ]; if ( pc === undefined ) pc = makeCtx( program );
					backSide = material.side === BackSide;
					dirty = false; geoDirty = true;

				}

				if ( ( w & B_RECVCHG ) !== 0 ) {

					mp.receiveShadow = o.receiveShadow;
					pc.uniforms.setValue( gl, 'receiveShadow', o.receiveShadow );

				}

				const off = PAY + idx * W;
				if ( ( w & B_MV ) !== 0 && pc.mv !== null ) gl.uniformMatrix4fv( pc.mv, false, F32, off, 16 );
				if ( ( w & B_NM ) !== 0 && pc.nm !== null ) gl.uniformMatrix3fv( pc.nm, false, F32, off + 16, 9 );
				if ( ( w & B_MM ) !== 0 && pc.mm !== null ) gl.uniformMatrix4fv( pc.mm, false, F32, off + 25, 16 );

				if ( ( w & B_FLIPCHG ) !== 0 ) state.setFlipSided( backSide !== ( ( w & B_CW ) !== 0 ) );

				if ( geoDirty === true ) e = resolveGeo( pc, o, material, program, it.geometry );

				if ( e.indexed === true ) gl.drawElements( 4, e.count, e.type, e.offset ); else gl.drawArrays( 4, e.offset, e.count );

				calls ++; tris += e.count / 3; nFast ++;

			} else if ( kind === 0 ) {

				const it = list[ base + idx ];
				renderObject( it.object, scene, camera, it.geometry, it.material, it.group );
				dirty = true; nStock ++;
				if ( ( w & 4 ) !== 0 ) stamp ++; // user hooks may have run: revalidate geometry entries

			} else {

				syncCaches( pc, SYNC + idx * W );
				S.nSync ++;

			}

		}

		const r = d.info.render;
		r.calls += calls; r.triangles += tris;
		S.nFast += nFast; S.nStock += nStock;

	}

	// ---- mode 1: stock loop fed with Rust matrices ---------------------------------------------------

	function replayMv( list, base, nc, scene, camera ) {

		let pc = null, lastItem = null;

		for ( let k = CMD, kend = CMD + nc; k < kend; k ++ ) {

			const w = U32[ k ], kind = w & 3, idx = w >>> 10;

			if ( kind === 1 ) {

				const it = list[ base + idx ];
				renderObjectPre( it.object, scene, camera, it.geometry, it.material, it.group, w >>> 2, PAY + idx * W, F32 );
				lastItem = it; S.nFast ++;

			} else if ( kind === 0 ) {

				const it = list[ base + idx ];
				renderObject( it.object, scene, camera, it.geometry, it.material, it.group ); S.nStock ++;

			} else {

				const program = properties.get( lastItem.material ).currentProgram;
				pc = program[ kCtx ]; if ( pc === undefined ) pc = makeCtx( program );
				syncCaches( pc, SYNC + idx * W );

			}

		}

	}

	// ---- mode 5: run continuation in pure JS (control) -------------------------------------------------

	function runJsCont( list, scene, camera ) {

		const view = camera.matrixWorldInverse, layerMask = camera.layers.mask;
		let prevElig = false, prevMat = null, prevGeo = null, prevPb = 0, prevRecv = false, prevCw = false;
		let dirty = true, mp = null, program = null, pc = null, backSide = false, e = null;
		let calls = 0, tris = 0, nFast = 0, nStock = 0;

		for ( let i = 0, n = list.length; i < n; i ++ ) {

			const it = list[ i ], o = it.object;
			if ( ( o.layers.mask & layerMask ) === 0 ) continue;

			const m = it.material, g = it.geometry;
			let fl = 0;

			if ( o.isMesh === true && it.group === null &&
				o.onBeforeRender === NOOP_BEFORE && o.onAfterRender === NOOP_AFTER &&
				o.isInstancedMesh !== true && o.isSkinnedMesh !== true && o.isBatchedMesh !== true ) {

				const mf = m[ kStamp ] === stamp ? m[ kFlags ] : matFlags( m );

				if ( ( mf & 1 ) !== 0 ) {

					const gf = g[ kStamp ] === stamp ? g[ kFlags ] : geoFlags( g );
					if ( ( gf & 1 ) !== 0 ) fl = 1 | ( ( ( mf & gf ) >> 1 ) << 2 );

				}

			}

			if ( fl === 0 ) {

				renderObject( o, scene, camera, g, m, it.group );
				prevElig = false; dirty = true; nStock ++; stamp ++;
				continue;

			}

			const pb = fl >> 2, recv = o.receiveShadow;

			if ( prevElig === true && m === prevMat && pb === prevPb ) {

				const mvm = o.modelViewMatrix, world = o.matrixWorld;
				mvm.multiplyMatrices( view, world );
				o.normalMatrix.getNormalMatrix( mvm );
				const cw = world.determinantAffine() < 0;
				let geoDirty = g !== prevGeo;

				if ( dirty === true ) {

					mp = properties.get( m );
					program = mp.currentProgram;
					pc = program[ kCtx ]; if ( pc === undefined ) pc = makeCtx( program );
					backSide = m.side === BackSide;
					dirty = false; geoDirty = true;

				}

				if ( recv !== prevRecv ) {

					mp.receiveShadow = recv;
					pc.uniforms.setValue( gl, 'receiveShadow', recv );

				}

				if ( pc.mvU !== null ) pc.mvU.setValue( gl, mvm );
				if ( pc.nmU !== null ) pc.nmU.setValue( gl, o.normalMatrix );
				if ( pc.mmU !== null ) pc.mmU.setValue( gl, world );

				if ( cw !== prevCw ) state.setFlipSided( backSide !== cw );

				if ( geoDirty === true ) e = resolveGeo( pc, o, m, program, g );

				if ( e.indexed === true ) gl.drawElements( 4, e.count, e.type, e.offset ); else gl.drawArrays( 4, e.offset, e.count );

				calls ++; tris += e.count / 3; nFast ++;
				prevCw = cw;

			} else {

				renderObject( o, scene, camera, g, m, it.group );
				dirty = true; nStock ++;
				prevCw = o.matrixWorld.determinantAffine() < 0;

			}

			prevElig = true; prevMat = m; prevGeo = g; prevPb = pb; prevRecv = recv;

		}

		const r = d.info.render;
		r.calls += calls; r.triangles += tris;
		S.nFast += nFast; S.nStock += nStock;

	}

	// ---- modes 3 / 4: record the GL stream of a list and replay it (ceiling measurement) --------------

	let recActive = null, saved = null;
	const HOT = { uniformMatrix4fv: 1, uniformMatrix3fv: 2, drawElements: 3, bindVertexArray: 4, useProgram: 5, frontFace: 6, uniform1i: 7, uniform1f: 8, drawArrays: 9, uniform3f: 10 };

	function startRecord() {

		const proto = WebGL2RenderingContext.prototype;
		saved = {};
		S.recording = [];

		for ( const name of Object.getOwnPropertyNames( proto ) ) {

			const desc = Object.getOwnPropertyDescriptor( proto, name );
			if ( typeof desc.value !== 'function' ) continue;
			const orig = desc.value;
			saved[ name ] = orig;
			proto[ name ] = function ( ...args ) {

				if ( recActive !== null ) recActive.push( [ name, args.map( a => ArrayBuffer.isView( a ) ? a.slice() : a ) ] );
				return orig.apply( this, args );

			};

		}

	}

	function stopRecord() {

		const proto = WebGL2RenderingContext.prototype;
		for ( const name in saved ) proto[ name ] = saved[ name ];
		saved = null;

		// encode each recorded list into ops / payload / object table
		S.recording = S.recording.map( rec => {

			const ops = [], fp = [], objs = [], calls = [];
			let draws = 0, tris = 0, generic = 0;

			for ( const [ name, a ] of rec ) {

				switch ( HOT[ name ] ) {

					case 1: case 2: {

						const n = HOT[ name ] === 1 ? 16 : 9, src = a[ 2 ], so = a[ 3 ] || 0;
						ops.push( HOT[ name ], objs.push( a[ 0 ] ) - 1, fp.length );
						for ( let j = 0; j < n; j ++ ) fp.push( src[ so + j ] );
						break;

					}

					case 3: ops.push( 3, a[ 0 ], a[ 1 ], a[ 2 ], a[ 3 ] ); draws ++; tris += a[ 1 ] / 3; break;
					case 4: case 5: ops.push( HOT[ name ], objs.push( a[ 0 ] ) - 1 ); break;
					case 6: ops.push( 6, a[ 0 ] ); break;
					case 7: ops.push( 7, objs.push( a[ 0 ] ) - 1, a[ 1 ] === true ? 1 : ( a[ 1 ] === false ? 0 : a[ 1 ] ) ); break;
					case 8: ops.push( 8, objs.push( a[ 0 ] ) - 1, fp.length ); fp.push( a[ 1 ] ); break;
					case 9: ops.push( 9, a[ 0 ], a[ 1 ], a[ 2 ] ); draws ++; tris += a[ 2 ] / 3; break;
					case 10: ops.push( 10, objs.push( a[ 0 ] ) - 1, fp.length ); fp.push( a[ 1 ], a[ 2 ], a[ 3 ] ); break;
					default: ops.push( 15, calls.push( [ saved === null ? WebGL2RenderingContext.prototype[ name ] : null, a ] ) - 1 ); generic ++;

				}

			}

			return { ops: new Uint32Array( ops ), fp: new Float32Array( fp ), objs, calls, draws, tris, generic, n: rec.length };

		} );

	}

	function replayRecorded( r ) {

		const ops = r.ops, fp = r.fp, objs = r.objs, n = ops.length;
		let i = 0;

		while ( i < n ) {

			switch ( ops[ i ] ) {

				case 1: gl.uniformMatrix4fv( objs[ ops[ i + 1 ] ], false, fp, ops[ i + 2 ], 16 ); i += 3; break;
				case 2: gl.uniformMatrix3fv( objs[ ops[ i + 1 ] ], false, fp, ops[ i + 2 ], 9 ); i += 3; break;
				case 3: gl.drawElements( ops[ i + 1 ], ops[ i + 2 ], ops[ i + 3 ], ops[ i + 4 ] ); i += 5; break;
				case 4: gl.bindVertexArray( objs[ ops[ i + 1 ] ] ); i += 2; break;
				case 5: gl.useProgram( objs[ ops[ i + 1 ] ] ); i += 2; break;
				case 6: gl.frontFace( ops[ i + 1 ] ); i += 2; break;
				case 7: gl.uniform1i( objs[ ops[ i + 1 ] ], ops[ i + 2 ] ); i += 3; break;
				case 8: gl.uniform1f( objs[ ops[ i + 1 ] ], fp[ ops[ i + 2 ] ] ); i += 3; break;
				case 9: gl.drawArrays( ops[ i + 1 ], ops[ i + 2 ], ops[ i + 3 ] ); i += 4; break;
				case 10: { const o = ops[ i + 2 ]; gl.uniform3f( objs[ ops[ i + 1 ] ], fp[ o ], fp[ o + 1 ], fp[ o + 2 ] ); i += 3; break; }
				default: { const c = r.calls[ ops[ i + 1 ] ]; c[ 0 ].apply( gl, c[ 1 ] ); i += 2; }

			}

		}

		const ir = d.info.render;
		ir.calls += r.draws; ir.triangles += r.tris;
		S.nGeneric += r.generic;

	}

	// ---- entry -----------------------------------------------------------------------------------------

	// Returns true when the list was fully handled; false = caller runs three's loop.
	function route( list, scene, camera, stockLoop ) {

		const mode = S.mode;

		if ( mode === 3 ) {

			recActive = [];
			S.recording.push( recActive );
			stockLoop( list, scene, camera );
			recActive = null;
			return true;

		}

		if ( mode === 4 ) {

			replayRecorded( S.recording[ S.replayCursor ++ ] );
			return true;

		}

		const n = list.length;
		if ( n < 2 || d.gated( scene ) === true ) return false;

		stamp ++;

		if ( mode === 5 ) {

			const t0 = performance.now();
			runJsCont( list, scene, camera );
			S.tReplay += performance.now() - t0;
			return true;

		}

		VIEW.set( camera.matrixWorldInverse.elements );
		const layerMask = camera.layers.mask;

		for ( let base = 0; base < n; base += CHUNK ) {

			const end = Math.min( n, base + CHUNK );
			const t0 = performance.now();
			const np = pack( list, base, end, layerMask );
			const t1 = performance.now();
			const nc = ex.submit_build( ITEMS_B, np, VIEW_B, CMD_B, PAY_B, SYNC_B );
			S.crossings ++;
			const t2 = performance.now();
			if ( mode === 2 ) replayCmd( list, base, nc, scene, camera ); else replayMv( list, base, nc, scene, camera );
			const t3 = performance.now();
			S.tPack += t1 - t0; S.tBuild += t2 - t1; S.tReplay += t3 - t2;

		}

		return true;

	}

	return S;

}
