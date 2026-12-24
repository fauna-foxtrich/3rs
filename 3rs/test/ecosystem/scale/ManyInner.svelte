<script>
	import * as THREE from 'three';
	import { T, useTask, useThrelte } from '@threlte/core';
	let { store, n, mat } = $props();
	const ctx = useThrelte(); store.scene = ctx.scene; store.ctx = ctx;
	const g = new THREE.BoxGeometry(), m = new THREE.MeshStandardMaterial(), all = Array.from( { length: n }, ( _, i ) => i );
	let y = $state( 0 ); useTask( d => { y += d; } );
</script>
<T.PerspectiveCamera makeDefault position={ [ 0, 0, 60 ] } fov={ 60 } far={ 500 } /><T.DirectionalLight position={ [ 3, 5, 8 ] } castShadow />
{#each all as i ( i )}
	{#if mat === 'shared'}<T.Mesh geometry={ g } material={ m } position={ [ i % 100 - 50, ( i / 100 | 0 ) % 60 - 30, - ( i / 6000 | 0 ) * 2 ] } castShadow={ i % 2 === 0 } rotation.y={ i % 10 ? 0 : y } />
	{:else}<T.Mesh position={ [ i % 100 - 50, ( i / 100 | 0 ) % 60 - 30, - ( i / 6000 | 0 ) * 2 ] } castShadow={ i % 2 === 0 } rotation.y={ i % 10 ? 0 : y }><T.BoxGeometry /><T.MeshStandardMaterial /></T.Mesh>{/if}
{/each}
