import { BackSide, BufferAttribute, BufferGeometry, Group, Mesh, Points, ShaderMaterial, SphereGeometry } from 'three';

export function createSky(pixelRatio) {
  const sky = new Group();
  const dome = new Mesh(new SphereGeometry(95, 32, 16), new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    vertexShader: /* glsl */`
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3 vDirection;
      void main() {
        vec3 dir = normalize(vDirection);
        float band = abs(dot(dir, normalize(vec3(0.31, 0.82, -0.47))));
        float glow = exp(-12.0 * band * band);
        gl_FragColor = vec4(vec3(0.0014, 0.0025, 0.006) + glow * vec3(0.004, 0.006, 0.014), 1.0);
        #include <colorspace_fragment>
      }
    `,
  }));
  dome.renderOrder = -2;
  sky.add(dome);

  const count = 4000;
  const positions = new Float32Array(count * 3);
  const styles = new Float32Array(count * 3);
  let seed = 0x57454242;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    const height = 2 * random() - 1;
    const angle = 2 * Math.PI * random();
    const r = Math.sqrt(1 - height ** 2);
    const brightness = random() ** 5;
    positions.set([70 * r * Math.cos(angle), 70 * height, 70 * r * Math.sin(angle)], i * 3);
    styles.set([1.25 + 2.45 * brightness, 0.15 + 0.85 * brightness, random()], i * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('starStyle', new BufferAttribute(styles, 3));
  const stars = new Points(geometry, new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { pixelRatio: { value: pixelRatio } },
    vertexShader: /* glsl */`
      attribute vec3 starStyle;
      uniform float pixelRatio;
      varying vec2 vStyle;
      void main() {
        vStyle = starStyle.yz;
        gl_PointSize = starStyle.x * pixelRatio;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      varying vec2 vStyle;
      void main() {
        float radius = length(gl_PointCoord - 0.5);
        float opacity = exp(-18.0 * radius * radius) * (1.0 - smoothstep(0.40, 0.50, radius));
        vec3 tint = mix(vec3(0.60, 0.74, 1.0), vec3(1.0, 0.83, 0.62), vStyle.y);
        gl_FragColor = vec4(tint, opacity * vStyle.x);
        #include <colorspace_fragment>
      }
    `,
  }));
  stars.renderOrder = -1;
  sky.add(stars);
  return sky;
}
