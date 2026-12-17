export const giantExtinctionPerKm = 0.045

/** Normalised direction, distances in kilometres. Clip the chord to the
 * visible segment, then integrate a cubic density ramp with Simpson's rule.
 * Background and cloud fronts must agree on which gas the ray crosses. */
export const giantOpticsGLSL = `
float giantOpticalDepth(vec3 center, vec3 dir, float distanceKm, float datum, float deck,
                        out float front, out float end) {
  front=0.;
  end=0.;
  float radius=datum-deck;
  float outerRadius=datum-.1*deck;
  float b=dot(dir,center);
  float q=length(center);
  float disc=b*b-(q-outerRadius)*(q+outerRadius);
  if(disc<=0.0) return 0.;
  float root=sqrt(disc);
  float start=max(0.0,b-root);
  end=min(distanceKm,b+root);
  if(end<=start) return 0.;
  float span=(outerRadius-radius)*(outerRadius+radius);
  front=clamp(b-sqrt(max(0.,disc-span)),start,end);
  vec3 offset=vec3(start,(start+end)*.5,end)-b;
  vec3 mass=clamp((disc-offset*offset)/span,0.,1.);
  return (end-start)*${giantExtinctionPerKm}*dot(mass*mass*mass,vec3(1.,4.,1.)/6.);
}
`
