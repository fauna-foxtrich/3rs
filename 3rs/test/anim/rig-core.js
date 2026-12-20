// seeded random rigs shared by the differential tests, the gate scenarios and the benchmark.
// No import of three here: the gate page has no import map, so three is passed in.
export function rigFor( THREE ) {

function randTRS( rand, o, amount = 1 ) {

	o.position.set( ( rand() - 0.5 ) * 4 * amount, ( rand() - 0.5 ) * 4 * amount, ( rand() - 0.5 ) * 4 * amount );
	o.quaternion.set( rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5 ).normalize();
	o.scale.set( 0.5 + rand() * 1.5, 0.5 + rand() * 1.5, 0.5 + rand() * 1.5 ); // non-uniform

}

// A random bone hierarchy under a Group. `chain` biases towards long chains (deep trees).
function makeRig( rand, nBones, { chain = 0.5, name = 'b' } = {} ) {

	const root = new THREE.Group();
	randTRS( rand, root );
	const bones = [];

	for ( let i = 0; i < nBones; i ++ ) {

		const bone = new THREE.Bone();
		bone.name = name + i;
		randTRS( rand, bone, 0.3 );
		const parent = i === 0 ? root : ( rand() < chain ? bones[ i - 1 ] : bones[ Math.floor( rand() * i ) ] );
		parent.add( bone );
		bones.push( bone );

	}

	root.updateMatrixWorld( true );
	const skeleton = new THREE.Skeleton( bones );
	return { root, bones, skeleton };

}

	return { randTRS, makeRig };

}
