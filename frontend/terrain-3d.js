// Orthographic terrain projection shared by the renderer and map picking.
export function createTerrain3D(canvas, width, height, minHeight, maxHeight, elevationAt) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
  if (!gl) throw new Error('3D requires WebGL');
  const vertexSource = `
    attribute vec3 position;
    uniform vec2 dimensions, center, viewport;
    uniform float scale, rotation, tilt, depthRange;
    varying vec2 uv;
    void main() {
      vec2 xy = position.xy - center;
      float c = cos(rotation), s = sin(rotation);
      float x = c * xy.x + s * xy.y;
      float y = -s * xy.x + c * xy.y;
      float up = position.z;
      float vertical = y * cos(tilt) - up * sin(tilt);
      float depth = y * sin(tilt) + up * cos(tilt);
      gl_Position = vec4(2.0 * scale * x / viewport.x,
                         -2.0 * scale * vertical / viewport.y,
                         -depth / depthRange, 1.0);
      uv = position.xy / dimensions;
    }`;
  const fragmentSource = `
    precision mediump float;
    uniform sampler2D colorMap;
    varying vec2 uv;
    void main() {
      gl_FragColor = texture2D(colorMap, uv);
    }`;
  function shader(type, source) {
    const handle = gl.createShader(type);
    gl.shaderSource(handle, source);
    gl.compileShader(handle);
    if (!gl.getShaderParameter(handle, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(handle));
    return handle;
  }
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, vertexSource));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragmentSource));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);

  const middle = (minHeight + maxHeight) / 2;
  const exaggeration = 1.25;
  const columns = 220;
  const rows = Math.min(220, Math.ceil(220 * height / width));
  const vertices = new Float32Array(columns * rows * 3);
  const indices = new Uint16Array((columns - 1) * (rows - 1) * 6);
  let offset = 0;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const vertex = row * columns + column;
      const x = column / (columns - 1) * width;
      const y = row / (rows - 1) * height;
      vertices.set([x, y, (elevationAt(x, y) - middle) * exaggeration], 3 * vertex);
      if (row < rows - 1 && column < columns - 1) {
        indices.set([vertex, vertex + 1, vertex + columns,
          vertex + 1, vertex + columns + 1, vertex + columns], offset);
        offset += 6;
      }
    }
  }

  const positions = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, positions);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  const positionLocation = gl.getAttribLocation(program, 'position');
  gl.vertexAttribPointer(positionLocation, 3, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(positionLocation);
  const faces = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, faces);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.enable(gl.DEPTH_TEST);

  const uniforms = Object.fromEntries(
    ['dimensions', 'center', 'viewport', 'scale', 'rotation', 'tilt', 'depthRange'].map(
      name => [name, gl.getUniformLocation(program, name)],
    ),
  );
  gl.uniform2f(uniforms.dimensions, width, height);
  gl.uniform1f(uniforms.depthRange, Math.hypot(width, height, (maxHeight - minHeight) * exaggeration));
  return {
    setTexture(source) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.generateMipmap(gl.TEXTURE_2D);
    },
    draw(view) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform2f(uniforms.center, view.cx, view.cy);
      gl.uniform2f(uniforms.viewport, view.width, view.height);
      gl.uniform1f(uniforms.scale, view.scale);
      gl.uniform1f(uniforms.rotation, view.rotation);
      gl.uniform1f(uniforms.tilt, view.tilt);
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
    },
    project(x, y, view) {
      const dx = x - view.cx, dy = y - view.cy;
      const cos = Math.cos(view.rotation), sin = Math.sin(view.rotation);
      const z = (elevationAt(x, y) - middle) * exaggeration;
      return [
        view.width / 2 + view.scale * (cos * dx + sin * dy),
        view.height / 2 + view.scale * ((-sin * dx + cos * dy) * Math.cos(view.tilt) - z * Math.sin(view.tilt)),
      ];
    },
    pick(screenX, screenY, view) {
      const localX = (screenX - view.width / 2) / view.scale;
      const screenYInMeters = (screenY - view.height / 2) / view.scale;
      const cos = Math.cos(view.rotation), sin = Math.sin(view.rotation);
      const pointAt = z => {
        const localY = (screenYInMeters + z * Math.sin(view.tilt)) / Math.cos(view.tilt);
        return [
          view.cx + cos * localX - sin * localY,
          view.cy + sin * localX + cos * localY,
        ];
      };
      const hitsGround = z => {
        const [x, y] = pointAt(z);
        return x >= 0 && x < width && y >= 0 && y < height &&
          z <= (elevationAt(x, y) - middle) * exaggeration;
      };
      for (let z = (maxHeight - middle) * exaggeration + 10;
           z >= (minHeight - middle) * exaggeration - 10; z -= 10) {
        if (!hitsGround(z)) continue;
        let low = z, high = z + 10;
        for (let i = 0; i < 5; i++) {
          const candidate = (low + high) / 2;
          if (hitsGround(candidate)) low = candidate;
          else high = candidate;
        }
        return pointAt(low);
      }
      return null;
    },
  };
}
