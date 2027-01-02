// 3rs: the uniform blocks of many objects in few GPU buffers.
//
// three gives every object's uniforms a GPUBuffer of their own and writes each with writeBuffer(), one to three calls per moved
// object and frame. Here such a block is a slot of a page; the page has a copy in ordinary memory, updateBinding() writes
// into the copy, and one writeBuffer() per page goes out before the submit whose commands read it. Everything three writes to a uniform
// buffer takes effect at the next submit anyway: the last write before it is what all its draws see. So the draws see the same bytes.
//
// - The bind group names page, offset and size. Layouts, shaders and pipelines are as before, and setBindGroup has no dynamic offset.
// - Only blocks of node uniforms that belong to one object (or compute node). Shared ones (camera, lights), arrays, storage: as before.
// - Code that asks for a block's own buffer, `renderer.backend.get( binding ).buffer`, gets one (detach). Three then writes to that
//   buffer at once, as before, and before each submit it is copied into the slot: what user code wrote there is seen by every draw.
// - A slot that is given back is used again only after the submit of the outermost pass: commands already recorded may read it.

import { slab } from '../../../wasm/slab.js';
import { recordSettle, recordLeave } from '../../../wasm/record.js';

const CHUNK = 1024; // what is dirty is noted per chunk
const GAP = 8; // so many clean chunks are written along rather than starting another writeBuffer()
const FIRST_PAGE = 16384, LAST_PAGE = 1048576;
const LARGEST = 1024; // a larger block has a buffer of its own

// freed with the page, at the latest
function allocate( page, size ) {

	try {

		return slab.mallocFor( page, size );

	} catch ( e ) {

		if ( e instanceof slab.OutOfMemory ) return 0; throw e;

	}

}

class Page {

	constructor( device, size, index, base = - 1 ) {

		this.size = size;
		this.buffer = device.createBuffer( { label: 'uniformPage_' + index, size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST | ( base < 0 ? 0 : GPUBufferUsage.COPY_SRC ) } );

		// with batches ( WebGPUBatcher.js ): its place among all pages, and the chunks that have changed since they were copied there
		this.base = base;
		this.stale = base < 0 ? null : new Uint8Array( size / CHUNK );

		// the copy lies in the kernel's memory, which writes matrices into it ( src/wasm/record.js ). 0: there is no room, or a GPU may not read from it
		this.address = slab.growth === 'resizable' ? 0 : allocate( this, size );
		this.generation = - 1;
		this.view = this.address === 0 ? new Uint32Array( size / 4 ) : null;

		// with batches the kernel notes what it writes ( 3rs/kernel/src/batch.rs )
		this.marksAt = base < 0 || this.address === 0 ? 0 : allocate( this, size / CHUNK );
		this.marks = new Uint8Array( this.marksAt === 0 ? size / CHUNK : 0 );
		if ( this.marksAt !== 0 ) this.dirty.fill( 0 );
		this.isDirty = false;
		this.unseen = 0; // address of as many bytes, set by the kernel where it has written without telling ( src/wasm/bundles.js ); 0: it does not
		this.wanted = false; // draws that are to be submitted read the page: with what is `unseen`
		this.top = 0; // bytes given out so far
		this.used = 0; // slots in use

	}

	get dirty() {

		if ( this.marksAt === 0 ) return this.marks;
		if ( this.marks.buffer !== slab.buffer || this.marks.length === 0 ) this.marks = new Uint8Array( slab.buffer, this.marksAt, this.size / CHUNK );
		return this.marks;

	}

	get words() {

		if ( this.address !== 0 ) {

			recordSettle();
			if ( this.generation !== slab.generation ) {

				this.view = new Uint32Array( slab.buffer, this.address, this.size / 4 ); this.generation = slab.generation;

			}

		}

		return this.view;

	}

	/** The GPU buffer is gone: so is the copy. */
	destroy() {

		this.buffer.destroy();
		if ( this.address !== 0 ) slab.free( this.address );
		if ( this.marksAt !== 0 ) slab.free( this.marksAt );
		if ( this.unseen !== 0 ) { slab.free( this.unseen ); this.unseen = 0; }

	}

	/** From here on the kernel may write blocks by itself. False: no memory. */
	watch() {

		if ( this.unseen !== 0 ) return true;
		const n = this.size / CHUNK;
		this.unseen = allocate( this, n );
		if ( this.unseen === 0 ) return false;
		slab.U8.fill( 0, this.unseen, this.unseen + n );
		return true;

	}

	/** What the kernel has written goes out with the next flush. */
	see() {

		const { U8 } = slab, { unseen, dirty } = this;
		for ( let i = 0, l = dirty.length; i < l; i ++ ) if ( U8[ unseen + i ] !== 0 ) { U8[ unseen + i ] = 0; dirty[ i ] = 1; this.isDirty = true; }

	}

