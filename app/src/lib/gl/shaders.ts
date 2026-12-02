// GLSL ES 3.00. All framebuffers hold premultiplied RGBA. Effect/transition/blend passes use
// full-screen quads with uv = gl_FragCoord / size (v up, the FBO orientation).

export const FULL_VS = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

/** Places a quad of size uSize (canvas px) centred at uCenter, rotated, into an output of uOut px. */
export const LAYER_VS = `#version 300 es
in vec2 aPos; // -0.5..0.5, y down
uniform vec2 uCenter;
uniform vec2 uSize;
uniform float uRot;
uniform vec2 uOut;
uniform float uK; // output px per canvas px
out vec2 vUV;
void main() {
  vUV = aPos + 0.5;
  vec2 p = aPos * uSize;
  float c = cos(uRot), s = sin(uRot);
  p = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
  vec2 px = (uCenter + p) * uK;
  vec2 clip = px / uOut * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0); // canvas y-down -> clip y-up
}
`;

const COLOR_FNS = `
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// a: exposure, contrast, saturation, temperature ; b: tint, highlights, shadows, (unused)
// same maths as inputPixel() in shared/hdr.ts
float toLinear(float x) {
  if (uInput == 1) {
    float p = pow(max(x, 0.0), 1.0 / 78.84375);
    return 10000.0 * pow(max(p - 0.8359375, 0.0) / (18.8515625 - 18.6875 * p), 1.0 / 0.1593017578125) / 203.0;
  }
  if (uInput == 2) {
    float s = x <= 0.5 ? x * x / 3.0 : (exp((x - 0.55991073) / 0.17883277) + 0.28466892) / 12.0;
    return 1000.0 * pow(s, 1.2) / 203.0;
  }
  if (uInput == 3) return x >= 171.2102946929 / 1023.0 ? pow(10.0, (x * 1023.0 - 420.0) / 261.5) * 0.19 - 0.01 : (x * 1023.0 - 95.0) * 0.01125 / (171.2102946929 - 95.0);
  if (uInput == 4) return x < 0.181 ? (x - 0.125) / 5.6 : pow(10.0, (x - 0.598206) / 0.241514) - 0.00873;
  if (uInput == 5) return x > 0.149658 ? (pow(10.0, (x - 0.385537) / 0.24719) - 0.052272) / 5.555556 : (x - 0.092809) / 5.367655;
  if (uInput == 6) {
    float pt = 47.28711236 * (0.01 + 0.05641088) * (0.01 + 0.05641088);
    return x >= pt ? pow(2.0, (x - 0.69336945) / 0.08550479) - 0.00964052 : (x > 0.0 ? sqrt(x / 47.28711236) - 0.05641088 : -0.05641088);
  }
  return x;
}
float rec709(float v) { return v < 0.018 ? 4.5 * v : 1.099 * pow(v, 0.45) - 0.099; }
vec3 inputTransform(vec3 c) {
  vec3 lin = vec3(toLinear(c.r), toLinear(c.g), toLinear(c.b));
  vec3 o = max(uGamut * lin * uInGain, 0.0);
  float m = max(max(o.r, o.g), max(o.b, 1e-6));
  float sh = m <= 0.55 ? m : 0.55 + 0.45 * tanh((m - 0.55) / 0.45);
  o *= sh / m;
  return clamp(vec3(rec709(o.r), rec709(o.g), rec709(o.b)), 0.0, 1.0);
}
vec3 adjust(vec3 c, vec4 a, vec4 b) {
  c *= pow(2.0, a.x * 2.0);
  c = (c - 0.5) * (1.0 + a.y) + 0.5;
  float l = luma(c);
  c = mix(vec3(l), c, 1.0 + a.z);
  c += vec3(a.w, a.w * 0.2, -a.w) * 0.12;
  c += vec3(-b.x * 0.04, b.x * 0.08, -b.x * 0.04);
  l = luma(c);
  c += b.y * 0.25 * smoothstep(0.5, 1.0, l);
  c += b.z * 0.25 * (1.0 - smoothstep(0.0, 0.5, l));
  return clamp(c, 0.0, 1.0);
}
`;

