import { test, runProbe } from './probe'
import type { TerminatorGroup } from '../atmosphere/terminator.gpu'

function terminatorProbe(group: TerminatorGroup) {
  return {
    title: `atmosphere terminator (${group})`,
    path: 'atmosphere/terminator',
    name: 'checkAtmosphereTerminator',
    args: [group],
    timeout: 900_000
  }
}

const probes: { title: string; path: string; name: string; args?: unknown[]; timeout?: number }[] = [
  // Playwright splits @slow-gpu in declaration order. Pair the cheaper ice catalog
  // with three LUT bakes and the larger rocky catalog with the remaining two.
  {
    title: 'ice catalog terrain and boulder shaders',
    path: 'terrain/rockyTerrainRollout',
    name: 'checkIceTerrainRollout',
    timeout: 600_000
  },
  terminatorProbe('giants'),
  {
    title: 'rocky catalog terrain and boulder shaders',
    path: 'terrain/rockyTerrainRollout',
    name: 'checkRockyTerrainRollout',
    timeout: 600_000
  },
  terminatorProbe('terrestrial'),
  terminatorProbe('icy'),
  { title: 'boulder shadow filtering', path: 'terrain/boulderShadows', name: 'checkBoulderShadowFiltering' },
  { title: 'boulder linear shadow depth', path: 'terrain/boulderShadows', name: 'checkBoulderShadowDepth' },
  { title: 'atmosphere output', path: 'graphic/atmosphereOutput', name: 'checkAtmosphereOutput' },
  {
    title: 'atmospheric refraction of stars and moons',
    path: 'atmosphere/refraction',
    name: 'checkObserverRefraction'
  },
  // Keep the photometry checks separate from the expensive granulation filtering probe.
  { title: 'star LOD photometry', path: 'star/lodPhotometry', name: 'checkStarLodPhotometry' },
  { title: 'star granulation photometry', path: 'star/granulationPhotometry', name: 'checkStarGranulationPhotometry' },
  { title: 'terminal HDR output', path: 'graphic/terminalEffects', name: 'checkTerminalEffects' },
  { title: 'terrain silhouette antialiasing', path: 'graphic/terrainSilhouette', name: 'checkTerrainSilhouette' },
  { title: 'frame grading', path: 'graphic/grading', name: 'checkGrading' },
  { title: 'volume MSAA batch', path: 'graphic/volumeBatch', name: 'checkVolumeBatch' },
  { title: 'front volume MSAA batch', path: 'graphic/volumeBatch', name: 'checkVolumeBatch', args: [true] },
  { title: 'volume reflection order', path: 'graphic/volumeOrder', name: 'checkVolumeReflectionOrder' },
  { title: 'asteroid surface averages', path: 'asteroidImpostors/surfaceAverages', name: 'checkSurfaceAverages' },
  { title: 'asteroid surface context restoration', path: 'asteroidImpostors/surfaceAverages', name: 'checkSurfaceRecovery' },
  { title: 'asteroid surface warmup cancellation', path: 'asteroidImpostors/surfaceAverages', name: 'checkWarmupCancellation' },
  { title: 'impostor instance visibility', path: 'asteroidImpostors/visibility', name: 'checkImpostorVisibility' },
  { title: 'impostor side culling', path: 'asteroidImpostors/sideCulling', name: 'checkImpostorSideCulling' },
  { title: 'asteroid zero amplitude', path: 'asteroidShape/zeroAmplitude', name: 'checkAsteroidZeroAmplitude' },
  { title: 'asteroid closeup relief', path: 'asteroidShape/closeupRelief', name: 'checkAsteroidCloseupRelief' },
  { title: 'asteroid closeup context restoration', path: 'asteroidShape/closeupRestoration', name: 'checkCloseupRestoration' },
  { title: 'dust clump lookup', path: 'ringDust/clumpLookup', name: 'checkDustClumpLookup' },
  { title: 'dust shadow fast path', path: 'ringDust/shadowFastPath', name: 'checkDustShadowFastPath' },
  { title: 'ring dust analytic program', path: 'ringDust/analyticProgram', name: 'checkRingDustAnalyticProgram' },
  { title: 'backlit ring dust', path: 'ringDust/backlit', name: 'checkRingDustBacklight' },
  { title: 'ring dust billboard depth', path: 'ringDust/billboardDepth', name: 'checkRingDustBillboardDepth' },
  { title: 'system asteroid belt dust', path: 'asteroidBelt/systemBelt', name: 'checkSystemBeltDust' },
  { title: 'system asteroid belt points', path: 'asteroidBelt/systemBelt', name: 'checkSystemBeltPoints' },
  { title: 'asteroid geometry visibility', path: 'asteroidBelt/geometryVisibility', name: 'checkGeometryVisibility' },
  { title: 'asteroid archetype indexing', path: 'asteroidArchetypes/indexing', name: 'checkArchetypeIndexing' },
  { title: 'lens flare filter symmetry', path: 'graphic/downsampleThreshold', name: 'checkDownsampleThreshold' },
  { title: 'local glare', path: 'graphic/localGlare', name: 'checkLocalGlare' },
  { title: 'eclipse distance order', path: 'eclipse/distance', name: 'checkEclipseDistance' },
  { title: 'planetshine across sphere, terrain and water', path: 'eclipse/planetshine', name: 'checkPlanetshine' },
  { title: 'binary sunlight on Tatooine across terrain LOD', path: 'eclipse/binarySun', name: 'checkBinarySun' },
  { title: 'binary sunlight on Tatooine through sky and haze', path: 'eclipse/binarySky', name: 'checkBinarySky' },
  { title: 'ring shadow gradients', path: 'eclipse/ringShadowGradients', name: 'checkRingShadowGradients' },
  { title: 'water near grid and shore precision', path: 'water/waterGrid', name: 'checkWaterGrid' },
  { title: 'water on new worlds across radii and datums', path: 'water/waterWorlds', name: 'checkWaterWorlds' },
  { title: 'water ocean surface', path: 'water/oceanView', name: 'checkOceanView' },
  { title: 'zonal flow on extrasolar giants', path: 'planet/zonalFlow', name: 'checkZonalFlow' },
  { title: 'Yavin IV preview, ocean and far cumulus', path: 'planet/yavinDisc', name: 'checkYavinDisc' },
  { title: 'water tropical coastline', path: 'water/tropicalCoast', name: 'checkTropicalCoast' },
  { title: 'water shoreline bathymetry', path: 'water/bathymetry', name: 'checkWaterBathymetry' },
  {
    title: 'near shadow float filtering',
    path: 'terrain/nearShadowFiltering',
    name: 'checkNearShadowFiltering',
    args: [false]
  },
  {
    title: 'near shadow without float-linear extension',
    path: 'terrain/nearShadowFiltering',
    name: 'checkNearShadowFiltering',
    args: [true]
  },
  { title: 'terrain material normal blending', path: 'terrain/detailMaterialBlend', name: 'checkDetailMaterialBlend' },
  { title: 'terrain landform continuity and tangent slopes', path: 'terrain/landforms', name: 'checkTerrainLandforms' },
  { title: 'terrain volcanic flow and elevation', path: 'terrain/volcanicSurface', name: 'checkVolcanicSurface' },
  { title: 'terrain shading from orbit to the ground', path: 'terrain/descent', name: 'checkDescentShading' },
  { title: 'terrain crater agreement during descent', path: 'terrain/orbitalImpacts', name: 'checkOrbitalImpacts' },
  {
    title: 'procedural planet albedo and basin alignment',
    path: 'terrain/proceduralSurface',
    name: 'checkProceduralSurface',
    args: [process.env.TITAN_BROWSER_GPU === 'native']
  },
  { title: 'terrain ice agreement during descent', path: 'terrain/orbitalIce', name: 'checkOrbitalIce' },
  { title: 'terrain terrace shadow', path: 'terrain/terraceShadow', name: 'checkTerraceShadow' },
  { title: 'terrain bedrock normal', path: 'terrain/bedrockNormal', name: 'checkBedrockNormal' },
  { title: 'terrain bedrock talus', path: 'terrain/bedrockTalus', name: 'checkBedrockTalus' },
  { title: 'terrain detail-only variants', path: 'terrain/terrainDetailVariants', name: 'checkTerrainDetailVariants' },
  { title: 'terrain skirt depth at low altitude', path: 'terrain/skirtDepth', name: 'checkTerrainSkirtDepth' },
  { title: 'terrain boulder variants', path: 'terrain/boulders', name: 'checkBoulders' },
  // Keep the Venus and Titan horizon LUT bakes on different development shards.
  { title: 'terrain horizon transmittance', path: 'atmosphere/terrainHorizon', name: 'checkTerrainHorizon' },
  { title: 'nebula seed', path: 'nebula/rendering', name: 'checkNebulaSeed' },
  { title: 'nebula world precision', path: 'nebula/rendering', name: 'checkNebulaWorldPrecision' },
  { title: 'nebula bake state', path: 'nebula/rendering', name: 'checkNebulaBakeState' },
  { title: 'nebula baked program', path: 'nebula/bakedProgram', name: 'checkNebulaBakedProgram' },
  { title: 'nebula absorption', path: 'nebula/rendering', name: 'checkNebulaAbsorption' },
  { title: 'nebula gas dust optics', path: 'nebula/gasDust', name: 'checkNebulaGasDustOptics' },
  { title: 'nebula gas dust fields', path: 'nebula/gasDust', name: 'checkNebulaGasDustFields' },
  // Run the LOD variants separately from the base composition and Crab far-plane probes.
  {
    title: 'nebula emission LOD',
    path: 'nebula/rendering',
    name: 'checkNebulaLodComposition',
    args: [{ gas: { absorption: 0 }, dust: { strength: 0 } }]
  },
  {
    // At matching perspective, low-frequency dust yields almost identical
    // endpoints. Fine lanes keep a missing or doubled blend detectable.
    title: 'nebula dust LOD', path: 'nebula/rendering', name: 'checkNebulaLodComposition',
    args: [{ density: 0, dust: { strength: 1.75, frequency: 4.5, contrast: 1.5 } }]
  },
  { title: 'nebula lighting LOD', path: 'nebula/lightTransport', name: 'checkNebulaLightingLod' },
  { title: 'nebula morphology', path: 'nebula/morphology', name: 'checkNebulaMorphology' },
  { title: 'nebula directed structure', path: 'nebula/directedStructure', name: 'checkNebulaDirectedStructure' },
  { title: 'nebula light transport', path: 'nebula/lightTransport', name: 'checkNebulaLightTransport' },
  { title: 'nebula bounded light', path: 'nebula/lightBound', name: 'checkNebulaLightBound' },
  { title: 'nebula lighting images', path: 'nebula/lightTransport', name: 'checkNebulaLightingImages' },
  { title: 'nebula resolution', path: 'nebula/resolution', name: 'checkNebulaResolution' },
  {
    title: 'nebula stencil reconstruction',
    path: 'nebula/stencilReconstruction',
    name: 'checkNebulaStencilReconstruction'
  },
  { title: 'nebula pixel footprint', path: 'nebula/pixelFootprint', name: 'checkNebulaPixelFootprint' },
  { title: 'nebula reconstruction', path: 'nebula/reconstruction', name: 'checkNebulaReconstruction' },
  { title: 'nebula resolution fields', path: 'nebula/resolution', name: 'checkNebulaResolutionFields' },
  { title: 'nebula temporal baked', path: 'nebula/temporal', name: 'checkNebulaTemporal', args: [true] },
  { title: 'nebula temporal procedural', path: 'nebula/temporal', name: 'checkNebulaTemporal', args: [false] },
  { title: 'nebula LOD composition', path: 'nebula/rendering', name: 'checkNebulaLodComposition' },
  { title: 'nebula distant sampling', path: 'nebula/rendering', name: 'checkNebulaDistantSampling' },
  { title: 'nebula flight sampling', path: 'nebula/rendering', name: 'checkNebulaFlightSampling' },
  { title: 'nebula shell sampling', path: 'nebula/rendering', name: 'checkNebulaShellSampling' },
  { title: 'nebula deferred light', path: 'nebula/rendering', name: 'checkNebulaDeferredLight' },
  { title: 'nebula camera turn', path: 'nebula/rendering', name: 'checkNebulaCameraTurn' },
  { title: 'nebula distant views', path: 'nebula/rendering', name: 'checkNebulaDistantViews' },
  { title: 'nebula diagonal bake', path: 'nebula/rendering', name: 'checkNebulaDiagonalBake' },
  { title: 'pulsar thermal surface', path: 'pulsar/surface', name: 'checkPulsarSurface' },
  { title: 'pulsar beam integration', path: 'pulsar/beams', name: 'checkPulsarBeams' },
  { title: 'crab far plane', path: 'crab/farPlane', name: 'checkCrabFarPlane' },
  { title: 'nebula incremental baking', path: 'nebula/rendering', name: 'checkNebulaIncrementalBaking' },
  { title: 'Titan haze horizon', path: 'atmosphere/terrainHorizon', name: 'checkTerrainHorizon', args: [true] },
  { title: 'atmosphere sky visibility', path: 'atmosphere/skyVisibility', name: 'checkAtmosphereSkyVisibility' },
  { title: 'Galilean exospheres in eclipse', path: 'atmosphere/exosphere', name: 'checkGalileanExospheres' },
  {
    title: 'black hole depth (0 samples)',
    path: 'blackHole/insideDepth',
    name: 'checkBlackHoleInsideDepth',
    args: [0]
  },
  {
    title: 'black hole background sampling',
    path: 'blackHole/backgroundSampling',
    name: 'checkBlackHoleBackgroundSampling'
  },
  {
    title: 'black hole depth (4 samples)',
    path: 'blackHole/insideDepth',
    name: 'checkBlackHoleInsideDepth',
    args: [4]
  },
  { title: 'star details through the atmosphere', path: 'star/atmosphere', name: 'checkStarAtmosphere' },
  { title: 'giant star convection and LOD', path: 'giantStar/appearance', name: 'checkGiantStar' },
  { title: 'brown dwarf weather', path: 'brownDwarf/weather', name: 'checkBrownDwarfWeather' },
  { title: 'brown dwarf LOD photometry', path: 'brownDwarf/photometry', name: 'checkBrownDwarfPhotometry' },
  { title: 'star granulation filtering', path: 'star/granulationFiltering', name: 'checkStarGranulationFiltering' },
  { title: 'star photosphere and spot anchors', path: 'star/photosphere', name: 'checkPhotosphere' },
  { title: 'star camera finalization', path: 'star/cameraFinalization', name: 'checkStarCameraFinalization' },
  { title: 'star prominences', path: 'star/prominences', name: 'checkStarProminences' },
  { title: 'comet activity, depth and two tails', path: 'comet/appearance', name: 'checkCometAppearance' },
  { title: 'white dwarf surface', path: 'whiteDwarf/surface', name: 'checkWhiteDwarfSurface' },
  { title: 'stellar bloom', path: 'graphic/stellarBloom', name: 'checkStellarBloom' },
  { title: 'gaia context restoration', path: 'sky/contextRecovery', name: 'checkGaiaContextRecovery' },
  { title: 'retained scene geometry context restoration', path: 'graphic/retainedSceneGeometry', name: 'checkRetainedSceneGeometry' },
  { title: 'close distant body orbit alignment', path: 'graphic/orbitLine', name: 'checkOrbitLineAlignment' },
  { title: 'bitmap context restoration', path: 'textures/ImageBitmapLifecycle', name: 'checkImageBitmapLifecycle' }
]

for (const probe of probes) {
  // CI shards probes that need an extended timeout separately from the shorter tests.
  test(probe.title, probe.timeout ? { tag: '@slow-gpu' } : {}, async ({ probePage }, testInfo) => {
    if (probe.timeout) test.setTimeout(probe.timeout)
    await runProbe(probePage, testInfo, `/tests/${probe.path}.gpu.ts`, probe.name, probe.args)
  })
}
