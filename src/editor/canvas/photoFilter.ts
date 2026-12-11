import type { ImageFilters } from '@/lib/schema';
import { compileColor, decodeCube, sample, type Cube } from './colorCube';

const fragment = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D photo;
uniform highp sampler3D colors;
uniform vec4 amount;
out vec4 result;
vec3 detail(ivec2 p,vec3 c,int radius){
  ivec2 hi=textureSize(photo,0)-1;
  ivec2 x=ivec2(radius,0),y=x.yx;
  return c-.25*(texelFetch(photo,min(hi,p+x),0).rgb+texelFetch(photo,max(ivec2(0),p-x),0).rgb+
    texelFetch(photo,min(hi,p+y),0).rgb+texelFetch(photo,max(ivec2(0),p-y),0).rgb);
}
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  vec4 src=texelFetch(photo,p,0);
  vec3 c=src.rgb;
  if(amount.x!=0.) c+=detail(p,src.rgb,1)*amount.x;
  if(amount.y!=0.) c+=detail(p,src.rgb,6)*amount.y;
  c=texture(colors,(clamp(c,0.,1.)*32.+.5)/33.).rgb;
  vec2 uv=gl_FragCoord.xy/vec2(textureSize(photo,0))*2.-1.;
  uint hash=uint(p.x)*1597334677u+uint(p.y)*3812015801u;
  hash=(hash^(hash>>16u))*2246822519u;
  float noise=float(hash>>24u)/255.-.5;
  result=vec4(c*(1.-amount.z*dot(uv,uv)*.5)+noise*amount.w,src.a);
}`;

// A single context for all Konva caches. Upload bytes in row order and read
// back in that same order, without alpha premultiplication or a vertical flip.
function createRenderer() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    premultipliedAlpha: false,
  });
  if (!gl) return null;
  const program = gl.createProgram()!;
  function attach(type: number, source: string) {
    const shader = gl!.createShader(type)!;
    gl!.shaderSource(shader, source);
    gl!.compileShader(shader);
    gl!.attachShader(program, shader);
    gl!.deleteShader(shader);
  }
  attach(
    gl.VERTEX_SHADER,
    `#version 300 es
  void main(){ gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.); }`,
  );
  attach(gl.FRAGMENT_SHADER, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.disable(gl.DITHER);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.uniform1i(gl.getUniformLocation(program, 'colors'), 1);
  const amount = gl.getUniformLocation(program, 'amount');
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  for (const [unit, target, filter] of [
    [gl.TEXTURE0, gl.TEXTURE_2D, gl.NEAREST],
    [gl.TEXTURE1, gl.TEXTURE_3D, gl.LINEAR],
  ]) {
    gl.activeTexture(unit);
    gl.bindTexture(target, gl.createTexture());
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (target === gl.TEXTURE_3D)
      gl.texParameteri(target, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  }
  return (image: ImageData, cube: Cube, values: number[]) => {
    const { width: w, height: h, data } = image;
    if (gl.isContextLost() || w > limit || h > limit) return false;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h)
      return false;
    gl.viewport(0, 0, w, h);
    gl.uniform4fv(amount, values);
    gl.activeTexture(gl.TEXTURE0);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      w,
      h,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      data,
    );
    gl.activeTexture(gl.TEXTURE1);
    const n = cube.size;
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGB,
      n,
      n,
      n,
      0,
      gl.RGB,
      gl.UNSIGNED_BYTE,
      cube.data,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (gl.getError() !== gl.NO_ERROR) return false;
    gl.readPixels(
      0,
      0,
      w,
      h,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(data.buffer, data.byteOffset, data.length),
    );
    return gl.getError() === gl.NO_ERROR && !gl.isContextLost();
  };
}

let renderer: ReturnType<typeof createRenderer> | undefined;
export function applyPhotoFilter(
  image: ImageData,
  f: ImageFilters,
  atlas?: HTMLImageElement | null,
  software = false,
) {
  const cube = compileColor(f, atlas ? decodeCube(atlas) : undefined);
  const values = [
    (f.sharpen ?? 0) / 50,
    (f.clarity ?? 0) / 125,
    (f.vignette ?? 0) / 100,
    (f.grain ?? 0) / 300,
  ];
  if (!software && typeof WebGL2RenderingContext !== 'undefined') {
    try {
      if (renderer === undefined) renderer = createRenderer();
      if (renderer?.(image, cube, values)) return 'gpu';
    } catch {
      renderer = null;
    }
  }
  const { width: w, height: h, data } = image;
  const [sharp, clarity, vignette, grain] = values;
  const src = sharp || clarity ? data.slice() : data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      const channel = (j: number) => {
        const detail = (radius: number) =>
          src[j] -
          0.25 *
            (src[j - 4 * Math.min(radius, x)] +
              src[j + 4 * Math.min(radius, w - x - 1)] +
              src[j - 4 * w * Math.min(radius, y)] +
              src[j + 4 * w * Math.min(radius, h - y - 1)]);
        return (
          (src[j] +
            (sharp ? sharp * detail(1) : 0) +
            (clarity ? clarity * detail(6) : 0)) /
          255
        );
      };
      sample(cube, channel(i), channel(i + 1), channel(i + 2), data, i);
      if (grain || vignette) {
        const dim =
          1 -
          vignette *
            0.5 *
            (((2 * x + 1) / w - 1) ** 2 + ((2 * y + 1) / h - 1) ** 2);
        const hash = Math.imul(x, 1597334677) + Math.imul(y, 3812015801);
        const noise =
          ((Math.imul(hash ^ (hash >>> 16), 2246822519) >>> 24) - 127.5) *
          grain;
        for (let j = i; j < i + 3; j++) data[j] = data[j] * dim + noise;
      }
    }
  return 'cpu';
}
