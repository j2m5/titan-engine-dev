import { Vector4 } from 'three'
import type { CloudForm, CloudLayerConfig } from '../CloudConfig'

const formId = { cumulus: 1, stratocumulus: 2, cirrus: 3, deck: 4, band: 5 }
export function cloudFormParameters(layer?: CloudLayerConfig): Vector4 {
  if (!layer) return new Vector4(0, 0, 0, 0)
  const { seed, erosionStrength } = layer.detail
  return new Vector4(
    layer.form ? formId[layer.form] : 0,
    (seed & 65535) / 65536,
    (seed >>> 16) / 65536,
    erosionStrength
  )
}

export function cloudDomainParameters(layer?: CloudLayerConfig): Vector4 {
  if (!layer) return new Vector4(1, 1, 1, 0)
  const d = layer.detail
  return new Vector4(1 / d.shapeScaleMeters, 1 / d.erosionScaleMeters, 1 / (d.stretch ?? 1), d.bearingRadians ?? 0)
}

// All distances here are in metres in the body's frame. Projecting the broad
// pattern onto the shell keeps towers rooted while the small noise remains 3D.
export function cloudFormsGLSL(forms: readonly (CloudForm | undefined)[]) {
  // Inline only the active channels. Literal form and channel indices let
  // the driver fold irrelevant branches in every primary and shadow step.
  const channels = Array.from({ length: 4 }, (_, i) =>
    i >= forms.length
      ? '0.0'
      : `sampleCloudLayer(${i}, ${forms[i] ? formId[forms[i]!] : 0}, planetMeters, radial, heights[${i}], coverage[${i}], mipLevel)`
  )
  return `
// cloud forms begin
uniform vec4 cloudThickness;
uniform vec4 cloudForm[4];
uniform vec4 cloudDomain[4];
const vec4 cloudDeckMask = vec4(${channels.map((_, i) => (forms[i] === 'deck' ? '1.' : '0.')).join(', ')});
// CloudShape's red channel has mean .79 and deviation .07. Centre it
// before thresholding, or even valleys become a continuous opaque bank.
float cloudMass(vec3 p) {
  return clamp((textureLod(shapeTexture,p,0.).r-.79)*3.45+.48,0.,1.);
}
// At distance a pixel sees many cells. Keep their typical occupied
// fraction and vertical distribution instead of filling the entire shell.
// Coverage already includes the map and its vertical taper.
float cloudProjectedMass(int form, float h, float c) {
  if (form == 1) return smoothstep(.035,.22,c) * (.17+.31*c)
    * smoothstep(0.,.11,h) * (1.-smoothstep(.38,1.,h));
  if (form == 2) return (.24+.36*c) * (1.004-smoothstep(.04,.40,abs(h-.47)));
  if (form == 3) return .001+.20*(1.-smoothstep(.02,.21,abs(h-.49)));
  if (form == 4) return .81*(1.-smoothstep(.59,1.,h));
  if (form == 5) return (.30+.50*c)*(1.-smoothstep(.42,.99,h));
  return 1.;
}
float sampleCloudLayer(int i, int form, vec3 planetMeters, vec3 radial, float h, float c, float mipLevel){
    if(c<=0.0 || h<=0.0 || h>=1.0) return 0.;
    // Deep convection concentrates water in smaller rising cores with
    // broader gaps. Use the layer's aspect ratio, in the same units on
    // every world, for both the resolved cells and their distant mean.
    vec4 d=cloudDomain[i];
    float tower = form==1 ? smoothstep(.39,.52,cloudThickness[i]*d.x) : 0.;
    // Eroded jets lose chunks along their edges even when detail noise
    // has faded out. The same parameter narrows the distant belt.
    float breakup = form==5 ? smoothstep(.5,.8,cloudForm[i].w) : 0.;
    float bankStart = .491 + .15*breakup;
    float meanMass = mipLevel > 1. ? cloudProjectedMass(form, h, c)*(1.-.52*tower-.46*breakup) : 0.;
    if(mipLevel>=4.) return c*meanMass;
    // Outside the envelope only the far mask can contribute. A bank's
    // centre is .31..63 with half-width .27, a cirrus spine .49±.0525
    // with half-width .175. Round the bounds outwards.
    float projected=smoothstep(1.,4.,mipLevel);
    float background=c*projected*meanMass;
    if((form==1 && c<=.035) || (form==2 && (c<=.025 || h<.039 || h>.901)) ||
       (form==3 && (h<.262 || h>.718))) return background;
    float fine = 1.0 - smoothstep(0.25, 2.0, mipLevel);
    vec4 f=cloudForm[i];
    vec3 offset=vec3(f.y,f.z,fract(f.y*17.0+f.z*37.0));
    vec3 rise=radial*((h-.36)*cloudThickness[i]*d.x);
    vec3 p=planetMeters*d.x-rise;
    vec3 local=p;
    if (form==5) {
      // Continuous zonal bands, including the two ends of the longitude map.
      p.xz*=d.z;
      // Displace the latitude along contours of the local map. Coverage
      // already includes the vertical taper; use the same bend for shadows.
      p.y+=0.12*c+0.36*sin(p.z*0.71+sin(p.x*0.63));
    } else {
      // Tilt the circulation axis before compressing the two equatorial
      // coordinates. This works at every longitude and needs no tangent
      // frame, seam or special pole branch.
      float cs=cos(d.w), sn=sin(d.w);
      p.yz=mat2(cs,sn,-sn,cs)*p.yz;
      p.xz*=d.z;
    }
    // The regional footprint stays on the shell. Embedded cells are
    // three-dimensional, with younger lobes rising from a common base.
    vec3 clusters = form==3 ? mix(p,local,.74) : p;
    float group = cloudMass(clusters*(form==1 ? mix(.21,.142,tower) : .31)+offset);
    float crownBase = mix(.24+.70*group,.16+.87*group,tower);
    float crownSpread = mix(.31,.41,tower);
    float warp = group-.5;
    if ((form==3 && (group<=.09 || abs(h-.49-.105*warp)>.1751)) ||
        (form==2 && (h<=.23+.32*warp || h>=.666+.32*warp)) ||
        (form==1 && h>crownBase+.501*crownSpread)) return background;

    // Shear the tips over their roots. This eastward vector is continuous
    // through longitude zero and shrinks to zero at either pole.
    vec3 wind = vec3(-radial.z,0.,radial.x);
    // Wind stretches broad belts more than the smaller cells inside.
    vec3 lobes = mix(local,p,form==3 ? 1. : (form==5 ? .68 : .25));
    lobes += rise*.71 + wind*((h-.36)*(.062+.05*warp));
    vec3 curl = vec3(.061,-.049,.037)*warp;
    float cell = cloudMass(lobes*(form==5 ? 1.52 : .91)+offset.yzx+curl);
    // Smaller billows curl around the shoulders of the parent lobe.
    // Keep the condensation base flat and fade this octave before its
    // features become subpixel. The same geometry drives solar shadows.
    if (form!=3 && form!=0 && fine>0. && h>.04) {
      // Bound the last octave before touching its texture. A tuft can
      // raise the lobe by at most .30. At a cumulus crown the extra
      // interpolation minus the falloff adds at most .19 - .14.
      float upper = min(1.,cell+.3001);
      float maxMass = mix(group,upper,.54);
      if (form==1 && (mix(group,upper,.47)+.107*c+.05 < .526+.117*tower ||
          (h>.18 && h>crownBase+crownSpread*(upper-.5)))) return background;
      if (form==2 && maxMass+.125*c < .424) return background;
      if (form==4 && h>.59 && h>.77+.49*warp+.42*(upper-.5)) return background;
      if (form==5 && (maxMass+.38*c+.29*warp < bankStart ||
          (h>.22 && h>.68+.61*warp+.52*(upper-.5)))) return background;
      vec3 bend = vec3(.07,.061,-.053)*(cell-.5);
      vec3 small = form==5 ? mix(lobes,local,.39) : lobes;
      float tuft = cloudMass(small.zxy*3.23+offset.zxy+bend);
      cell = clamp(cell + .60*fine*smoothstep(.04,.19,h)*(tuft-.5),0.,1.);
    }
    float mass = mix(group,cell,.54);
    float edge = 0.;
    if (form==1) {
      // Broad, shared condensation level. The thickest cores carry
      // smaller billows high above the shoulders of the cell.
      float top = clamp(crownBase+crownSpread*(cell-.5),.18,1.);
      float crown = smoothstep(.18,1.,h/top);
      float body = mix(group,cell,.47+.19*crown)+.107*c-.14*crown-.117*tower;
      edge = smoothstep(.008,.064,h)*(1.-smoothstep(top-.094,top,h))
           * smoothstep(.526,.646,body)*smoothstep(.035,.18,c);
    } else if (form==2) {
      float ridge = .47+warp*.32;
      float roof = ridge+.12+.15*(cell-.5);
      edge = smoothstep(ridge-.24,ridge-.13,h)*(1.-smoothstep(roof-.10,roof,h))
           * smoothstep(.424,.596,mass+.125*c)*smoothstep(.025,.16,c);
    } else if (form==3) {
      // Finer trails fan out and curve inside separate patches of ice.
      float spine = h-.49-.105*warp;
      p.y += .091*warp+.027*(cell-.5)+.086*spine;
      float fiber = cloudMass(p*vec3(1.75,2.9,1.75)+offset);
      edge = (1.-smoothstep(.0,.175,abs(spine)))*smoothstep(.39,.73,mix(mass,fiber,.62)+.06*c)
           * smoothstep(.09,.59,group);
    } else if (form==4) {
      // Rolled, broken tops, continuous opaque cover beneath them.
      float roof = clamp(.77+.49*warp+.42*(cell-.5),.59,.995);
      edge = smoothstep(.009,.058+.054*group,h)*mix(.63,1.,mass)
           * (1.-smoothstep(roof-.079,roof,h));
    } else if (form==5) {
      float roof = clamp(.68+.61*warp+.52*(cell-.5),.22,.995);
      edge = smoothstep(bankStart,.66+.143*breakup,mass+c*.38+.29*warp)*(1.-smoothstep(roof-.092,roof,h));
    } else {
      edge = smoothstep(1.-c,1.001,cell);
    }
    #ifdef SHAPE_DETAIL
    if(edge>0. && fine>0.) {
      float erosion=textureLod(shapeDetailTexture,planetMeters*d.y+offset,0.).r;
      // Move the boundary of the cell while preserving its full core.
      // The filtered detail field is concentrated near .71. Expand
      // its middle range so the small Worley cells cut distinct notches.
      float cut=(1.-smoothstep(.53,.82,erosion))*f.w*fine*.82;
      edge=max(0.,(edge-cut)/(1.-cut));
    }
    #endif
    // Blend toward unresolved cloud mass as the cells become subpixel.
    return background+c*edge*(1.-projected);
}
vec4 cloudFormDensity(vec3 planetMeters, vec4 heights, vec4 coverage, float mipLevel) {
  if (!any(greaterThan(coverage,vec4(0.)))) return vec4(0.);
  vec3 radial=normalize(planetMeters);
  return vec4(${channels.join(',\n    ')});
}
// cloud forms end
`
}
