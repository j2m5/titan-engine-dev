import { giantOpticsGLSL } from '@/core/clouds/giantOptics'

// Distances in km from the camera. The uninterrupted interior is clipped
// against the first real object in the depth buffer, including moons.
export const giantMediumGLSL = `
uniform vec3 giantCenter;
uniform vec3 giantSun;
uniform vec3 giantTint;
uniform float giantRadius;
uniform float giantDeck;
uniform float giantDark;
uniform float giantDepth;
uniform float giantDetail;
uniform int giantSlot;

${giantOpticsGLSL}

vec3 giantMedium(vec3 dir,float distanceKm,vec3 background) {
  float radius=giantRadius-giantDeck;
  float front, end;
  float opticalDepth=giantOpticalDepth(giantCenter,dir,distanceKm,giantRadius,giantDeck,front,end);
  float viewFade=1.0-smoothstep(giantDeck,giantDark,giantDepth);
  if(opticalDepth<=0.) return background*viewFade;
  vec3 p=dir*(front+min(12.,(end-front)*.5))-giantCenter;
  float mu=dot(p,giantSun);
  float sunPath=max(0.,sqrt(max(0.,mu*mu+(radius-length(p))*(radius+length(p))))-mu);
  float light=exp(-sunPath*.027);
  float T=exp(-min(80.,opticalDepth));
  vec3 diffuse=giantTint*light*(.32+.35*max(0.,dot(normalize(p),giantSun)));
  return mix(diffuse,background,T)*viewFade;
}
`
