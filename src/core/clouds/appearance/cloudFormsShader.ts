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
// CloudShape's red channel has mean .79 and deviation .07. Centre it
// before thresholding, or even valleys become a continuous opaque bank.
float cloudMass(vec3 p) {
  return clamp((textureLod(shapeTexture,p,0.).r-.79)*3.45+.48,0.,1.);
}
float sampleCloudLayer(int i, int form, vec3 planetMeters, vec3 radial, float h, float c, float mipLevel){
    if(c<=0.0 || h<=0.0 || h>=1.0) return 0.;
    if(mipLevel>=4.) return c;
    // Outside the envelope only the far mask can contribute. A bank's
    // centre is .31..63 with half-width .27, a cirrus spine .49±.0525
    // with half-width .175. Round the bounds outwards.
    float projected=smoothstep(1.,4.,mipLevel);
    if((form==1 && c<=.035) || (form==2 && (c<=.025 || h<.039 || h>.901)) ||
       (form==3 && (h<.262 || h>.718))) return c*projected;
    float fine = 1.0 - smoothstep(0.25, 2.0, mipLevel);
    vec4 f=cloudForm[i], d=cloudDomain[i];
    vec3 offset=vec3(f.y,f.z,fract(f.y*17.0+f.z*37.0));
    vec3 rise=radial*((h-.36)*cloudThickness[i]*d.x);
    vec3 p=planetMeters*d.x-rise;
    vec3 local=p;
    vec3 direction=vec3(cos(d.w),0.,sin(d.w));
    if (form==5) {
      // Continuous zonal bands, including the two ends of the longitude map.
      p.xz*=d.z;
      // Displace the latitude along contours of the local map. Coverage
      // already includes the vertical taper; use the same bend for shadows.
      p.y+=0.12*c+0.36*sin(p.z*0.71+sin(p.x*0.63));
    } else {
      p+=direction*dot(p,direction)*(d.z-1.);
    }
    float group=cloudMass(p*.31+offset);
    float warp=group-0.5;
    // After one lookup the spine and bank heights are known exactly.
    // Even the largest possible cell cannot add mass above the crown.
    if((form==3 && abs(h-.49-.105*warp)>.1751) ||
       (form==2 && abs(h-(.44+group*.32)+.13)>.2701) ||
       (form==1 && h>.291+group*.82)) return c*projected;
    // Retain the shell footprint but let the finer lobes change with height.
    // Only stretch the large circulation. Embedded cells stay round.
    vec3 lobes=form==5?local*1.25:p*.78;
    float cell=cloudMass(lobes+rise*.85+offset.yzx+vec3(warp*.042,warp*.031,warp*.037));
    float edge=0.;
    float mass=mix(group,cell,.54);
    if(form==1) {
      float top=clamp(.19+group*.82+.20*(cell-.5),.21,1.);
      float crown=smoothstep(.22,1.,h/top);
      edge=smoothstep(.0,.11,h)* (1.-smoothstep(top-.13,top,h))
          *smoothstep(.505,.69,mass+c*.105-crown*.16)*smoothstep(.035,.22,c);
    } else if(form==2) {
      float roof=.44+group*.32;
      edge=(1.-smoothstep(.08,.27,abs(h-roof+.13)))*smoothstep(.405,.65,mass+.14*c)*smoothstep(.025,.16,c);
    } else if(form==3) {
      float fiber=cloudMass(2.3*p+warp*.048+offset);
      float spine=h-.49-.105*warp;
      edge=(1.-smoothstep(.0,.175,abs(spine)))*smoothstep(.43,.75,mix(mass,fiber,.57)+.06*c);
    } else if(form==4) {
      // A continuous base below a folded roof. Keep ridges stretched with
      // the deck's bearing while the top varies over a few kilometres.
      float roof=clamp(.83+.65*warp+.46*(cell-.5),.59,1.);
      edge=mix(.62,1.,mass)*(1.-smoothstep(roof-.14,roof,h));
    } else if(form==5) {
      float roof=clamp(.65+.44*warp+.34*(cell-.5),.22,.99);
      edge=smoothstep(.39,.66,mass+c*.28+.095*warp)*(1.-smoothstep(roof-.13,roof,h));
    } else {
      edge=smoothstep(1.-c,1.001,cell);
    }
    #ifdef SHAPE_DETAIL
    if(edge>0. && fine>0.) {
      float erosion=textureLod(shapeDetailTexture,planetMeters*d.y+offset,0.).r;
      edge=max(0.,edge-(1.-erosion)*f.w*fine*.29);
    }
    #endif
    // Restore the projected mask before the groups become subpixel.
    return c*mix(edge,1.,projected);
}
vec4 cloudFormDensity(vec3 planetMeters, vec4 heights, vec4 coverage, float mipLevel) {
  if (!any(greaterThan(coverage,vec4(0.)))) return vec4(0.);
  vec3 radial=normalize(planetMeters);
  return vec4(${channels.join(',\n    ')});
}
// cloud forms end
`
}