	mark( from, to ) {

		const { dirty } = this;
		for ( let i = Math.floor( from / CHUNK ), l = Math.ceil( to / CHUNK ); i < l; i ++ ) dirty[ i ] = 1;
		this.isDirty = true;

	}

}

/** What backend.get( binding ) is for a block in the pool. */
class PooledBlock {

	constructor( pool, binding, page, offset, size, stride ) {

		this.pool = pool;
		this.binding = binding;
		this.page = page;
		this.offset = offset;
		this.size = size;
		this.stride = stride;
		this.own = null; // its own GPUBuffer, once somebody asked for it
		this.entry = null; // src/wasm/bundles.js

	}

	get buffer() {

		if ( this.own === null ) this.pool.detach( this );

		return this.own;

	}

}

class WebGPUUniformPool {

	constructor( backend ) {

		this.backend = backend;
		this.align = backend.device.limits.minUniformBufferOffsetAlignment;
		this.pages = [];
		this.free = new Map(); // stride -> slots { page, offset }
		this.leaving = [];
		this.detached = new Set(); // blocks with a buffer of their own
		this.open = new Set(); // render contexts and compute groups begun and not submitted ( by identity: one whose render threw is begun again )
		this.count = 0;
		this.writes = 0; // writeBuffer() calls made, for tests
		this.wanted = []; // pages that are
		this.batcher = null; // draws from a copy of the pages, if there is one

	}

	/** Where the last page ends, all pages being laid end to end, with gaps where one has gone. */
	get extent() {

		let end = 0; for ( const page of this.pages ) end = Math.max( end, page.base + page.size );
		return end;

	}

	_base( size ) {

		let at = 0;
		for ( const page of this.pages.slice().sort( ( a, b ) => a.base - b.base ) ) { if ( page.base - at >= size ) break; at = page.base + page.size; }
		return at;

	}

	/** Gives the binding a slot. false: it is not one for the pool. */
	create( binding ) {

		if ( binding.isNodeUniformsGroup !== true || binding.groupNode.shared === true ) return false;
		const size = binding.byteLength;
		if ( size === 0 || size > LARGEST ) return false;

		// with batches a slot is an element of an array, and its stride one of few
		const stride = this.batcher === null ? Math.ceil( size / this.align ) * this.align : 2 ** Math.ceil( Math.log2( Math.max( size, this.align ) ) ), free = this.free.get( stride );
		let page, offset;

		if ( free !== undefined && free.length > 0 ) {

			( { page, offset } = free.pop() );
			page.words.fill( 0, offset / 4, ( offset + stride ) / 4 ); // a new buffer is zero, and three does not write zeros
			page.mark( offset, offset + stride );

		} else {

			page = this.pages[ this.pages.length - 1 ];

			if ( page !== undefined && this.batcher !== null ) page.top = Math.ceil( page.top / stride ) * stride;

			if ( page === undefined || page.top + stride > page.size ) {

				const bytes = page === undefined ? FIRST_PAGE : Math.min( LAST_PAGE, page.size * 4 );
				page = new Page( this.backend.device, bytes, this.count ++, this.batcher === null ? - 1 : this._base( bytes ) );
				this.pages.push( page );

			}

			offset = page.top;
			page.top += stride;

		}

		page.used ++;
		this.backend.data.set( binding, new PooledBlock( this, binding, page, offset, size, stride ) );

		return true;

	}

	/** Takes over what three would write to the block's buffer now. */
	update( block, binding ) {

		const ranges = binding.updateRanges, { page } = block, to = page.words, at = block.offset / 4;
		const from = binding._getBufferForType( 'uint' ); // the bits: an int uniform of -1 is a NaN among the floats

		if ( ranges.length === 0 ) to.set( from, at );
		else {

			for ( let i = 0; i < ranges.length; i ++ ) {

				const { start, count } = ranges[ i ];
				for ( let k = start, l = start + count; k < l; k ++ ) to[ at + k ] = from[ k ];

			}

		}

		page.mark( block.offset, block.offset + block.size );

	}

	/** The kernel has written into pages, and marked where. */
	changed() { for ( const page of this.pages ) if ( page.marksAt !== 0 ) page.isDirty = true; }

