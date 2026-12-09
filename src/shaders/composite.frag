#version 300 es
// HDR -> display: bloom mix, exposure, ACES filmic tone curve, sRGB encoding.
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uHdr;
uniform sampler2D uBloom;
uniform float uBloomStrength;
uniform float uBloomLevels;
uniform float uExposure;
uniform float uTime;
uniform int uToneMap;         // 0 hue-preserving Reinhard, 1 ACES filmic

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// Extended Reinhard on luminance only: keeps the chromaticity of each pixel,
// so blackbody hues survive and dim regions are not crushed by a toe.
vec3 reinhardLuminance(vec3 c, float white) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (l <= 0.0) return vec3(0.0);
  float lo = l * (1.0 + l / (white * white)) / (1.0 + l);
  vec3 o = c * (lo / l);
  // Roll overexposed channels towards white instead of clipping the hue.
  float m = max(o.r, max(o.g, o.b));
  if (m > 1.0) o = mix(o / m, vec3(1.0), clamp((m - 1.0) * 0.5, 0.0, 1.0));
  return clamp(o, 0.0, 1.0);
}

vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec3 hdr = texture(uHdr, vUv).rgb;
  vec3 bloom = texture(uBloom, vUv).rgb / uBloomLevels;
  vec3 c = mix(hdr, bloom, uBloomStrength) * uExposure;
  c = toSRGB(uToneMap == 1 ? aces(c) : reinhardLuminance(c, 6.0));
  float v = smoothstep(1.25, 0.35, length(vUv - 0.5));
  c *= mix(0.82, 1.0, v);
  // Triangular dither against banding in the dark sky.
  vec2 p = gl_FragCoord.xy + fract(uTime) * 61.0;
  float n = fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453)
          + fract(sin(dot(p, vec2(39.3468, 11.135))) * 24634.6345) - 1.0;
  outColor = vec4(c + n / 255.0, 1.0);
}
