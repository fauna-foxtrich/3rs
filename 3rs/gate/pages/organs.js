// For tests and measurements: fetches the organ modules that are never embedded (src/wasm/geom.js, "loading") and waits for
// them, so that a comparison has the kernel from its first operation on. base: the tree's URL, ending in '/'. In a tree
// whose organs are all embedded, and in one without 3rs, it does nothing. Node reads the files as soon as an organ is asked
// for; there too, small operations do not ask, so tests call this.
export async function organsHere( base ) {

	const { slab } = await import( base + 'src/wasm/slab.js' ).catch( () => ( {} ) );
	if ( ! slab ) return;
	for ( const name of [ 'geom', 'solids', 'data' ] ) {

		if ( await import( base + 'src/wasm/' + name + '.wasm.js' ).catch( () => null ) !== null ) continue; // embedded: an older tree
		const m = await import( base + 'src/wasm/' + name + '.wasm.url.js' ).catch( () => null );
		if ( m !== null ) slab.organReady( name, m[ name.toUpperCase() + '_WASM' ] );

	}

	await slab._compiled();

}
