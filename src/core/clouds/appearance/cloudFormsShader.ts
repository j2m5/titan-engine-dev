import { Vector4 } from 'three'
import type { CloudLayerConfig } from '../CloudConfig'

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
export const cloudFormsGLSL = `
// cloud forms begin
uniform vec4 cloudThickness;
uniform vec4 cloudForm[4];
uniform vec4 cloudDomain[4];
// CloudShape's red channel has mean .79 and deviation .07. Centre it
// before thresholding, or even valleys become a continuous opaque bank.
float cloudMass(vec3 p) {
  return clamp((textureLod(shapeTexture,p,0.).r-.79)*3.45+.48,0.,1.);
}
vec4 cloudFormDensity(vec3 planetMeters, vec4 heights, vec4 coverage, float mipLevel) {
  vec4 result = vec4(0.);
  if (!any(greaterThan(coverage,vec4(0.)))) return result;
  float fine = 1.0 - smoothstep(0.25, 2.0, mipLevel);
  vec3 radial = normalize(planetMeters);
  for (int i=0;i<4;i++) {
    float h = heights[i], c=coverage[i];
    if (c<=0.0 || h<=0.0 || h>=1.0) continue;
    vec4 f=cloudForm[i], d=cloudDomain[i];
    vec3 offset=vec3(f.y,f.z,fract(f.y*17.0+f.z*37.0));
    vec3 rise=radial*((h-.36)*cloudThickness[i]*d.x);
    vec3 p=planetMeters*d.x-rise;
    vec3 direction=vec3(cos(d.w),0.,sin(d.w));
    if (f.x==5.) {
      // Continuous zonal bands, including the two ends of the longitude map.
      p.xz*=d.z;
      // Displace the latitude along contours of the local map. Coverage
      // already includes the vertical taper; use the same bend for shadows.
      p.y+=1.2*c+0.36*sin(p.z*0.71+sin(p.x*0.63));
    } else {
      p+=direction*dot(p,direction)*(d.z-1.);
    }
    float group=cloudMass(p*.31+offset);
    float warp=group-0.5;
    // Retain the shell footprint but let the finer lobes change with height.
    float cell=cloudMass(p*.78+rise*.85+offset.yzx+vec3(warp*.042,warp*.031,warp*.037));
    float edge=0.;
    float mass=mix(group,cell,.54);
    if(f.x==1.) {
      float top=clamp(.19+group*.82+.20*(cell-.5),.21,1.);
      float crown=smoothstep(.22,1.,h/top);
      edge=smoothstep(.0,.11,h)* (1.-smoothstep(top-.13,top,h))
          *smoothstep(.505,.69,mass+c*.105-crown*.16)*smoothstep(.035,.22,c);
    } else if(f.x==2.) {
      float roof=.44+group*.32;
      edge=(1.-smoothstep(.08,.27,abs(h-roof+.13)))*smoothstep(.405,.65,mass+.14*c)*smoothstep(.025,.16,c);
    } else if(f.x==3.) {
      float fiber=cloudMass(2.3*p+warp*.048+offset);
      float spine=h-.49-.105*warp;
      edge=(1.-smoothstep(.0,.175,abs(spine)))*smoothstep(.43,.75,mix(mass,fiber,.57)+.06*c);
    } else if(f.x==4.) {
      edge=mix(.58,1.,mass)*(1.-smoothstep(.69+warp*.22,1.,h));
    } else if(f.x==5.) {
      edge=smoothstep(.26,.64,mass+c*.26+.12*warp)*(1.-smoothstep(.63+.14*warp,1.,h));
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
    result[i]=c*mix(edge,1.,smoothstep(1.0,4.0,mipLevel));
  }
  return result;
}
// cloud forms end
`
