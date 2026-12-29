import {
  affine,
  invert,
  multiply,
  project,
  type Homography,
  type LayerPose,
} from '@/editor/animation/space';
import { drawMeshCard } from '@/editor/rendering/meshCard';

/**
 * Draws a flat picture that is turned in space onto an ordinary canvas.
 *
 * A canvas has no perspective, so WebGL draws the picture and the canvas takes
 * the result. Every pixel looks up its own place in the picture, which stays
 * sharp near edge-on. Without WebGL a grid of triangles does it, less exactly.
 */

export interface PlanePicture {
  canvas: HTMLCanvasElement;
  /** Size in pixels of the part to draw, from the top left. */
  width: number;
  height: number;
}

const VERTEX = `#version 300 es
void main(){ gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform mat3 back;
uniform vec3 origin;
uniform vec2 size;
uniform bool exact;
uniform int effect;
uniform float strength;
uniform float phase;
out vec4 result;
void main(){
  vec3 at=back*vec3(origin.x+gl_FragCoord.x,origin.y+origin.z-gl_FragCoord.y,1.);
  vec2 uv=at.xy/at.z/size;
  float time=phase*6.2831853;
  float shade=1.;
  float shine=0.;
  if(effect==1 && strength>0.){
    // Roll the lower right corner back over the front along a diagonal.
    float fold=2.-strength*(.45-.33*cos(time));
    float d=uv.x+uv.y-fold;
    if(d>0.){
      float span=.5*(2.-fold);
      if(d>span) uv=vec2(-1.);
      else {
        uv-=vec2(d*1.5);
        shade=.66+.25*sin(3.14159*d/span);
        shine=.11;
      }
    } else shade-=.35*strength*exp(28.*d);
  } else if(effect==2){
    float angle=uv.x*10.-time;
    uv.y=(uv.y-.5-.055*strength*sin(angle))/(1.-.11*strength)+.5;
    shade-=.18*strength*(1.+cos(angle));
  } else if(effect==3){
    float band=(uv.x+.28*uv.y-(-.5+2.28*phase))/.12;
    shine=.7*strength*exp(-band*band);
  }
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  vec2 edge=min(uv,1.-uv)/max(abs(dx)+abs(dy),vec2(1e-6))+.5;
  float inside=clamp(min(edge.x,edge.y),0.,1.);
  if(at.z<=0.||inside<=0.) result=vec4(0.);
  else if(exact){
    if(uv.x<0.||uv.y<0.||uv.x>=1.||uv.y>=1.) result=vec4(0.);
    else { vec4 c=texelFetch(picture,ivec2(uv*size),0); result=c.a<.5?vec4(0.):vec4(c.rgb/c.a,1.); }
  }
  else {
    vec4 c=textureGrad(picture,uv,dx,dy);
    if(effect==4){
      // The inverse projection's homogeneous weight is reciprocal camera
      // distance, normalized to the resting plane. Sweep focus through it.
      float focalDistance=1.-.22*cos(time);
      float confusion=abs(1.-focalDistance*at.z);
      float radius=min(1.,confusion*2.5)*strength*min(24.,max(size.x,size.y)*.035);
      for(int i=1;i<=16;i++){
        float a=float(i)*2.399963;
        vec2 delta=vec2(cos(a),sin(a))*sqrt(float(i)/16.)*radius/size;
        c+=textureGrad(picture,uv+delta,dx,dy);
      }
      c/=17.;
    }
    result=vec4(mix(c.rgb*shade,vec3(c.a),shine),c.a)*inside;
  }
}`;

interface Painter {
  readonly canvas: HTMLCanvasElement;
  /** Largest side of a picture. */
  readonly limit: number;
  /** Draws one region of the target. False when the GPU gave up. */
  paint(
    picture: PlanePicture,
    back: Homography,
    region: { x: number; y: number; width: number; height: number },
    /** `fine` reads several pixels of the picture for one of the target. */
    quality: 'exact' | 'plain' | 'fine',
    surface?: LayerPose['surface'],
  ): boolean;
}

