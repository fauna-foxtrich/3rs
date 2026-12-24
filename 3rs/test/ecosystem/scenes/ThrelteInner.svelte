<script>
	import * as THREE from 'three';
	import { T, useTask, useThrelte } from '@threlte/core';
	let { store } = $props();
	const ctx = useThrelte(); store.scene = ctx.scene; store.ctx = ctx;
	let step = $state( 0 ), y = $state( 0 ), items = $state( [ 0, 1, 2, 3, 4, 5, 6 ] ), kept = $state( new THREE.Group() ), nested = $state( { mesh: new THREE.Mesh( new THREE.OctahedronGeometry( 0.4 ), new THREE.MeshNormalMaterial() ) } );
	store.next = () => { step ++; if ( step === 3 ) items.splice( 2, 1 ); if ( step === 4 ) items.reverse(); if ( step === 5 ) items.push( 9 ); nested.mesh.position.x = step; };
	useTask( d => { y += d; } );
</script>
<T.PerspectiveCamera makeDefault position={ [ 0, 0, 9 ] } fov={ 50 } oncreate={ r => r.lookAt( 0, 0, 0 ) } />
<T.DirectionalLight position={ [ 3, 5, 8 ] } castShadow shadow.camera.far={ 40 } /><T.AmbientLight intensity={ 0.5 } />
<T.Group name="row" position.y={ Math.sin( y * 3 ) * 0.3 }>
	{#each items as i ( i ) }
		<T.Mesh name={ 'm' + i } position={ [ i - 3, 0, 0 ] } rotation.x={ y + i } scale={ step > i ? 1.3 : 1 } castShadow receiveShadow><T.BoxGeometry args={ [ 0.6, 0.6, 0.6 + ( step % 2 ) * 0.3 ] } />{#if step % 3 }<T.MeshStandardMaterial color="hotpink" />{:else }<T.MeshBasicMaterial color="orange" />{/if }</T.Mesh>
	{/each }
</T.Group>
{#if step !== 2 }<T is={ kept } name="kept" position={ [ - 3, 2, 0 ] }><T.Mesh><T.SphereGeometry args={ [ 0.4, 12, 8 ] } /><T.MeshStandardMaterial transparent opacity={ 0.5 } /></T.Mesh></T>{/if }
<T is={ nested.mesh } name="nested" position.y={ 2 } />
<T.InstancedMesh name="inst" args={ [ undefined, undefined, 10 ] } oncreate={ r => { for ( let i = 0; i < 10; i ++ ) r.setMatrixAt( i, new THREE.Matrix4().makeTranslation( i * 0.5 - 2, - 2, 0 ) ); } }><T.SphereGeometry args={ [ 0.15, 8, 6 ] } /><T.MeshStandardMaterial /></T.InstancedMesh>
