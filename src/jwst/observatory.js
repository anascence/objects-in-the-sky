import { DirectionalLight, HemisphereLight, PMREMGenerator } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { textureMaterial } from './surfaces.js';

// Camera targets in the NASA asset's coordinates (+X toward the front of the
// mirrors, +Y above the sunshield). Distances are for a 42° landscape camera.
export const overview = { target: [0, 4.15, 0], view: [1.5, 0.58, -1.12], distance: 24.5 };
export const inspections = {
  primary: { target: [1.05, 6.25, 0], view: [1, 0.13, -0.5], distance: 11 },
  secondary: { target: [8.25, 6.32, 0], view: [-0.55, 0.28, -1], distance: 6 },
  sunshield: { target: [0, 2.6, 0], view: [0.6, 0.34, -1.25], distance: 23 },
  instruments: { target: [-1.0, 3.9, 0], view: [-1, 0.32, -0.7], distance: 7 },
  bus: { target: [-1.55, 0.65, 0], view: [-0.5, -0.86, 1], distance: 13 },
};

function finishMaterials(materials) {
  for (const material of materials) {
    const name = material.name.split(':').pop();
    if (name === 'mirror_blinn') {
      material.color.set(0xf6be58);
      material.metalness = 0.93;
      material.roughness = 0.23;
      textureMaterial(material, 'mirror');
    } else if (name === 'shld_silv1') {
      material.color.set(0xc0c7d4);
      material.metalness = 0.86;
      material.roughness = 0.39;
      textureMaterial(material, 'shield');
    } else if (name === 'sacells_blinn') {
      material.color.set(0x243b73);
      material.metalness = 0.43;
      material.roughness = 0.35;
      textureMaterial(material, 'cells');
    } else if (/mli/.test(name)) {
      material.color.set(name.includes('pink') ? 0x9a7771 : name.includes('blk') ? 0x474954 : 0x848994);
      material.metalness = 0.49;
      material.roughness = 0.52;
      textureMaterial(material, 'blanket');
    } else if (/carbonfiber|bafl_graphite|paintedblack/.test(name)) {
      material.color.set(0x353942);
      material.roughness = 0.54;
    }
  }
}

export async function loadObservatory(renderer, scene) {
  const { scene: model } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    .loadAsync(`${import.meta.env.BASE_URL}media/webb-observatory.glb`);
  const materials = new Set();
  model.traverse((object) => {
    if (object.isMesh) materials.add(object.material);
  });
  finishMaterials(materials);

  const room = new RoomEnvironment();
  const generator = new PMREMGenerator(renderer);
  const lighting = generator.fromScene(room, 0.05, 0.1, 100, { size: 128 });
  generator.dispose();
  room.dispose();
  scene.environment = lighting.texture;
  scene.environmentIntensity = 0.73;
  scene.environmentRotation.y = 0.85;
  scene.add(new HemisphereLight(0xe4edff, 0x8c99bb, 0.52));
  for (const [color, intensity, position] of [
    [0xffedd6, 2.9, [8, 12, -6]],
    [0xaecbff, 1.5, [-8, 5, 9]],
    [0xdce7fb, 1.35, [3, -7, 5]],
  ]) {
    const light = new DirectionalLight(color, intensity);
    light.position.set(...position);
    scene.add(light);
  }
  model.name = 'James Webb Space Telescope — NASA Goddard';
  scene.add(model);
}
