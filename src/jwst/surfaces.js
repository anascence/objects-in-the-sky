// Use metre-scale coordinates instead of the source UV islands so that foil
// detail continues across panels and stays attached when the camera moves.
const noise = /* glsl */`
  float grainHash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float grain(vec3 p) {
    vec3 i = floor(p);
    vec3 f = smoothstep(vec3(0.0), vec3(1.0), fract(p));
    float a = mix(mix(grainHash(i), grainHash(i+vec3(1,0,0)), f.x),
                  mix(grainHash(i+vec3(0,1,0)), grainHash(i+vec3(1,1,0)), f.x), f.y);
    float b = mix(mix(grainHash(i+vec3(0,0,1)), grainHash(i+vec3(1,0,1)), f.x),
                  mix(grainHash(i+vec3(0,1,1)), grainHash(i+vec3(1,1,1)), f.x), f.y);
    return (mix(a, b, f.z) - 0.5) * (1.0 - smoothstep(0.3, 0.9, length(fwidth(p))));
  }
  float seam(float cell, float width) {
    float d = abs(fract(cell + 0.5) - 0.5);
    float aa = max(fwidth(cell), 0.001);
    return (1.0 - smoothstep(width, width + aa, d)) * (1.0 - smoothstep(0.18, 0.55, aa));
  }
`;

const foil = /* glsl */`
  float folds = grain(vSurface * vec3(1.8, 3.0, 3.9));
  float creases = grain(vSurface * vec3(7.0, 13.0, 18.0) + folds * 1.8);
  float fine = grain(vSurface * 63.0);
  roughnessFactor = clamp(roughnessFactor + folds * 0.29 + creases * 0.28 + fine * 0.12, 0.13, 0.85);
  diffuseColor.rgb *= 1.0 + folds * 0.39 + creases * 0.18 + fine * 0.07;
`;

const finishes = {
  mirror: /* glsl */`
    float polish = grain(vSurface * vec3(3.0, 1.65, 1.65));
    roughnessFactor += polish * 0.065;
    diffuseColor.rgb *= 0.99 + polish * 0.10;
  `,
  shield: /* glsl */`
    ${foil}
    float strip = seam(vSurface.z / 0.94 + vSurface.x * 0.038, 0.012);
    diffuseColor.rgb *= 1.0 - 0.16 * strip;
    roughnessFactor += 0.16 * strip;
    // The cameras above the membrane see the silvery face; below, the
    // aluminium-coated Kapton is represented by a warmer foil finish.
    if (!gl_FrontFacing) diffuseColor.rgb *= vec3(1.12, 0.81, 0.69);
  `,
  blanket: foil,
  cells: /* glsl */`
    float alongPanel = mod(vSurface.x + 6.895, 1.106);
    vec2 grid = vec2(alongPanel * (7.0 / 1.031), (vSurface.z + 1.10) * (12.0 / 2.20));
    float gap = max(seam(grid.x, 0.025), seam(grid.y, 0.022));
    float trace = 0.19 * seam(grid.y - 0.5, 0.008);
    float tile = grain(vec3(floor(grid) * 0.63, 2.2));
    diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 + 0.29 * tile), vec3(0.105, 0.16, 0.23), max(gap, trace));
    roughnessFactor += 0.19 * gap;
  `,
};

export function textureMaterial(material, finish) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurface;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSurface;\n${noise}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${finishes[finish]}`);
    if (finish === 'shield' || finish === 'blanket') {
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', /* glsl */`
        #include <normal_fragment_maps>
        float height = folds * 0.010 + creases * 0.0019;
        vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
        vec3 rx = cross(dy, normal), ry = cross(normal, dx);
        float det = dot(dx, rx);
        vec3 gradient = sign(det) * (dFdx(height) * rx + dFdy(height) * ry);
        normal = normalize(max(abs(det), 1e-10) * normal - gradient);
      `);
    }
  };
  material.customProgramCacheKey = () => `webb-${finish}`;
}