function createPainter(): Painter | null {
  if (typeof WebGL2RenderingContext === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    depth: false,
    premultipliedAlpha: true,
  });
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.disable(gl.DITHER);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const [back, origin, size, exactly] = ['back', 'origin', 'size', 'exact'].map(
    uniform,
  );
  const effect = uniform('effect');
  const strength = uniform('strength');
  const phase = uniform('phase');
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
  const most: number = sharp
    ? Math.min(16, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT))
    : 1;
  return {
    canvas,
    limit: Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE)),
    paint(picture, m, region, quality, surface) {
      const exact = quality === 'exact';
      if (gl.isContextLost()) return false;
      const { width, height } = region;
      // It only grows: a new size clears and allocates the whole surface.
      if (canvas.width < width) canvas.width = width;
      if (canvas.height < height) canvas.height = height;
      if (gl.drawingBufferWidth < width || gl.drawingBufferHeight < height)
        return false;
      gl.viewport(0, canvas.height - height, width, height);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        picture.canvas,
      );
      if (exact) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      } else {
        const fine = quality === 'fine';
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MIN_FILTER,
          fine ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
        );
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        if (fine) gl.generateMipmap(gl.TEXTURE_2D);
        if (sharp)
          gl.texParameterf(
            gl.TEXTURE_2D,
            sharp.TEXTURE_MAX_ANISOTROPY_EXT,
            fine ? most : 1,
          );
      }
      // GLSL wants columns.
      gl.uniformMatrix3fv(back, true, m);
      gl.uniform3f(
        origin,
        region.x,
        region.y,
        // gl_FragCoord counts from the bottom of the surface.
        canvas.height,
      );
      gl.uniform2f(size, picture.canvas.width, picture.canvas.height);
      gl.uniform1i(exactly, exact ? 1 : 0);
      gl.uniform1i(
        effect,
        surface ? { curl: 1, wave: 2, light: 3, focus: 4 }[surface.kind] : 0,
      );
      gl.uniform1f(strength, surface?.strength ?? 0);
      gl.uniform1f(phase, surface?.phase ?? 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return gl.getError() === gl.NO_ERROR && !gl.isContextLost();
    },
  };
}

let painter: Painter | null | undefined;
function getPainter(): Painter | null {
  if (painter === undefined) {
    try {
      painter = createPainter();
    } catch {
      painter = null;
    }
  }
  return painter;
}

export const supportsSurface = () => !!getPainter();

/** Largest side a picture may have. */
export const planePictureLimit = (): number => getPainter()?.limit ?? 4096;

/** Whole pixels of the target that the picture can touch. */
function regionOf(
  m: Homography,
  { width, height }: PlanePicture,
  target: { width: number; height: number },
) {
  const corners = [
    project(m, 0, 0),
    project(m, width, 0),
    project(m, 0, height),
    project(m, width, height),
  ];
  // With a corner behind the viewer the picture has no limits.
  const known = corners.every((corner) => corner !== null);
  const xs = known ? corners.map((c) => c!.x) : [0, target.width];
  const ys = known ? corners.map((c) => c!.y) : [0, target.height];
  const x = Math.max(0, Math.floor(Math.min(...xs)) - 1);
  const y = Math.max(0, Math.floor(Math.min(...ys)) - 1);
  return {
    x,
    y,
    width: Math.min(target.width, Math.ceil(Math.max(...xs)) + 1) - x,
    height: Math.min(target.height, Math.ceil(Math.max(...ys)) + 1) - y,
  };
}

/** Whether some side of the picture is drawn much smaller than it is. */
function shrinks(m: Homography, { width, height }: PlanePicture): boolean {
  const at = (x: number, y: number) => project(m, x * width, y * height);
  return (
    [
      [0, 0, 1, 0, width],
      [0, 1, 1, 1, width],
      [0, 0, 0, 1, height],
      [1, 0, 1, 1, height],
    ] as const
  ).some(([x1, y1, x2, y2, size]) => {
    const a = at(x1, y1);
    const b = at(x2, y2);
    return !a || !b || Math.hypot(b.x - a.x, b.y - a.y) < size * 0.7;
  });
}

/** Draw a picture at `m`, which goes from its pixels to the pixels of the canvas.
 * The clip, opacity and blend mode of the context count. `exact` keeps every
 * color as it is, for the canvas that finds what was clicked. */
export function paintPlane(
  context: CanvasRenderingContext2D,
  picture: PlanePicture,
  m: Homography,
  exact = false,
  surface?: LayerPose['surface'],
): void {
  const back = invert(m);
  // Edge-on there is nothing to see.
  if (!back) return;
  const region = regionOf(m, picture, context.canvas);
  if (!(region.width > 0) || !(region.height > 0)) return;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  const own = getPainter();
  const quality = exact ? 'exact' : shrinks(m, picture) ? 'fine' : 'plain';
  if (own?.paint(picture, back, region, quality, surface)) {
    context.imageSmoothingEnabled = false;
    context.drawImage(
      own.canvas,
      0, 0, region.width, region.height,
      region.x, region.y, region.width, region.height,
    );
  } else {
    // The next frame gets a new GPU surface if this one is gone.
    if (own) painter = undefined;
    context.imageSmoothingEnabled = !exact;
    drawMeshCard(
      context,
      picture.canvas,
      picture,
      { x: 0, y: 0, width: picture.width, height: picture.height },
      m,
      24,
    );
  }
  context.restore();
}

/** From the pixels of a picture that shows `x`, `y` at its corner with `ratio`
 * pixels to a unit, through a plane, to a canvas. */
export function pictureMatrix(
  { x, y, ratio }: { x: number; y: number; ratio: number },
  plane: Homography,
  target: Homography,
): Homography {
  return multiply(
    target,
    multiply(plane, affine([1 / ratio, 0, 0, 1 / ratio, x, y])),
  );
}
