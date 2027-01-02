// 3rs: does the switch pay in this scene? Numbers of lights and pixels only say that it may ( load() in attach.js ). Once WebGPU has all that it
// needs for the scene, whole frames are timed in turns, drawn by WebGL and by WebGPU, and the faster way stays. So the switch may fail to help, but
// does not make an app slower for long.
//
// What a frame costs: from its first render() to the moment the GPU is done with it, or from the end of the frame before if that came later; at least
// the time of the main thread. The distance between frames would hide whatever is faster than the display. A fence of WebGL's tells the end for both
// sides: what WebGPU draws ends up in WebGL's picture. Both sides draw the same picture, so nobody sees the turns.
// Not asked where the switch is forced on ( { always: true }, but for { clock: true } ).

const TURN = 5, SKIP = 2; // frames of a turn that count, and those before them that do not: caches are cold
const LONGEST = 60, PATIENCE = 2500; // a turn ends after so many frames, or ms with three frames: where something is loaded or compiled in all of them, those count after all
const FASTER = 0.9, FAR = 0.5; // WebGPU has to take less than this share of WebGL's time; where one takes less than FAR of the other, one turn of each is enough
const AGAIN = 60000, SOON = 5000; // ms to the next look, and the least if the scene has changed a lot; twice as many after each
const LOOK = 30; // renders between two counts of lights and objects

const middle = a => { const s = a.slice().sort( ( x, y ) => x - y ), m = s.length >> 1; return s.length & 1 ? s[ m ] : ( s[ m - 1 ] + s[ m ] ) / 2; };
const less = ( a, b ) => a * 2 <= b && b - a > 4; // a is at most half of b

function count( scene ) {

	const n = { lights: 0, objects: 0 };
	scene.traverseVisible( o => { if ( o.isPointLight === true || o.isSpotLight === true ) n.lights ++; else if ( o.isMesh === true || o.isLine === true || o.isPoints === true || o.isSprite === true ) n.objects ++; } );
	return n;

}

export class Clock {

	constructor( twin ) {

		this.twin = twin; this.ctx = twin.ctx;
		this.trial = null; // one scene at a time
		this.frame = null; this.waiting = []; this.end = 0; // the frame being drawn; those the GPU has; when it was done with the last one
		this.channel = new MessageChannel(); this.channel.port1.onmessage = () => this.look(); this.asked = false;

	}

	/** Before each render() of the app's. */
	begin() {

		if ( this.trial === null || this.frame !== null ) return;
		this.frame = { trial: this.trial, turn: this.trial.turn, from: performance.now(), js: 0, things: this.things(), its: false, fence: null };
		this.ask();

	}

	/** May WebGPU draw this render, for which it has all? `all`: what is known of the scene ( Twin.js ). */
	allows( all, scene ) {

		const now = performance.now(), c = all.clock || ( all.clock = { on: null, far: false, cost: 0, size: null, next: 0, last: 0, tries: 0, calm: 0, n: 0 } );
		if ( this.trial !== null ) {

			if ( this.trial.all === all ) { this.trial.asked = now; if ( this.frame !== null ) this.frame.its = true; return this.trial.turn % 2 === 1; }
			if ( now - this.trial.asked > 3000 ) this.trial = null; // that scene is not drawn any more

		}
		c.calm = all.compiling === true ? 0 : c.calm + 1;
		if ( c.on !== null && now < c.next ) {

			if ( ++ c.n % LOOK !== 0 || now - c.last < SOON * 2 ** c.tries ) return c.on;
			const n = count( scene ); if ( less( n.lights, c.size.lights ) === false && less( n.objects, c.size.objects ) === false && ( c.far || less( c.size.lights, n.lights ) === false && less( c.size.objects, n.objects ) === false ) ) return c.on; // far ahead: more of anything does not change that

		}
		if ( this.trial !== null || c.calm < 8 || all.ready.size === 0 ) return c.on !== false;
		c.size = count( scene ); this.trial = { all, c, turn: 0, slow: 0, asked: now, since: now, n: 0, good: [], any: [], turns: [] }; // WebGL first: it is what is on the screen
		return false;

	}

