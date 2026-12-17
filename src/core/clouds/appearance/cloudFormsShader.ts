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
uniform vec4 cloudForm[4];
uniform vec4 cloudDomain[4];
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
    vec3 p=planetMeters*d.x;
    vec3 direction=vec3(cos(d.w),0.,sin(d.w));
    if (f.x==5.) {
      // Continuous zonal bands, including the two ends of the longitude map.
      p.xz*=d.z;
      p.y+=0.7*sin(p.z*0.71+sin(p.x*0.63));
    } else {
      p+=direction*dot(p,direction)*(d.z-1.);
    }
    float group=textureLod(shapeTexture,p*0.39+offset,0.).r;
    float warp=group-0.5;
    float cell=textureLod(shapeTexture,p+offset.yzx+vec3(warp*.36,warp*.19,warp*.28),0.).r;
    float edge=0.;
    float mass=mix(group,cell,.54);
    if(f.x==1.) {
      float top=clamp(.24+group*.78+.32*(cell-.5),.26,1.);
      float crown=smoothstep(.22,1.,h/top);
      edge=smoothstep(.0,.11,h)* (1.-smoothstep(top-.13,top,h))
          *smoothstep(.46,.69,mass+c*.25-crown*.15);
    } else if(f.x==2.) {
      float roof=.44+group*.32;
      edge=(1.-smoothstep(.08,.27,abs(h-roof+.13)))*smoothstep(.38,.63,mass+.17*c);
    } else if(f.x==3.) {
      float fiber=textureLod(shapeTexture,3.8*p+warp*.74+offset,0.).r;
      float spine=h-.49-.22*warp;
      edge=(1.-smoothstep(.04,.31,abs(spine)))*smoothstep(.38,.76,mix(mass,fiber,.46)+.07*c);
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
