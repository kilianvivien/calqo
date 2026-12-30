import { BLEND_MODES } from '@/lib/schema';

/** Shared by every full-surface pass: one triangle that covers the target. */
export const FULLSCREEN = /* wgsl */ `
@vertex fn cover(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1., 3., i == 1u), select(-1., 3., i == 2u), 0., 1.);
}`;

/** Position of a blend mode in the shader's switch. */
export const blendIndex = (mode: string): number =>
  Math.max(0, BLEND_MODES.indexOf(mode as (typeof BLEND_MODES)[number]));

/** Layers as textured planes. Colors stay premultiplied and in sRGB, which is
 * how a 2D canvas mixes them. The blend formulas are the W3C ones. */
export const SPRITES = /* wgsl */ `
struct Sprite {
  row0: vec4f, row1: vec4f, row2: vec4f,
  rect: vec4f,        // x, y, width, height on the resting board
  clip: vec4f,        // left, top, right, bottom of a wipe
  info: vec4f,        // opacity, blend mode, clipped?, unused
  board: vec4f,       // output width, height
}
@group(0) @binding(0) var<storage, read> sprites: array<Sprite>;
@group(0) @binding(1) var smooth_: sampler;
@group(1) @binding(0) var picture: texture_2d<f32>;
@group(2) @binding(0) var backdrop: texture_2d<f32>;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) at: vec2f,
  @location(2) @interpolate(flat) id: u32,
}
@vertex fn plane(@builtin(vertex_index) i: u32, @builtin(instance_index) id: u32) -> Out {
  let s = sprites[id];
  let uv = vec2f(f32(i & 1u), f32(i >> 1u));
  let at = s.rect.xy + uv * s.rect.zw;
  let p = vec3f(at, 1.);
  let q = vec3f(dot(s.row0.xyz, p), dot(s.row1.xyz, p), dot(s.row2.xyz, p));
  var out: Out;
  out.position = vec4f(2. * q.x / s.board.x - q.z, q.z - 2. * q.y / s.board.y, 0., q.z);
  out.uv = uv;
  out.at = at;
  out.id = id;
  return out;
}
fn color(v: Out) -> vec4f {
  let s = sprites[v.id];
  let grain = max(fwidth(v.at), vec2f(1e-5));
  var c = textureSample(picture, smooth_, v.uv) * s.info.x;
  if (s.info.z > 0.) {
    let a = clamp((v.at - s.clip.xy) / grain + .5, vec2f(0.), vec2f(1.));
    let b = clamp((s.clip.zw - v.at) / grain + .5, vec2f(0.), vec2f(1.));
    c *= a.x * a.y * b.x * b.y;
  }
  return c;
}
@fragment fn over(v: Out) -> @location(0) vec4f { return color(v); }

fn lum(c: vec3f) -> f32 { return dot(c, vec3f(.3, .59, .11)); }
fn sat(c: vec3f) -> f32 { return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)); }
fn setLum(c0: vec3f, l0: f32) -> vec3f {
  var c = c0 + (l0 - lum(c0));
  let l = lum(c);
  let lo = min(c.r, min(c.g, c.b));
  let hi = max(c.r, max(c.g, c.b));
  if (lo < 0.) { c = l + (c - l) * l / (l - lo); }
  if (hi > 1.) { c = l + (c - l) * (1. - l) / (hi - l); }
  return c;
}
fn setSat(c: vec3f, s: f32) -> vec3f {
  let lo = min(c.r, min(c.g, c.b));
  let d = sat(c);
  if (d <= 0.) { return vec3f(0.); }
  return (c - lo) * s / d;
}
fn hard(b: vec3f, s: vec3f) -> vec3f {
  return select(b + (2. * s - 1.) - b * (2. * s - 1.), 2. * b * s, s <= vec3f(.5));
}
fn mixed(mode: u32, b: vec3f, s: vec3f) -> vec3f {
  switch mode {
    case 1u: { return b * s; }
    case 2u: { return b + s - b * s; }
    case 3u: { return hard(s, b); }
    case 4u: { return min(b, s); }
    case 5u: { return max(b, s); }
    case 6u: {
      let q = min(vec3f(1.), b / max(1. - s, vec3f(1e-6)));
      return select(select(q, vec3f(1.), s >= vec3f(1.)), vec3f(0.), b <= vec3f(0.));
    }
    case 7u: {
      let q = 1. - min(vec3f(1.), (1. - b) / max(s, vec3f(1e-6)));
      return select(select(q, vec3f(0.), s <= vec3f(0.)), vec3f(1.), b >= vec3f(1.));
    }
    case 8u: { return hard(b, s); }
    case 9u: {
      let d = select(sqrt(b), ((16. * b - 12.) * b + 4.) * b, b <= vec3f(.25));
      return select(b + (2. * s - 1.) * (d - b), b - (1. - 2. * s) * b * (1. - b), s <= vec3f(.5));
    }
    case 10u: { return abs(b - s); }
    case 11u: { return b + s - 2. * b * s; }
    case 12u: { return setLum(setSat(s, sat(b)), lum(b)); }
    case 13u: { return setLum(setSat(b, sat(s)), lum(b)); }
    case 14u: { return setLum(s, lum(b)); }
    case 15u: { return setLum(b, lum(s)); }
    default: { return s; }
  }
}
@fragment fn blended(v: Out) -> @location(0) vec4f {
  let s = color(v);
  let b = textureLoad(backdrop, vec2i(v.position.xy), 0);
  let sc = s.rgb / max(s.a, 1e-6);
  let bc = b.rgb / max(b.a, 1e-6);
  let m = mixed(u32(sprites[v.id].info.y), bc, sc);
  return vec4f(s.rgb * (1. - b.a) + b.rgb * (1. - s.a) + s.a * b.a * m, s.a + b.a * (1. - s.a));
}`;