	/** What a frame that loads or compiles moves. */
	things() {

		const { count, gpu, R } = this.twin, a = R.info, b = gpu.info.memory;
		return [ count.built, count.late, count.compiled, a.programs === null ? 0 : a.programs.length, a.memory.textures, a.memory.geometries, b.textures, b.geometries ].join();

	}

	ask() { if ( this.asked === false ) { this.asked = true; this.channel.port2.postMessage( 0 ); } }

	look() {

		const { ctx, waiting, frame } = this, now = performance.now(); this.asked = false;
		if ( frame !== null ) { // its task is over

			this.frame = null; frame.js = now - frame.from; frame.things = frame.things === this.things() && frame.trial.all.compiling === false;
			frame.fence = ctx.fenceSync( ctx.SYNC_GPU_COMMANDS_COMPLETE, 0 ); ctx.flush();
			if ( frame.fence !== null ) waiting.push( frame );

		}
		while ( waiting.length > 0 ) {

			const f = waiting[ 0 ], is = ctx.clientWaitSync( f.fence, 0, 0 );
			if ( is === ctx.TIMEOUT_EXPIRED && now - f.from < 5000 ) break;
			ctx.deleteSync( f.fence ); waiting.shift();
			if ( is !== ctx.TIMEOUT_EXPIRED && is !== ctx.WAIT_FAILED && f.trial === this.trial && f.turn === this.trial.turn && f.its === true ) this.note( f, Math.max( f.js, now - Math.max( f.from, this.end ) ), now );
			this.end = now;

		}
		if ( waiting.length > 0 ) this.ask();

	}

	note( f, ms, now ) {

		const t = this.trial;
		if ( t.turn === 0 && t.c.on === true && ms > 3 * t.c.cost && ++ t.slow === 2 ) { // as far behind as it was: two such frames are enough

			t.c.last = now; t.c.next = Infinity; t.c.far = true; t.c.tries = Math.min( t.c.tries + 1, 8 ); this.trial = null; return;

		}
		if ( ++ t.n <= SKIP ) { t.since = now; return; }
		t.any.push( ms ); if ( f.things === true ) t.good.push( ms );
		if ( t.good.length < TURN && t.n < LONGEST && ! ( now - t.since > PATIENCE && t.any.length >= 3 ) ) return;
		t.turns.push( t.good.length >= 3 ? t.good : t.any ); t.turn ++; t.n = 0; t.good = []; t.any = [];
		if ( t.turn % 2 === 1 ) return;

		const side = i => middle( t.turns.filter( ( _, k ) => k % 2 === i ).flat() ), gl = side( 0 ), gpu = side( 1 ), far = gpu < gl * FAR, clear = far || gl < gpu * FAR;
		if ( t.turn === 2 && clear === false ) return;
		const { c, all } = t, was = c.on; this.trial = null; c.on = gl > 0 && gpu > 0 ? gpu < gl * FASTER : was !== false; // ( a page whose clock stands still, for a test )
		c.far = c.on && far; c.cost = gpu; c.last = now; c.next = c.on && far ? Infinity : now + AGAIN * 2 ** c.tries; c.tries = Math.min( c.tries + 1, 8 );
		const { log } = this.twin.gate; if ( was !== c.on || log.length < 100 ) log.push( `${ all.scene }: a frame takes ${ gl.toFixed( 1 ) } ms by WebGL, ${ gpu.toFixed( 1 ) } by WebGPU: ${ c.on ? 'WebGPU' : 'WebGL' }` );

	}

	dispose() { this.trial = this.frame = null; for ( const f of this.waiting ) this.ctx.deleteSync( f.fence ); this.waiting.length = 0; this.channel.port1.close(); }

}
