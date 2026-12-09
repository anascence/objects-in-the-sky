// Usage and source URL: see README.md.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, join, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import draco from 'draco3dgltf';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Provide the source GLB and output GLB paths.');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco.createDecoderModule(),
  'meshopt.encoder': MeshoptEncoder,
});
const doc = await io.read(input);
const root = doc.getRoot();
const scene = root.getDefaultScene();
const named = (name) => {
  const node = root.listNodes().find((node) => node.getName().endsWith(`:${name}`));
  if (!node) throw new Error(`Missing NASA source node ${name}`);
  return node;
};

// The port flap has a broken transform in the public export. Reflect the
// working starboard wing about Z=0, retaining both halves of the flap.
named('flap1_rot').traverse((node) => node.setMesh(null));
named('flap2_rot').traverse((node) => {
  if (node.getMesh()) {
    const reflected = node.getWorldMatrix().map((value, i) => i % 4 === 2 ? -value : value);
    scene.addChild(doc.createNode(node.getName()).setMesh(node.getMesh()).setMatrix(reflected));
  }
});

// The first two membranes have duplicate geometry for their reverse faces.
// Render both faces of one mesh per membrane to avoid flicker at grazing angles.
for (const name of ['poly_p2_l1_bot', 'poly_p2_l2_bot']) named(name).setMesh(null);
root.listMaterials().find((m) => m.getName().endsWith(':shld_silv1')).setDoubleSided(true);

// Two panels have their cell, backing, and frame slots permuted in the export.
for (const name of ['slrpnl2', 'slrpnl3']) {
  const [frame, cells, backing] = named(name).getMesh().listPrimitives();
  const [cellFinish, backingFinish, frameFinish] = [frame, cells, backing].map((p) => p.getMaterial());
  cells.setMaterial(cellFinish);
  backing.setMaterial(backingFinish);
  frame.setMaterial(frameFinish);
}

root.listExtensionsUsed().find((ext) => ext.extensionName === 'KHR_draco_mesh_compression').dispose();
await doc.transform(flatten(), join({ keepMeshes: false, keepNamed: false }), dedup(), prune(), weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: 0.26, error: 0.0007 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16 }));
await io.write(output, doc);