/** One smaller copy of a texture, for layers drawn below their full size. */
export const SHRINK = /* wgsl */ `
${FULLSCREEN}
@group(0) @binding(0) var source: texture_2d<f32>;
@fragment fn shrink(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = vec2i(at.xy) * 2;
  let hi = vec2i(textureDimensions(source)) - 1;
  return .25 * (textureLoad(source, min(p, hi), 0) + textureLoad(source, min(p + vec2i(1, 0), hi), 0)
    + textureLoad(source, min(p + vec2i(0, 1), hi), 0) + textureLoad(source, min(p + 1, hi), 0));
}`;

/** Konva's stack blur weighs pixels by a triangle. This is the same triangle, in
 * two passes, inside the same bounds. */
export const BLUR = /* wgsl */ `
${FULLSCREEN}
struct Blur { bounds: vec4i, step: vec2i, radius: i32, unused: i32 }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var<uniform> blur: Blur;
@fragment fn spread(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = vec2i(at.xy);
  if (any(p < blur.bounds.xy) || any(p >= blur.bounds.zw)) { return vec4f(0.); }
  var sum = vec4f(0.);
  for (var i = -blur.radius; i <= blur.radius; i++) {
    let q = clamp(p + i * blur.step, blur.bounds.xy, blur.bounds.zw - 1);
    sum += textureLoad(source, q, 0) * f32(blur.radius + 1 - abs(i));
  }
  let n = f32(blur.radius + 1);
  return sum / (n * n);
}`;

/** The WebGL shader of photoFilter.ts, without its trip back to the CPU. */
export const PHOTO = /* wgsl */ `
${FULLSCREEN}
@group(0) @binding(0) var photo: texture_2d<f32>;
@group(0) @binding(1) var colors: texture_3d<f32>;
@group(0) @binding(2) var smooth_: sampler;
@group(0) @binding(3) var<uniform> amount: vec4f;
fn detail(p: vec2i, c: vec3f, r: i32) -> vec3f {
  let hi = vec2i(textureDimensions(photo)) - 1;
  let x = vec2i(r, 0);
  let y = vec2i(0, r);
  return c - .25 * (textureLoad(photo, min(hi, p + x), 0).rgb + textureLoad(photo, max(vec2i(0), p - x), 0).rgb
    + textureLoad(photo, min(hi, p + y), 0).rgb + textureLoad(photo, max(vec2i(0), p - y), 0).rgb);
}
@fragment fn adjust(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = vec2i(at.xy);
  let src = textureLoad(photo, p, 0);
  var c = src.rgb;
  if (amount.x != 0.) { c += detail(p, src.rgb, 1) * amount.x; }
  if (amount.y != 0.) { c += detail(p, src.rgb, 6) * amount.y; }
  c = textureSampleLevel(colors, smooth_, (clamp(c, vec3f(0.), vec3f(1.)) * 32. + .5) / 33., 0.).rgb;
  let uv = at.xy / vec2f(textureDimensions(photo)) * 2. - 1.;
  var hash = u32(p.x) * 1597334677u + u32(p.y) * 3812015801u;
  hash = (hash ^ (hash >> 16u)) * 2246822519u;
  let noise = f32(hash >> 24u) / 255. - .5;
  c = clamp(c * (1. - amount.z * dot(uv, uv) * .5) + noise * amount.w, vec3f(0.), vec3f(1.));
  return vec4f(c * src.a, src.a);
}`;
