(function () {
  "use strict";

  const MANNEQUIN = [
    { origin: [-4, 24, -4], size: [8, 8, 8] }, { origin: [-4, 12, -2], size: [8, 12, 4] },
    { origin: [4, 12, -2], size: [4, 12, 4] }, { origin: [-8, 12, -2], size: [4, 12, 4] },
    { origin: [-0.1, 0, -2], size: [4, 12, 4] }, { origin: [-3.9, 0, -2], size: [4, 12, 4] },
  ];
  const FACES = {
    north: [[1, 1, 0], [0, 1, 0], [0, 0, 0], [1, 0, 0]], south: [[0, 1, 1], [1, 1, 1], [1, 0, 1], [0, 0, 1]],
    east: [[1, 1, 1], [1, 1, 0], [1, 0, 0], [1, 0, 1]], west: [[0, 1, 0], [0, 1, 1], [0, 0, 1], [0, 0, 0]],
    up: [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], down: [[0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 0, 0]],
  };

  const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  /** Compose two column-major transforms. */
  function multiply(a, b) {
    const out = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return out;
  }
  const translate = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  /** Rotate around X, Y or Z in degrees. */
  function rotateAxis(axis, degrees) {
    const t = degrees * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    if (axis === 0) return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
    if (axis === 1) return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
    return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  }
  const apply = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];

  /** A rotation about `pivot` in the editor space that Bedrock geometry maps into by mirroring X. */
  function pivoted(pivot, rotation) {
    if (!rotation) return identity();
    const p = [-pivot[0], pivot[1], pivot[2]];
    const r = multiply(rotateAxis(2, rotation[2]), multiply(rotateAxis(1, -rotation[1]), rotateAxis(0, -rotation[0])));
    return multiply(translate(p[0], p[1], p[2]), multiply(r, translate(-p[0], -p[1], -p[2])));
  }

  /** Flattens one Bedrock geometry into textured triangles in player space: `[x, y, z, u, v, shade]` per vertex. */
  function triangles(geometry, offset, out) {
    const description = geometry.description || {};
    const tw = description.texture_width || 64, th = description.texture_height || 64;
    const bones = new Map((geometry.bones || []).map(bone => [bone.name, bone]));
    const matrices = new Map();
    const boneMatrix = bone => {
      if (!bone) return translate(-offset[0] * 16, offset[1] * 16, offset[2] * 16);
      if (matrices.has(bone.name)) return matrices.get(bone.name);
      const m = multiply(boneMatrix(bones.get(bone.parent)), pivoted(bone.pivot || [0, 0, 0], bone.rotation));
      matrices.set(bone.name, m);
      return m;
    };
    const push = (a, b, c, ua, ub, uc) => {
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const length = Math.hypot(n[0], n[1], n[2]) || 1;
      const shade = 0.55 + 0.45 * Math.abs(n[1] / length) * 0.6 + 0.4 * Math.abs(n[2] / length) * 0.5 + 0.2 * Math.abs(n[0] / length) * 0.5;
      for (const [p, uv] of [[a, ua], [b, ub], [c, uc]]) out.push(p[0], p[1], p[2], uv[0], uv[1], Math.min(1, shade));
    };
    for (const bone of geometry.bones || []) {
      const m = boneMatrix(bone);
      for (const cube of bone.cubes || []) {
        const inflate = cube.inflate || 0;
        const size = cube.size, origin = cube.origin;
        const min = [-(origin[0] + size[0]) - inflate, origin[1] - inflate, origin[2] - inflate];
        const max = [min[0] + size[0] + 2 * inflate, min[1] + size[1] + 2 * inflate, min[2] + size[2] + 2 * inflate];
        const local = multiply(m, pivoted(cube.pivot || [0, 0, 0], cube.rotation));
        const faces = Array.isArray(cube.uv) ? boxUv(cube.uv, size) : cube.uv || {};
        for (const [name, corners] of Object.entries(FACES)) {
          const face = faces[name];
          if (!face || !face.uv_size) continue;
          const [u, v] = face.uv, [su, sv] = face.uv_size;
          const uvs = [[u, v], [u + su, v], [u + su, v + sv], [u, v + sv]].map(([x, y]) => [x / tw, y / th]);
          const points = corners.map(k => apply(local, [k[0] ? max[0] : min[0], k[1] ? max[1] : min[1], k[2] ? max[2] : min[2]]));
          push(points[0], points[1], points[2], uvs[0], uvs[1], uvs[2]);
          push(points[0], points[2], points[3], uvs[0], uvs[2], uvs[3]);
        }
      }
      const mesh = bone.poly_mesh;
      if (mesh && Array.isArray(mesh.polys)) {
        const uvOf = i => mesh.normalized_uvs ? [mesh.uvs[i][0], 1 - mesh.uvs[i][1]] : [mesh.uvs[i][0] / tw, mesh.uvs[i][1] / th];
        const at = i => apply(m, [-mesh.positions[i][0], mesh.positions[i][1], mesh.positions[i][2]]);
        for (const poly of mesh.polys) {
          for (let k = 1; k + 1 < poly.length; k++) {
            push(at(poly[0][0]), at(poly[k][0]), at(poly[k + 1][0]), uvOf(poly[0][2]), uvOf(poly[k][2]), uvOf(poly[k + 1][2]));
          }
        }
      }
    }
  }

  /** Expands legacy box UV into per-face rectangles. */
  function boxUv([u, v], [x, y, z]) {
    return { east: { uv: [u, v + z], uv_size: [z, y] }, north: { uv: [u + z, v + z], uv_size: [x, y] },
      west: { uv: [u + z + x, v + z], uv_size: [z, y] }, south: { uv: [u + 2 * z + x, v + z], uv_size: [x, y] },
      up: { uv: [u + z, v], uv_size: [x, z] }, down: { uv: [u + z + x, v + z], uv_size: [x, -z] } };
  }

  /** A fully opaque legacy hat region is unused. Modern atlases always support overlays. */
  function hasSkinHat(bitmap) {
    if (bitmap.width === bitmap.height) return true;
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 16;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return false;
    context.drawImage(bitmap, -32, 0);
    const { data } = context.getImageData(0, 0, 32, 16);
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
    return false;
  }

  /** Skin atlas coordinates stay in 64-pixel units even for high-resolution skins. */
  function skinVertices(slim, legacy, hat) {
    const arm = slim ? 3 : 4;
    const parts = [
      [[-4, 24, -4], [8, 8, 8], [0, 0], [32, 0]],
      [[-4, 12, -2], [8, 12, 4], [16, 16], [16, 32]],
      [[-4 - arm, 12, -2], [arm, 12, 4], [40, 16], [40, 32]],
      [[4, 12, -2], [arm, 12, 4], [32, 48], [48, 48]],
      [[-4, 0, -2], [4, 12, 4], [0, 16], [0, 32]],
      [[0, 0, -2], [4, 12, 4], [16, 48], [0, 48]],
    ];
    const cubes = [], layers = [], data = [];
    for (const [index, [origin, size, base, overlay]] of parts.entries()) {
      const mirror = legacy && (index === 3 || index === 5);
      for (const outer of [false, true]) {
        if (outer && (index === 0 ? !hat : legacy)) continue;
        const uv = boxUv(outer ? overlay : mirror ? parts[index - 1][2] : base, size);
        // Face the top and bottom of the atlas towards the front (-Z).
        for (const face of [uv.up, uv.down]) for (const axis of [0, 1]) {
          face.uv[axis] += face.uv_size[axis];
          face.uv_size[axis] *= -1;
        }
        if (mirror) {
          [uv.east, uv.west] = [uv.west, uv.east];
          for (const face of Object.values(uv)) {
            face.uv[0] += face.uv_size[0];
            face.uv_size[0] *= -1;
          }
        }
        (outer ? layers : cubes).push({ origin, size, uv, inflate: outer ? (index === 0 ? .5 : .25) : 0 });
      }
    }
    const description = { texture_height: legacy ? 32 : 64 };
    triangles({ description, bones: [{ name: 'player', cubes }] }, [0, 0, 0], data);
    const overlayStart = data.length / 6;
    triangles({ description, bones: [{ name: 'overlay', cubes: layers }] }, [0, 0, 0], data);
    return { data, overlayStart };
  }

  /** Only the API's owner route may receive the session cookie. */
  function skinUrl(path, base) {
    if (typeof path === 'string') {
      if (/^\/v1\/(?:profiles\/skins|me\/profile\/skin)\/[a-f0-9]{64}$/.test(path)) {
        return { url: new URL(path, base).href, credentials: path.startsWith('/v1/me/') ? 'include' : 'omit' };
      }
      const url = window.CinnabarContent.externalUrl(path);
      if (url) return { url, credentials: 'omit' };
    }
    throw new Error('Invalid skin URL.');
  }

  /** Reject oversized files before allocating their byte buffer. */
  function checkLength(length) {
    if (length > 64 * 1024) throw new Error('Choose a skin up to 64 KiB.');
  }

  /** Check the PNG header before decoding uploads, including files with a misleading MIME type. */
  function validateSkin(bytes) {
    checkLength(bytes.byteLength);
    if (bytes.length < 33 || ![137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82].every((b, i) => bytes[i] === b)) {
      throw new Error('Choose a valid PNG skin.');
    }
    const header = new DataView(bytes.buffer, bytes.byteOffset);
    checkSize(header.getUint32(16), header.getUint32(20));
  }

  /** Decode the selected PNG once to catch corrupt data before an upload. */
  async function readSkin(file) {
    checkLength(file.size);
    if (file.type && file.type !== 'image/png') throw new Error('Choose a PNG skin.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    validateSkin(bytes);
    try { (await createImageBitmap(file)).close(); }
    catch (_) { throw new Error('Choose a valid PNG skin.'); }
    return bytes;
  }

  /** Restrict the two atlas layouts to supported resolutions. */
  function checkSize(width, height) {
    if (!(width === 64 && (height === 32 || height === 64) || width === 128 && height === 128)) {
      throw new Error('Choose a 64×64, 64×32 or 128×128 PNG.');
    }
  }

  /** Share a profile's download between portrait and stage. Each caller owns its bitmap. */
  function createSkinLoader(base) {
    const downloads = new WeakMap();
    /** Preview bytes are local typed arrays, which a JSON response cannot supply. */
    async function download(skin, signal) {
      if (skin.bytes instanceof Uint8Array) {
        validateSkin(skin.bytes);
        return new Blob([skin.bytes], { type: 'image/png' });
      }
      const { url, credentials } = skinUrl(skin.url, base);
      const timeout = AbortSignal.timeout(10000);
      const response = await fetch(url, { credentials, redirect: 'error', referrerPolicy: 'no-referrer',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (!response.ok) throw new Error('Missing skin.');
      return response.blob();
    }
    return async (skin, signal) => {
      if (!downloads.has(skin)) downloads.set(skin, download(skin, signal));
      const bitmap = await createImageBitmap(await downloads.get(skin), { premultiplyAlpha: 'none' });
      try { checkSize(bitmap.width, bitmap.height); return bitmap; }
      catch (error) { bitmap.close(); throw error; }
    };
  }

  const VERTEX = 'attribute vec3 p;attribute vec2 t;attribute float s;uniform mat4 m;varying vec2 vt;varying float vs;void main(){gl_Position=m*vec4(p,1.0);vt=t;vs=s;}';
  const FRAGMENT = `
    precision mediump float;
    uniform sampler2D tex;
    uniform vec4 tint;
    uniform float solid;
    uniform int layer;
    varying vec2 vt;
    varying float vs;
    void main() {
      vec4 c = solid > 0.5 ? tint : texture2D(tex, vt);
      if (layer == 0 && c.a < 0.1) discard;
      if (layer == 1 && c.a < 1.0) discard;
      if (layer == 2 && (c.a <= 0.0 || c.a >= 1.0)) discard;
      gl_FragColor = vec4(c.rgb * vs, layer == 2 ? c.a : 1.0);
    }`;

  /**
   * Draws catalog cosmetics into 2D canvases through one shared WebGL context, so a page of cards stays within the
   * browser's context limit. Each model is posed statically on a dim mannequin and framed on the cosmetics themselves.
   */
  function createViewer(base, sharedSkinLoader) {
    const loadSkin = sharedSkinLoader || createSkinLoader(base);
    const canvas = document.createElement('canvas');
    let gl;
    try { gl = canvas.getContext('webgl', { antialias: true, premultipliedAlpha: true }); }
    catch (_) { return null; }
    if (!gl) return null;
    const controller = new AbortController(), cache = new Map(), textures = new Set();
    const program = gl.createProgram(), buffer = gl.createBuffer();

    /** Cancel downloads and release resources, including partially initialized viewers. */
    function dispose() {
      if (controller.signal.aborted) return;
      controller.abort();
      cache.clear();
      for (const texture of textures) gl.deleteTexture(texture);
      textures.clear();
      gl.deleteBuffer(buffer);
      gl.useProgram(null);
      gl.deleteProgram(program);
    }
    if (!program || !buffer) { dispose(); return null; }
    canvas.addEventListener('webglcontextlost', dispose, { once: true });
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      if (!shader) { dispose(); return null; }
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { dispose(); return null; }
    gl.useProgram(program);
    const loc = { p: gl.getAttribLocation(program, 'p'), t: gl.getAttribLocation(program, 't'), s: gl.getAttribLocation(program, 's'),
      m: gl.getUniformLocation(program, 'm'), tint: gl.getUniformLocation(program, 'tint'), solid: gl.getUniformLocation(program, 'solid'),
      layer: gl.getUniformLocation(program, 'layer') };
    const vertices = [];
    triangles({ bones: [{ name: 'body', pivot: [0, 0, 0], cubes: MANNEQUIN.map(c => ({ origin: [-(c.origin[0] + c.size[0]), c.origin[1], c.origin[2]], size: c.size, uv: [0, 0] })) }] }, [0, 0, 0], vertices);
    const mannequin = new Float32Array(vertices);

    /** Accept catalog paths and credential-free HTTPS assets only. */
    function assetUrl(path) {
      if (typeof path === 'string' && /^\/v1\/cosmetics\/assets\/[a-f0-9]{64}$/.test(path)) return new URL(path, base).href;
      const url = window.CinnabarContent.externalUrl(path);
      if (!url) throw new Error('Invalid cosmetic asset URL.');
      return url;
    }

    /** Share the decoded model across the stage and showcase. */
    async function model(item) {
      const geometryUrl = assetUrl(item.assets.geometry.url), textureUrl = assetUrl(item.assets.texture.url);
      const options = { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) };
      const [geometry, image] = await Promise.all([fetch(geometryUrl, options), fetch(textureUrl, options)]);
      if (!geometry.ok || !image.ok) throw new Error('Missing cosmetic asset.');
      const data = [];
      for (const g of (await geometry.json())['minecraft:geometry'] || []) triangles(g, item.offset || [0, 0, 0], data);
      if (!data.length) throw new Error('Empty cosmetic geometry.');
      const bitmap = await createImageBitmap(await image.blob(), { premultiplyAlpha: 'none' });
      try { return textured(data, bitmap); }
      finally { bitmap.close(); }
    }

    /** Upload a decoded pixel atlas once. */
    function textured(data, bitmap) {
      controller.signal.throwIfAborted();
      const texture = gl.createTexture();
      if (!texture) throw new Error('Texture unavailable.');
      textures.add(texture);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return { data: new Float32Array(data), texture };
    }

    /** Cache in-flight loads so simultaneous cards do not fetch duplicate assets. */
    function load(item) {
      const key = 'item:' + item.id;
      if (!cache.has(key)) cache.set(key, model(item));
      return cache.get(key);
    }

    /** A failed skin leaves the existing mannequin and equipped items usable. */
    function playerModel(skin) {
      const key = skin.bytes instanceof Uint8Array ? skin : 'skin:' + !!skin.slim + ':' + skin.url;
      if (!cache.has(key)) cache.set(key, loadSkin(skin, sharedSkinLoader ? undefined : controller.signal).then(bitmap => {
        try {
          const legacy = bitmap.width !== bitmap.height;
          const { data, overlayStart } = skinVertices(skin.slim && !legacy, legacy, hasSkinHat(bitmap));
          return { ...textured(data, bitmap), overlayStart };
        } finally { bitmap.close(); }
      }).catch(() => { cache.delete(key); return null; }));
      return cache.get(key);
    }

    /** Stream one mesh through the shared vertex buffer. */
    function bindMesh(data, matrix, texture, tint) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
      gl.enableVertexAttribArray(loc.p); gl.vertexAttribPointer(loc.p, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(loc.t); gl.vertexAttribPointer(loc.t, 2, gl.FLOAT, false, 24, 12);
      gl.enableVertexAttribArray(loc.s); gl.vertexAttribPointer(loc.s, 1, gl.FLOAT, false, 24, 20);
      gl.uniformMatrix4fv(loc.m, false, matrix);
      gl.uniform1f(loc.solid, texture ? 0 : 1);
      gl.uniform4f(loc.tint, ...tint, 1);
      if (texture) gl.bindTexture(gl.TEXTURE_2D, texture);
    }

    /** Draw opaque or cutout geometry before blending skin overlays. */
    function draw(data, matrix, texture, tint, end = data.length / 6) {
      bindMesh(data, matrix, texture, tint);
      gl.uniform1i(loc.layer, 0);
      gl.drawArrays(gl.TRIANGLES, 0, end);
    }

    /** Keep opaque overlay pixels in the depth buffer and blend the rest from far to near. */
    function drawOverlays({ data, texture, overlayStart }, matrix) {
      const end = data.length / 6;
      if (overlayStart === end) return;
      bindMesh(data, matrix, texture, [1, 1, 1]);
      gl.uniform1i(loc.layer, 1);
      gl.drawArrays(gl.TRIANGLES, overlayStart, end - overlayStart);
      const faces = [];
      for (let start = overlayStart; start < end; start += 6) {
        const a = start * 6, b = a + 12; // Opposite corners of the quad.
        const depth = matrix[2] * (data[a] + data[b]) + matrix[6] * (data[a + 1] + data[b + 1]) + matrix[10] * (data[a + 2] + data[b + 2]);
        faces.push({ start, depth });
      }
      gl.uniform1i(loc.layer, 2);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      for (const { start } of faces.sort((a, b) => b.depth - a.depth)) gl.drawArrays(gl.TRIANGLES, start, 6);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    /**
     * Renders `items` into `target` from `yaw` degrees, behind the player for back items. With `player` the frame holds
     * the whole mannequin, in a lighter tone, instead of only the items.
     */
    async function render(target, items, yaw, { player = false, skin = null } = {}) {
      controller.signal.throwIfAborted();
      const context = target.getContext('2d');
      if (!context) throw new Error('Canvas unavailable.');
      let body = null, models;
      if (player) {
        const [skinResult, ...itemResults] = await Promise.all([skin ? playerModel(skin) : null, ...items.map(item => load(item).catch(() => null))]);
        body = skinResult;
        models = itemResults.filter(Boolean);
        if (!body && items.length && !models.length) throw new Error('Missing cosmetic asset.');
      } else {
        models = await Promise.all(items.map(load));
      }
      controller.signal.throwIfAborted();
      if (!target.isConnected) return;
      const width = target.width, height = target.height;
      canvas.width = width; canvas.height = height;
      let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const { data } of player ? [...models, body || { data: mannequin }] : models) for (let i = 0; i < data.length; i += 6) for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a], data[i + a]); max[a] = Math.max(max[a], data[i + a]);
      }
      const center = min.map((v, a) => (v + max[a]) / 2);
      const radius = Math.max(4, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2) * 1.08;
      const aspect = width / height;
      const scaleY = 1 / radius, scaleX = scaleY / aspect;
      const view = multiply(rotateAxis(0, 14), multiply(rotateAxis(1, yaw), translate(-center[0], -center[1], -center[2])));
      const projection = [scaleX, 0, 0, 0, 0, scaleY, 0, 0, 0, 0, -0.01, 0, 0, 0, 0, 1];
      const matrix = multiply(projection, view);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
      draw(body?.data || mannequin, matrix, body?.texture, player ? [0.46, 0.4, 0.38] : [0.17, 0.14, 0.14], body?.overlayStart);
      for (const model of models) draw(model.data, matrix, model.texture, [1, 1, 1]);
      if (body) drawOverlays(body, matrix);
      if (gl.isContextLost()) throw new Error('WebGL context lost.');
      context.clearRect(0, 0, width, height);
      context.drawImage(canvas, 0, 0);
    }

    return { render, dispose };
  }

  /** The yaw items are best seen from: back items from behind, mixed sets from the side, the rest from the front. */
  function yawFor(items) {
    return items.every(item => item.slot === 'back') ? 25 : items.some(item => item.slot === 'back') ? 125 : items.every(item => item.slot === 'pet') ? 155 : 205;
  }

  window.CinnabarCosmeticViewer = { createViewer, createSkinLoader, hasSkinHat, readSkin, validateSkin, yawFor };
})();
