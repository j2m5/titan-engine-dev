# Thin atmospheres in the Solar System

Start `npm run dev` with the planetary assets available. Open a view below and adjust the Vite port if needed. The flight page pauses the simulation at the listed Julian date. Press **H** for an unobstructed view. The eclipse dates come from the engine’s Keplerian orbits and are specific to this simulation.

| View | Julian date | Phase angle | What to look for |
| --- | ---: | ---: | --- |
| [Pluto](http://127.0.0.1:8085/tests/terrain/flight.html#pluto/haze) | 2451545 | 160° | Smooth blue haze above the backlit limb, with subtle layers up close |
| [Triton](http://127.0.0.1:8085/tests/terrain/flight.html#triton/haze) | 2451545 | 154° | A thin blue-white arc above the surface lit by Neptune |
| [Io](http://127.0.0.1:8085/tests/terrain/flight.html#io/aurora) | 2451546.70213 | 12° | Blue equatorial patches against the warmer limb |
| [Europa](http://127.0.0.1:8085/tests/terrain/flight.html#europa/aurora) | 2451546.8852 | 20° | Diffuse red light strongest at high latitudes |
| [Ganymede](http://127.0.0.1:8085/tests/terrain/flight.html#ganymede/aurora) | 2452139.39648 | 34° | Two auroral ovals seen from above the equator |
| [Callisto](http://127.0.0.1:8085/tests/terrain/flight.html#callisto/aurora) | 2452356.91714 | 24° | The faintest red rim of the four |

## Scattering above the ice

[New Horizons](https://science.nasa.gov/resource/blue-rays-new-horizons-high-res-farewell-to-pluto/) imaged [multiple layers of forward-scattering haze](https://arxiv.org/abs/1702.07771) on Pluto. The engine uses a 45 km aerosol scale height. The optional `hazeLayerSpacingKm` field sets the base spacing between layers, 12 km on Pluto. As the projected spacing grows from 5 to 12 pixels, the shader gradually introduces up to 3% variation in scattered light near the tangent point.

[Triton’s haze](https://www.aanda.org/articles/aa/pdf/2022/03/aa41443-21.pdf#page=26) has a much smaller scale height. Its 12 km profile gives a blue vertical aerosol optical depth of about 0.005. Both bodies keep the engine’s common solar exposure and use the minimum terrain height for the lower boundary of the scattering tables. The upper boundary includes room for the exponential tail.

For these thin layers the aerosol contribution dominates the gas scattering. The combined lookup table stores the red channel of single aerosol scattering directly. The shader estimates its other channels from the incident solar spectrum and aerosol coefficients. This first-order approximation avoids color fringes from subtracting nearly equal lookup samples. It neglects the wavelength dependence of attenuation in that color estimate.

## Emission in Jupiter’s shadow

[Galileo’s eclipse images of Io](https://science.nasa.gov/photojournal/io-color-eclipse-movie/) and [optical observations of the icy moons](https://arxiv.org/abs/2302.08487) guide the palette. The oval pattern on Ganymede draws on [Hubble observations](https://agupubs.onlinelibrary.wiley.com/doi/10.1002/2016JA023220). The renderer exaggerates brightness for visibility. Heights, colors and spatial patterns are artistic approximations. The engine does not simulate plasma transport or predict absolute radiance.

The planet’s `data.exosphere` selects [a profile](../src/core/renderables/Atmosphere/exosphereProfiles.ts). The shader integrates emission along the line of sight up to the nearest opaque surface, using the moon’s rotation and direction to Jupiter. Direct sunlight reduces the visible contrast. The eclipse system restores it where Jupiter hides the Sun. These four volumes share the depth pass with comet gas and leave the three scattering slots free.

The [flight presets](../tests/terrain/flightCourse.ts) set the camera and date. Run `npm run test:browser -- --grep "terminator .*icy|Galilean exospheres"` with `TITAN_BROWSER_SUITE=development` to check the scattering and emission paths in WebGL.
