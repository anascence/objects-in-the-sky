#version 300 es
// 3x3 tent upsample; additively blended onto the next larger mip.
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uRadius;

void main() {
  vec2 o = uTexel * uRadius;
  vec3 c = texture(uSrc, vUv).rgb * 4.0;
  c += (texture(uSrc, vUv + vec2(-o.x, 0)).rgb + texture(uSrc, vUv + vec2(o.x, 0)).rgb
      + texture(uSrc, vUv + vec2(0, -o.y)).rgb + texture(uSrc, vUv + vec2(0, o.y)).rgb) * 2.0;
  c += texture(uSrc, vUv + vec2(-o.x, -o.y)).rgb + texture(uSrc, vUv + vec2(o.x, -o.y)).rgb
     + texture(uSrc, vUv + vec2(-o.x, o.y)).rgb + texture(uSrc, vUv + vec2(o.x, o.y)).rgb;
  outColor = vec4(c / 16.0, 1.0);
}