	/** Before a submit whose commands may read uniforms. */
	flush() {

		const { queue } = this.backend.device;
		if ( this.batcher !== null && this.batcher.used ) for ( const page of this.pages ) if ( page.unseen !== 0 ) this.want( page ); // ( a batch reads copies of the pages, and may have objects that the bundles moved )
		for ( let i = 0; i < this.wanted.length; i ++ ) if ( this.wanted[ i ].unseen !== 0 ) { recordSettle(); this.wanted[ i ].see(); }

		for ( const page of this.pages ) {

			if ( page.isDirty === false ) continue;

			void page.words; // ( settles what is published: that may move the memory )
			const { dirty } = page, l = dirty.length;

			for ( let i = 0; i < l; i ++ ) {

				if ( dirty[ i ] === 0 ) continue;

				let end = i + 1;
				for ( let k = end; k < l && k - end <= GAP; k ++ ) if ( dirty[ k ] === 1 ) end = k + 1;

				queue.writeBuffer( page.buffer, i * CHUNK, page.words, i * CHUNK / 4, ( end - i ) * CHUNK / 4 );
				this.writes ++;
				if ( page.stale !== null ) page.stale.fill( 1, i, end );
				i = end;

			}

			dirty.fill( 0 );
			page.isDirty = false;

		}

		if ( this.detached.size > 0 ) this.copy();

	}

	/** A draw that is being recorded reads the page. */
	want( page ) { if ( page.wanted === false ) { page.wanted = true; this.wanted.push( page ); } }

	/** Likewise, each page that the object's blocks are in. */
	wantOf( renderObject ) {

		for ( const { bindings } of renderObject.getBindings() ) for ( let i = 0; i < bindings.length; i ++ ) {

			const block = bindings[ i ].isNodeUniformsGroup === true ? this.backend.get( bindings[ i ] ) : null;
			if ( block instanceof PooledBlock ) this.want( block.page );

		}

	}

	/** What detached blocks hold now, their owners' writes included, into their slots. */
	copy() {

		const { device } = this.backend, encoder = device.createCommandEncoder( { label: 'uniformCopies' } );

		for ( const { own, page, offset, size } of this.detached ) {

			encoder.copyBufferToBuffer( own, 0, page.buffer, offset, size );
			if ( page.stale !== null ) page.stale[ Math.floor( offset / CHUNK ) ] = 1; // ( no slot crosses a chunk, with batches )

		}

		device.queue.submit( [ encoder.finish() ] );

	}

	/** After the submit of a render context or compute group. */
	submitted( context ) {

		this.open.delete( context );
		if ( this.open.size > 0 ) return;
		if ( this.batcher !== null ) this.batcher.submitted();
		for ( let i = 0; i < this.wanted.length; i ++ ) this.wanted[ i ].wanted = false;
		this.wanted.length = 0;
		if ( this.leaving.length === 0 ) return;

		for ( const block of this.leaving ) {

			const { page, offset, stride } = block;

			if ( block.own !== null ) {

				this.detached.delete( block );
				block.own.destroy();

			}

			let free = this.free.get( stride );
			if ( free === undefined ) this.free.set( stride, free = [] );
			free.push( { page, offset } );
			page.used --;

		}

		this.leaving.length = 0;

		// pages nobody uses, but for the last one

		for ( let i = this.pages.length - 2; i >= 0; i -- ) {

			const page = this.pages[ i ];
			if ( page.used > 0 ) continue;

			this.pages.splice( i, 1 );
			for ( const [ stride, free ] of this.free ) this.free.set( stride, free.filter( slot => slot.page !== page ) );
			page.destroy();

		}

	}

	destroy( block ) {

		// its own buffer goes with the slot: until the submit it still has to be copied there, or draws already recorded lose what users wrote to it

		this.leaving.push( block );

		if ( this.open.size > 0 ) {

			// begin and finish of a pass are in one synchronous call: what is still open afterwards has thrown and will not be submitted

			if ( this.leaving.length === 1 ) queueMicrotask( () => {

				this.open.clear(); this.submitted( null );

			} );

		} else this.submitted( null );

	}

	/** A buffer of its own for a block, with the numbers it has now. */
	detach( block ) {

		const { backend } = this;
		recordLeave( block.binding );
		if ( block.entry !== null ) block.entry.good = false;

		block.own = backend._createUniformBuffer( block.binding, GPUBufferUsage.COPY_SRC );
		backend.device.queue.writeBuffer( block.own, 0, block.page.words, block.offset / 4, block.size / 4 );
		this.detached.add( block );

	}

	/** Pages in use stay: the device may be the application's and outlive the renderer, and three does not destroy the buffers of objects here either. */
	dispose() {

		if ( this.batcher !== null ) this.batcher.dispose();
		for ( const page of this.pages ) if ( page.used === 0 ) page.destroy();
		this.pages = this.pages.filter( page => page.used > 0 );
		this.free.clear();

	}

}

export { PooledBlock };
export default WebGPUUniformPool;
