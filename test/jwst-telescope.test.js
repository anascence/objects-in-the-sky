import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Box3, DoubleSide, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { inspections, overview } from '../src/jwst/observatory.js';

const data = await readFile(new URL('../public/media/webb-observatory.glb', import.meta.url));
const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, '');
const bounds = new Box3().setFromObject(scene, true);

test('the local NASA asset decodes into a batched, deployed observatory', () => {
  const surfaces = new Set();
  const membranes = [];
  let meshes = 0;
  scene.traverse((node) => {
    if (!node.isMesh) return;
    meshes++;
    const finish = node.material.name.split(':').pop();
    surfaces.add(finish);
    if (finish === 'shld_silv1') membranes.push(node.material.side);
    assert.ok(!node.name.includes('poly_p2_l1_bot') && !node.name.includes('poly_p2_l2_bot'));
  });
  assert.ok(meshes > 10 && meshes < 70);
  for (const finish of ['mirror_blinn', 'shld_silv1', 'sacells_blinn']) {
    assert.ok(surfaces.has(finish), `missing ${finish}`);
  }
  assert.deepEqual(membranes, [DoubleSide], 'the batched sunshield renders both faces without duplicate meshes');
  const size = bounds.getSize(new Vector3());
  assert.ok(size.x > 20 && size.x < 23, `unexpected length: ${size.x}`);
  assert.ok(size.y > 11 && size.y < 13, `unexpected height: ${size.y}`);
  assert.ok(size.z > 14 && size.z < 15, `unexpected width: ${size.z}`);
});

test('camera targets are in the asset and on the correct side of the sunshield', () => {
  for (const { target, view, distance } of [overview, ...Object.values(inspections)]) {
    assert.ok(bounds.containsPoint(new Vector3(...target)));
    assert.ok(new Vector3(...view).length() > 0 && distance > 0);
  }
  assert.ok(inspections.primary.target[1] > inspections.sunshield.target[1]);
  assert.ok(inspections.bus.target[1] < inspections.sunshield.target[1]);
  assert.ok(inspections.secondary.target[0] > inspections.primary.target[0]);
});

test('all five solar panels have cells on the Sun-facing surface', () => {
  const centers = [-6.375, -5.269, -4.163, -3.057, -1.951];
  const panelTriangles = centers.map(() => 0);
  scene.traverse((node) => {
    if (!node.isMesh || !node.material.name.endsWith(':sacells_blinn')) return;
    const { index, attributes: { position } } = node.geometry;
    const point = (indexPosition) => new Vector3().fromBufferAttribute(position, index.getX(indexPosition))
      .applyMatrix4(node.matrixWorld);
    for (let i = 0; i < index.count; i += 3) {
      const a = point(i), b = point(i + 1), c = point(i + 2);
      const panel = centers.findIndex((x) => Math.abs(x - (a.x + b.x + c.x) / 3) < 0.53);
      assert.notEqual(panel, -1);
      assert.ok(b.sub(a).cross(c.sub(a)).normalize().y < -0.9, 'the cell surface faces below the sunshield');
      panelTriangles[panel]++;
    }
  });
  assert.deepEqual(panelTriangles, [2, 2, 2, 2, 2]);
});