export const LAYER_FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUV;
uniform sampler2D uTex;
uniform vec4 uCrop; // x, y, w, h in source uv (v down)
uniform vec2 uFlip;
uniform float uOpacity;
uniform vec2 uTexel; // 1/source size
uniform vec2 uBox; // box size in canvas px (for masks)
// colour
uniform int uHasAdjust;
uniform vec4 uAdjA, uAdjB; // user adjust
uniform float uVignette, uSharpen;
uniform int uHasWheels;
uniform vec3 uLift, uGamma, uGain; // colour wheels
uniform int uHasCurves;
uniform vec4 uCensor; // tracked blur/pixelate patch: centre and size in source uv (w = 0: none)
uniform vec2 uCensorK; // kind (1 blur, 2 pixelate), amount 0..1
uniform int uInput; // HDR / camera log kind (shared/hdr.ts INPUT_CODE); 0 = normal
uniform mat3 uGamut; // its gamut into Rec.709
uniform float uInGain;
uniform sampler2D uCurves; // 256x1: each channel through master then its own curve
uniform int uHasFilter;
uniform vec4 uFiltA, uFiltB;
uniform vec4 uFiltX; // mono, fade, (unused), intensity
uniform vec3 uFiltTone;
uniform int uHasLut;
uniform sampler3D uLut;
uniform float uLutSize, uLutAmt;
// chroma key
uniform int uHasChroma;
uniform vec3 uKey;
uniform vec3 uChromaP; // similarity, smoothness, spill
// background removal
uniform int uHasMatte;
uniform sampler2D uMatte;
// mask
// face retouch and body shape (shared/retouch.ts computes these; q space = (u * aspect, v))
uniform float uRtAspect;
uniform int uWarpN;
uniform vec4 uWarpA[6]; // centre.xy, radius, strength
uniform vec4 uWarpB[6]; // direction.xy, mode (0 bulge, 1 push), unused
uniform vec2 uLegs; // below y (source v) stretch the picture down by this factor
uniform vec4 uSkinA; uniform vec2 uSkinB; // face ellipse (x, y, rx, ry) ; (angle, smoothing amount)
uniform vec4 uMouthA; uniform vec2 uMouthB; // mouth ellipse ; (angle, whitening amount)
// magic eraser (shared/erase.ts): ovals in source uv, filled from the empty-scene picture or their surroundings
uniform int uEraseN;
uniform vec4 uEraseA[4]; // centre.xy, radius.xy
uniform vec4 uEraseB[4]; // method (0 plate, 1 fill), feather
uniform int uHasPlate;
uniform sampler2D uPlate;
uniform int uMaskShape; // 0 none, 1 linear, 2 mirror, 3 circle, 4 rect
uniform vec4 uMaskA; // x, y, w, h (fractions of box)
uniform vec4 uMaskB; // rotation(rad), feather, roundness, invert
out vec4 outColor;
${COLOR_FNS}
vec2 cbcr(vec3 c) { return vec2(-0.1146 * c.r - 0.3854 * c.g + 0.5 * c.b, 0.5 * c.r - 0.4542 * c.g - 0.0458 * c.b); }
// same maths as warpSample() in shared/retouch.ts
vec2 retouchWarp(vec2 suv) {
  if (uWarpN == 0 && uLegs.y <= 0.0) return suv;
  vec2 q = vec2(suv.x * uRtAspect, suv.y);
  for (int i = 0; i < 6; i++) {
    if (i >= uWarpN) break;
    vec2 d = q - uWarpA[i].xy;
    float r = uWarpA[i].z;
    float l = length(d);
    if (l >= r) continue;
    float t = 1.0 - (l / r) * (l / r);
    float k = t * t;
    if (uWarpB[i].z < 0.5) q = uWarpA[i].xy + d * (1.0 - uWarpA[i].w * k);
    else q -= uWarpB[i].xy * uWarpA[i].w * k;
  }
  if (uLegs.y > 0.0 && q.y > uLegs.x) q.y = uLegs.x + (q.y - uLegs.x) / (1.0 + uLegs.y);
  return vec2(q.x / uRtAspect, q.y);
}
// 1 inside an ellipse (q space), fading to 0 at its edge
float inEllipse(vec2 suv, vec4 e, float angle) {
  vec2 q = vec2(suv.x * uRtAspect, suv.y) - e.xy;
  float c = cos(-angle), s = sin(-angle);
  q = vec2(q.x * c - q.y * s, q.x * s + q.y * c);
  return 1.0 - smoothstep(0.75, 1.0, length(q / max(e.zw, vec2(1e-4))));
}
// same as areaCover() in shared/erase.ts
float eraseCover(vec2 suv, int i) {
  float d = length((suv - uEraseA[i].xy) / max(uEraseA[i].zw, vec2(1e-4)));
  float f = clamp(uEraseB[i].y, 0.001, 1.0);
  return 1.0 - smoothstep(1.0 - f, 1.0, d);
}
// fill from just outside the oval: 24 points around it, the nearest weigh most
vec3 ringFill(vec2 suv, int i) {
  vec3 acc = vec3(0.0); float wsum = 0.0;
  for (int k = 0; k < 24; k++) {
    float a = float(k) * 0.2618;
    vec2 b = clamp(uEraseA[i].xy + vec2(cos(a), sin(a)) * uEraseA[i].zw * 1.12, vec2(0.001), vec2(0.999));
    vec4 t = texture(uTex, b);
    vec2 dd = (b - suv) * vec2(uRtAspect, 1.0);
    float w = 1.0 / (dot(dd, dd) + 1e-5);
    acc += (t.a > 0.0 ? t.rgb / t.a : vec3(0.0)) * w; wsum += w;
  }
  return acc / wsum;
}
float maskAlpha() {
  if (uMaskShape == 0) return 1.0;
  vec2 q = (vUV - 0.5 - uMaskA.xy) * uBox;
  float c = cos(-uMaskB.x), s = sin(-uMaskB.x);
  q = vec2(q.x * c - q.y * s, q.x * s + q.y * c);
  float f = max(1.0, uMaskB.y * 0.5 * max(uBox.x, uBox.y) * 0.5);
  float a = 1.0;
  vec2 half_ = max(vec2(1.0), uMaskA.zw * uBox * 0.5);
  if (uMaskShape == 1) a = 1.0 - smoothstep(-f, f, q.y);
  else if (uMaskShape == 2) a = 1.0 - smoothstep(half_.y - f, half_.y + f, abs(q.y));
  else if (uMaskShape == 3) { float d = length(q / half_); float fn = f / min(half_.x, half_.y); a = 1.0 - smoothstep(1.0 - fn, 1.0 + fn, d); }
  else if (uMaskShape == 4) {
    float r = uMaskB.z * min(half_.x, half_.y);
    vec2 d = abs(q) - half_ + r;
    float sdf = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
    a = 1.0 - smoothstep(-f, f, sdf);
  }
  return uMaskB.w > 0.5 ? 1.0 - a : a;
}
void main() {
  vec2 uv = vUV;
  if (uFlip.x > 0.5) uv.x = 1.0 - uv.x;
  if (uFlip.y > 0.5) uv.y = 1.0 - uv.y;
  vec2 suv = retouchWarp(uCrop.xy + uv * uCrop.zw);
  vec4 tex = texture(uTex, suv);
  vec3 col = tex.a > 0.0 ? tex.rgb / tex.a : vec3(0.0); // work unpremultiplied
  float alpha = tex.a;
  for (int i = 0; i < 4; i++) {
    if (i >= uEraseN) break;
    float cov = eraseCover(suv, i);
    if (cov <= 0.0) continue;
    vec3 fillc = (uEraseB[i].x < 0.5 && uHasPlate == 1) ? texture(uPlate, suv).rgb : ringFill(suv, i);
    col = mix(col, fillc, cov);
  }
  if (uCensor.z > 0.0) {
    // a soft-edged ellipse over the tracked object
    vec2 d = (suv - uCensor.xy) / (uCensor.zw * 0.5);
    float m = 1.0 - smoothstep(0.85, 1.0, length(d));
    if (m > 0.0) {
      vec3 hid;
      if (uCensorK.x > 1.5) {
        // pixelate: blocks a fraction of the patch wide, each the average of its area
        vec2 cell = max(uCensor.zw * mix(0.12, 0.35, uCensorK.y), uTexel);
        vec2 c0 = floor(suv / cell) * cell;
        hid = vec3(0.0);
        for (int i = 0; i < 5; i++) for (int j = 0; j < 5; j++) hid += texture(uTex, c0 + (vec2(float(i), float(j)) + 0.5) / 5.0 * cell).rgb;
        hid /= 25.0;
      } else {
        // blur: a wide disc average
        vec2 r = uCensor.zw * mix(0.1, 0.35, uCensorK.y);
        vec3 acc = vec3(0.0);
        for (int i = 0; i < 24; i++) {
          float a = float(i) * 2.39996;
          float rr = sqrt((float(i) + 0.5) / 24.0);
          acc += texture(uTex, suv + vec2(cos(a), sin(a)) * r * rr).rgb;
        }
        hid = acc / 24.0;
      }
      col = mix(col, hid, m);
    }
  }
  if (uSharpen > 0.0) {
    vec3 n = texture(uTex, suv + vec2(uTexel.x, 0.0)).rgb + texture(uTex, suv - vec2(uTexel.x, 0.0)).rgb
           + texture(uTex, suv + vec2(0.0, uTexel.y)).rgb + texture(uTex, suv - vec2(0.0, uTexel.y)).rgb;
    col = clamp(col + uSharpen * (col * 4.0 - n) * 0.6, 0.0, 1.0);
  }
  if (uSkinB.y > 0.0) {
    // skin smoothing: an edge-preserving blur inside the face, only on skin-coloured pixels
    float m = inEllipse(suv, uSkinA, uSkinB.x);
    if (m > 0.0) {
      vec2 st = vec2(uSkinA.z * 0.045 / uRtAspect, uSkinA.z * 0.045);
      vec3 acc = col; float wsum = 1.0;
      for (int i = 0; i < 12; i++) {
        float a = float(i) * 0.5236;
        vec2 o = vec2(cos(a), sin(a)) * st * (i < 6 ? 0.5 : 1.0);
        vec3 c2 = texture(uTex, suv + o).rgb;
        float w = exp(-dot(c2 - col, c2 - col) * 60.0);
        acc += c2 * w; wsum += w;
      }
      vec2 cc = cbcr(col);
      float skin = smoothstep(0.0, 0.03, cc.y) * (1.0 - smoothstep(0.02, 0.08, abs(cc.x + 0.06)));
      col = mix(col, acc / wsum, clamp(uSkinB.y * m * skin * 1.2, 0.0, 1.0));
    }
  }
  if (uMouthB.y > 0.0) {
    // teeth whitening: bright, low-colour pixels in the mouth lose their yellow and lift a little
    float m = inEllipse(suv, uMouthA, uMouthB.x);
    if (m > 0.0) {
      float l = luma(col);
      vec2 cc = cbcr(col);
      float teeth = smoothstep(0.35, 0.55, l) * (1.0 - smoothstep(0.06, 0.14, length(cc)));
      col = mix(col, min(vec3(1.0), vec3(l * 1.08)), uMouthB.y * m * teeth * 0.85);
    }
  }
  if (uInput > 0) col = inputTransform(col);
  if (uHasChroma == 1) {
    float d = distance(cbcr(col), cbcr(uKey));
    float k = smoothstep(uChromaP.x * 0.4, uChromaP.x * 0.4 + uChromaP.y * 0.3 + 0.001, d);
    float l = luma(col);
    float spill = uChromaP.z * (1.0 - smoothstep(uChromaP.x * 0.4, uChromaP.x * 0.4 + 0.25, d));
    col = mix(col, vec3(l), spill);
    alpha *= k;
  }
  if (uHasFilter == 1) {
    vec3 f = col;
    if (uFiltX.x > 0.5) f = vec3(luma(f));
    f = adjust(f, uFiltA, uFiltB) * uFiltTone;
    f = uFiltX.y * 0.6 + f * (1.0 - uFiltX.y * 0.6); // fade: lift the blacks
    f = clamp(f, 0.0, 1.0);
    col = mix(col, f, uFiltX.w);
  }
  if (uHasLut == 1) {
    vec3 lc = clamp(col, 0.0, 1.0) * ((uLutSize - 1.0) / uLutSize) + 0.5 / uLutSize;
    col = mix(col, texture(uLut, lc).rgb, uLutAmt);
  }
  if (uHasAdjust == 1) col = adjust(col, uAdjA, uAdjB);
  // same maths as gradePixel() in shared/grade.ts
  if (uHasWheels == 1) col = pow(clamp(col * uGain + uLift * (1.0 - col), 0.0, 1.0), 1.0 / uGamma);
  if (uHasCurves == 1) {
    vec3 cc = clamp(col, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0;
    col = vec3(texture(uCurves, vec2(cc.r, 0.5)).r, texture(uCurves, vec2(cc.g, 0.5)).g, texture(uCurves, vec2(cc.b, 0.5)).b);
  }
  if (uVignette > 0.0) col *= 1.0 - uVignette * smoothstep(0.25, 0.75, distance(vUV, vec2(0.5)) * 1.1);
  if (uHasMatte == 1) alpha *= smoothstep(0.1, 0.9, texture(uMatte, suv).r);
  alpha *= maskAlpha() * uOpacity;
  outColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
}
`;

export const BLEND_FS = `#version 300 es
precision highp float;
uniform sampler2D uBase;
uniform sampler2D uLayer;
uniform vec2 uSize;
uniform int uMode;
out vec4 outColor;
vec3 blendOv(vec3 b, vec3 s) { return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b)); }
vec3 blendSoft(vec3 b, vec3 s) { return mix(2.0 * b * s + b * b * (1.0 - 2.0 * s), sqrt(b) * (2.0 * s - 1.0) + 2.0 * b * (1.0 - s), step(0.5, s)); }
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec4 B = texture(uBase, uv);
  vec4 L = texture(uLayer, uv);
  vec3 b = B.a > 0.0 ? B.rgb / B.a : vec3(0.0);
  vec3 s = L.a > 0.0 ? L.rgb / L.a : vec3(0.0);
  vec3 m;
  if (uMode == 1) m = b * s;
  else if (uMode == 2) m = 1.0 - (1.0 - b) * (1.0 - s);
  else if (uMode == 3) m = blendOv(b, s);
  else if (uMode == 4) m = min(b, s);
  else if (uMode == 5) m = max(b, s);
  else if (uMode == 6) m = min(b + s, 1.0);
  else if (uMode == 7) m = abs(b - s);
  else if (uMode == 8) m = blendSoft(b, s);
  else m = s;
  // W3C compositing: blended colour where both exist, source-over alpha
  vec3 mixed = (1.0 - B.a) * s + B.a * m;
  vec3 rgb = L.a * mixed + (1.0 - L.a) * B.rgb;
  outColor = vec4(rgb, L.a + B.a * (1.0 - L.a));
}
`;

export const TRANS_FS = `#version 300 es
precision highp float;
uniform sampler2D uA;
uniform sampler2D uB;
uniform vec2 uSize;
uniform int uType;
uniform float uP;
out vec4 outColor;
vec4 blur9(sampler2D t, vec2 uv, float r) {
  vec4 acc = vec4(0.0);
  float w = 0.0;
  for (int i = -4; i <= 4; i++) for (int j = -4; j <= 4; j++) {
    float k = exp(-float(i * i + j * j) / 18.0);
    acc += texture(t, uv + vec2(float(i), float(j)) * r / uSize) * k;
    w += k;
  }
  return acc / w;
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float p = smoothstep(0.0, 1.0, uP);
  vec4 A = texture(uA, uv), B = texture(uB, uv);
  vec4 c;
  if (uType == 0) c = mix(A, B, p);
  else if (uType == 1 || uType == 2) {
    vec4 mid = uType == 1 ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(1.0);
    c = p < 0.5 ? mix(A, mid, p * 2.0) : mix(mid, B, p * 2.0 - 1.0);
  }
  else if (uType == 3) c = uv.x > 1.0 - p ? B : A; // wipe left
  else if (uType == 4) c = uv.x < p ? B : A; // wipe right
  else if (uType == 5) c = uv.y < p ? B : A; // wipe up
  else if (uType == 6) c = uv.y > 1.0 - p ? B : A; // wipe down
  else if (uType == 7) c = uv.x > 1.0 - p ? texture(uB, vec2(uv.x - (1.0 - p), uv.y)) : A; // slide left
  else if (uType == 8) c = uv.x < p ? texture(uB, vec2(uv.x + 1.0 - p, uv.y)) : A; // slide right
  else if (uType == 9) c = uv.x < 1.0 - p ? texture(uA, vec2(uv.x + p, uv.y)) : texture(uB, vec2(uv.x - (1.0 - p), uv.y)); // push left
  else if (uType == 10) c = uv.x > p ? texture(uA, vec2(uv.x - p, uv.y)) : texture(uB, vec2(uv.x + 1.0 - p, uv.y)); // push right
  else if (uType == 11) { vec2 z = (uv - 0.5) / (1.0 + p) + 0.5; c = mix(texture(uA, z), B, smoothstep(0.3, 1.0, p)); } // zoom
  else if (uType == 12) {
    float asp = uSize.x / uSize.y;
    float d = length((uv - 0.5) * vec2(asp, 1.0));
    float R = p * length(vec2(asp, 1.0)) * 0.5;
    c = mix(B, A, smoothstep(R - 0.01, R + 0.01, d));
  }
  else { float r = sin(p * 3.14159) * 10.0; c = mix(blur9(uA, uv, r), blur9(uB, uv, r), p); }
  outColor = c;
}
`;

export const EFFECT_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform int uType;
uniform float uAmt;
uniform float uTime; // seconds since the effect started
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec4 tex(vec2 uv) { return texture(uSrc, clamp(uv, 0.0, 1.0)); }
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec4 c = tex(uv);
  float a = uAmt;
  if (uType == 0) { // blur
    vec4 acc = vec4(0.0); float w = 0.0; float r = 1.0 + a * 4.0;
    for (int i = -4; i <= 4; i++) for (int j = -4; j <= 4; j++) { float k = exp(-float(i*i + j*j) / 18.0); acc += tex(uv + vec2(float(i), float(j)) * r / uSize) * k; w += k; }
    c = acc / w;
  } else if (uType == 1) { c.rgb *= 1.0 - a * smoothstep(0.3, 0.85, distance(uv, vec2(0.5)) * 1.2); }
  else if (uType == 2) { c.rgb = mix(c.rgb, vec3(luma(c.rgb)), a); }
  else if (uType == 3) { vec3 s = vec3(luma(c.rgb)) * vec3(1.07, 0.74, 0.43); c.rgb = mix(c.rgb, s * c.a, a); }
  else if (uType == 4) { vec2 o = vec2(0.012 * a, 0.0); c = vec4(tex(uv + o).r, c.g, tex(uv - o).b, c.a); }
  else if (uType == 5) { // glitch: blocky row offsets that change ~12 times a second
    float tt = floor(uTime * 12.0);
    float row = floor(uv.y * 24.0);
    float on = step(0.75, hash(vec2(row, tt)));
    float off = (hash(vec2(tt, row)) - 0.5) * 0.12 * a * on;
    c = vec4(tex(uv + vec2(off + 0.01 * a * on, 0.0)).r, tex(uv + vec2(off, 0.0)).g, tex(uv + vec2(off - 0.01 * a * on, 0.0)).b, tex(uv + vec2(off, 0.0)).a);
  } else if (uType == 6) { // shake
    vec2 o = vec2(sin(uTime * 37.0) + sin(uTime * 23.0), cos(uTime * 31.0) + sin(uTime * 17.0)) * 0.008 * a;
    c = tex((uv - 0.5) / 1.03 + 0.5 + o);
  } else if (uType == 7) { // zoom pulse, 2 beats a second
    float z = 1.0 + a * 0.08 * pow(abs(sin(uTime * 3.14159 * 2.0)), 4.0);
    c = tex((uv - 0.5) / z + 0.5);
  } else if (uType == 8) { // flash on the first 0.25s, then every second
    float ph = fract(uTime);
    float f = (1.0 - smoothstep(0.0, 0.25, ph)) * a;
    c.rgb = mix(c.rgb, vec3(c.a), f);
  } else if (uType == 9) { // grain
    float n = hash(uv * uSize + floor(uTime * 24.0)) - 0.5;
    c.rgb = clamp(c.rgb + n * 0.18 * a * c.a, 0.0, 1.0);
  } else if (uType == 10) { // vhs
    float line = 0.9 + 0.1 * sin(uv.y * uSize.y * 1.5);
    vec2 o = vec2(0.004 * a + 0.003 * a * sin(uTime * 2.0 + uv.y * 30.0), 0.0);
    c = vec4(tex(uv + o).r, c.g, tex(uv - o).b, c.a);
    c.rgb *= mix(1.0, line, a);
  } else if (uType == 11) { // mirror the left half
    c = tex(vec2(uv.x < 0.5 ? uv.x : 1.0 - uv.x, uv.y));
  } else if (uType == 12) { float px = max(1.0, a * 40.0); vec2 g = (floor(uv * uSize / px) + 0.5) * px / uSize; c = tex(g); }
  else if (uType == 13) { c.rgb = mix(c.rgb, c.a - c.rgb, a); }
  outColor = c;
}
`;

export const BLIT_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform vec4 uBg; // background under everything (opaque)
out vec4 outColor;
void main() {
  vec4 c = texture(uSrc, gl_FragCoord.xy / uSize);
  outColor = vec4(c.rgb + uBg.rgb * (1.0 - c.a), 1.0);
}
`;

/** Composite a premultiplied texture onto the bound framebuffer (with GL blending). */
export const COPY_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
out vec4 outColor;
void main() { outColor = texture(uSrc, gl_FragCoord.xy / uSize); }
`;
