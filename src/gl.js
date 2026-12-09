export function createProgram(gl, vsSource, fsSource) {
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(`Shader compile error:\n${gl.getShaderInfoLog(s)}`);
    }
    return s;
  };
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, vsSource));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fsSource));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Program link error:\n${gl.getProgramInfoLog(program)}`);
  }

  const setters = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    const loc = gl.getUniformLocation(program, info.name);
    switch (info.type) {
      case gl.FLOAT: setters[info.name] = (v) => gl.uniform1f(loc, v); break;
      case gl.FLOAT_VEC2: setters[info.name] = (v) => gl.uniform2fv(loc, v); break;
      case gl.FLOAT_VEC3: setters[info.name] = (v) => gl.uniform3fv(loc, v); break;
      case gl.FLOAT_VEC4: setters[info.name] = (v) => gl.uniform4fv(loc, v); break;
      default: setters[info.name] = (v) => gl.uniform1i(loc, v);
    }
  }

  return {
    use(uniforms = {}) {
      gl.useProgram(program);
      for (const [name, value] of Object.entries(uniforms)) setters[name]?.(value);
    },
  };
}

export function createTarget(gl, width, height) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return {
    tex, fbo, width, height,
    dispose() { gl.deleteTexture(tex); gl.deleteFramebuffer(fbo); },
  };
}

export function createDataTexture1D(gl, data, size) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, size, 1, 0, gl.RGBA, gl.FLOAT, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

// Seamless tileable 2D RGBA fBm texture for disk turbulence and Milky Way
// clouds, replacing costly per-pixel 3D fBm hash loops with hardware fetches.
export function createNoiseTexture(gl, size = 256) {
  const hash = (ix, iy, seed) => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const tileNoise = (x, y, period, seed) => {
    const px = ((x % period) + period) % period;
    const py = ((y % period) + period) % period;
    const ix = Math.floor(px), iy = Math.floor(py);
    const fx = px - ix, fy = py - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const ix1 = (ix + 1) % period, iy1 = (iy + 1) % period;
    const a = hash(ix, iy, seed), b = hash(ix1, iy, seed);
    const c = hash(ix, iy1, seed), d = hash(ix1, iy1, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  const fbm = (u, v, baseFreq, octaves, seed) => {
    let sum = 0, amp = 0.5, norm = 0, freq = baseFreq;
    for (let o = 0; o < octaves; o++) {
      sum += amp * tileNoise(u * freq, v * freq, freq, seed + o * 31);
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  };

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const o = (y * size + x) * 4;
      data[o] = Math.round(fbm(u, v, 8, 4, 1) * 255);
      data[o + 1] = Math.round(fbm(u, v, 8, 4, 97) * 255);
      data[o + 2] = Math.round(fbm(u, v, 16, 4, 211) * 255);
      data[o + 3] = Math.round(fbm(u, v, 4, 3, 353) * 255);
    }
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}
