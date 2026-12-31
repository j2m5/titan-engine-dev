import type { Site } from './iceSites'

// Fixed sites at J2000, in body coordinates. The existing ice routes
// already cover the last kilometres. Basin radii are in metres.
export const proceduralSites = {
  Ghomrassen: {
    rootId: 59, radiusKm: 520.79, orbit: [-0.016648, -101.501318, -0.043],
    basin: [-41.304009, -150.6018, 61.235], basinRadius: 29404,
    low: [59.6, -116.07, 129.815], ground: [8.25, -94.06, 159.169], cliff: [-28.3361, 168.82973, -174.31592]
  },
  Guermessa: {
    rootId: 59, radiusKm: 468.7119, orbit: [-0.22581, -101.518412, -0.588],
    basin: [-12.760099, -132.506026, 14.85], basinRadius: 29688,
    low: [16.7, -104.71, 154.126], ground: [58.3, 126.04, 4.525], cliff: [19.75682, -98.72972, -13.65393]
  },
  Chenini: {
    rootId: 59, radiusKm: 364.5537, orbit: [-0.719438, -101.539402, -1.875],
    basin: [18.476187, -102.945323, -9.456], basinRadius: 19509,
    low: [48.55, -113.23, 134.775], ground: [25.8, -96.9, 152.103], cliff: [-0.95951, 149.32358, -130.54837]
  },
  'Ohann I': {
    rootId: 59, radiusKm: 1215.1789, orbit: [-0.465999, -115.365589, -1.214],
    basin: [-4.661479, 105.428854, 179.701], basinRadius: 61628,
    low: [8.25, -115.36, 157.332], ground: [40.75, 104.03, -5.594], cliff: [54.96827, -128.54442, 87.97351]
  },
  'Ohann II': {
    rootId: 59, radiusKm: 867.985, orbit: [-0.082268, -115.450869, -0.214],
    rift: [13.21829, -123.470784, -64.614]
  },
  'Ohann III': {
    rootId: 59, radiusKm: 347.194, orbit: [-0.278163, -115.604652, -0.725],
    basin: [1.456029, 140.851578, -176.521], basinRadius: 18944,
    low: [27.75, 109.71, -5.496], ground: [7.6, -108.26, 158.569], cliff: [-14.02545, -151.04461, -105.92569]
  },
  'Adriana I': {
    rootId: 59, radiusKm: 1388.776, orbit: [-2.505404, -46.435893, -6.545],
    basin: [35.688289, -113.138583, -86.431], basinRadius: 61532,
    low: [-50.9, -55.01, -178.537], ground: [8.9, -39.39, 151.868], cliff: [-18.59088, -44.87604, 5.91158]
  },
  'Adriana II': {
    rootId: 59, radiusKm: 1041.5819999999999, orbit: [-5.171724, -46.657329, -13.638],
    basin: [-5.626391, -68.549571, -14.596], basinRadius: 65850,
    low: [-6.7, 178.58, -4.531], ground: [33.6, -53.59, 133.295], cliff: [42.92894, -100.33439, 112.26691]
  },
  'Adriana IV': {
    rootId: 59, radiusKm: 1701.2506, orbit: [-2.053815, -46.392404, -5.36],
    basin: [-53.539756, -61.850198, 27.382], basinRadius: 107232,
    low: [-3.45, -44.36, 156.815], ground: [23.2, 172.19, -6.229], cliff: [-2.87736, -170.31773, 28.86533]
  },
  'Korriban I': {
    rootId: 86, radiusKm: 1740, orbit: [3.743431, 121.789123, 9.814],
    basin: [27.803488, 118.597473, -1.557], basinRadius: 117866,
    low: [-21, 114.68, -177.04], ground: [48.55, 132.43, 160.814], cliff: [28.68546, 90.14607, 140.98278]
  },
  'Korriban II': {
    rootId: 86, radiusKm: 980, orbit: [4.07845, 121.704799, 10.705],
    basin: [-13.125849, -10.135261, 161.179], basinRadius: 53243,
    low: [2.4, -17.38, -29.488], ground: [-41.15, 111.84, -169.315], cliff: [-4.50099, -23.92958, 150.00684]
  },
  'Korriban III': {
    rootId: 86, radiusKm: 1290, orbit: [1.818918, 122.112263, 4.745],
    basin: [-72.903069, 53.709228, 89.315], basinRadius: 51095,
    low: [42.7, -11.7, -4.079], ground: [21.9, 130.3, 161.235], cliff: [38.54141, 105.41507, 31.17162]
  },
  'Korriban IV': {
    rootId: 86, radiusKm: 640, orbit: [7.575178, 120.23435, 20.27],
    basin: [46.815505, 138.2835, 14.065], basinRadius: 41517,
    low: [-29.21853, 6.14625, -58.39], ground: [-41.15, 96.22, -152.647], cliff: [-32.3804, 67.54699, 130.39944]
  },
  'Korriban V': {
    rootId: 86, radiusKm: 410, orbit: [4.358777, 121.599211, 11.453],
    basin: [33.781249, 94.803831, -18.65], basinRadius: 15950,
    low: [36.85, -18.09, -16.089], ground: [-7.12436, -13.97875, -32.274], cliff: [-44.92289, 96.89983, 1.73728]
  },
  'Korriban VI': {
    rootId: 86, radiusKm: 240, orbit: [5.469642, 121.258316, 14.445],
    basin: [-23.135097, 31.011314, 119.457], basinRadius: 13926,
    low: [-26.85, 106.16, -166.028], ground: [-57.4, 20.96, -78.611], cliff: [76.38347, 140.34366, 52.44714]
  },
  'Korriban VII': {
    rootId: 86, radiusKm: 175, orbit: [4.645344, 121.404291, 12.221],
    basin: [-53.380003, 87.331167, 53.816], basinRadius: 8438,
    low: [-56.75, 48.65, -104.812], ground: [-2.8, 126.75, 175.463], cliff: [-11.68635, 126.64316, -177.3239]
  },
  Skell: {
    rootId: 86, radiusKm: 175, orbit: [-20.703788, 102.181176, -79.924],
    basin: [-50.89637, -51.662339, -104.763], basinRadius: 10854,
    low: [-26.2, 132.43, 81.042], ground: [-15.15, 116.1, 80.71], cliff: [-49.99753, 67.68499, -170.12937]
  },
  Vesper: {
    rootId: 86, radiusKm: 240, orbit: [-20.659046, 26.722031, -79.19],
    rift: [-38.514575, 125.133026, 105.615]
  },
  Kharos: {
    rootId: 86, radiusKm: 410, orbit: [-20.656024, -117.347159, -79.142],
    basin: [-44.203164, 164.423398, -87.624], basinRadius: 24306,
    low: [-22.3, 47.23, 61.54], ground: [-3.45, 145.92, 69.289], cliff: [-36.06499, 136.52628, -86.91168]
  },
  Nacre: {
    rootId: 86, radiusKm: 252.3, orbit: [-20.717805, 29.809943, -80.166],
    rift: [-39.046383, 43.10312, 0.138]
  },
  Rime: {
    rootId: 86, radiusKm: 640, orbit: [-20.722217, 61.300571, -80.243],
    rift: [-20.05867, -51.248096, 2.142]
  },
  Orphne: {
    rootId: 86, radiusKm: 980, orbit: [-20.729027, 10.885598, -80.364],
    basin: [-33.686645, -9.717664, -79.696], basinRadius: 64484,
    low: [-28.15, 67.11, 77.704], ground: [-16.45, 31.61, 80.059], cliff: [-47.3409, -152.71428, 148.34263]
  },
  Veyra: {
    rootId: 86, radiusKm: 1290, orbit: [-20.554427, -2.951213, -77.641],
    rift: [-51.536963, 148.621955, 84.902]
  },
  Pallid: {
    rootId: 86, radiusKm: 1740, orbit: [-20.187543, -51.77925, -73.304],
    rift: [-30.912979, -40.674029, 115.038]
  },
  Sable: {
    rootId: 86, radiusKm: 764.5, orbit: [-20.554399, 47.170686, -77.64],
    basin: [-18.252892, -44.539164, -91.408], basinRadius: 50540
  },
  Threnody: {
    rootId: 86, radiusKm: 577.9, orbit: [-11.656407, -168.043846, -32.508],
    rift: [-80.091418, 27.804168, -133.931]
  },
  Morrow: {
    rootId: 86, radiusKm: 240, orbit: [16.685865, -164.87559, 51.34],
    basin: [80.894145, -71.003181, 82.44], basinRadius: 13800,
    low: [-13.85, 96.93, -94.837], ground: [28.4, -134.53, -144.697], cliff: [51.69121, -42.97231, -81.69891]
  },
  Nadir: {
    rootId: 86, radiusKm: 198.8, orbit: [16.662243, -54.601894, 51.233],
    basin: [33.024943, 163.833201, 135.606], basinRadius: 13475,
    low: [1.1, 169.35, -75.39], ground: [-17.1, -95.48, -130.132], cliff: [14.1191, -170.69649, 152.20557]
  },
  Emberon: {
    rootId: 116, radiusKm: 5200, orbit: [2.01369, 175.764075, 5.255],
    basin: [0.975968, 169.076235, 5.838], basinRadius: 324262,
    low: [-11.9, 173.61, 172.825], ground: [-18.4, -179.26, 171.793], cliff: [-44.95968, 89.82806, -122.62572]
  },
  'Halcyra I': {
    rootId: 116, radiusKm: 1400, orbit: [-0.127594, 39.441578, -0.332],
    basin: [11.297123, 50.150921, -2.391], basinRadius: 97296,
    low: [-58.05, 18.83, -161.265], ground: [-1.5, 47.23, 161.171], cliff: [10.99663, -75.92646, 10.94052]
  },
  'Halcyra II': {
    rootId: 116, radiusKm: 2100, orbit: [-0.251067, 39.4452, -0.654],
    basin: [47.425134, 25.947043, -27.298], basinRadius: 55184,
    low: [-24.9, 42.97, 168.309], ground: [-23.6, 46.52, 166.183], cliff: [48.30901, 30.17663, 54.45603]
  },
  Nivalis: {
    rootId: 116, radiusKm: 4100, orbit: [8.484707, 114.004273, 22.869],
    basin: [-6.904793, -2.64396, 143.475], basinRadius: 112591,
    low: [56.35, -40.81, -27.229], ground: [-51.55, 29.48, -95.914], cliff: [65.27573, 125.80511, 58.67054]
  },
  Isvara: {
    rootId: 128, radiusKm: 3800, orbit: [5.67529, 112.161438, 15.004],
    rift: [-40.813993, 66.665953, 88.835]
  }
} as const satisfies Record<string, {
  rootId: number
  radiusKm: number
  orbit: Site
  low?: Site
  ground?: Site
  cliff?: Site
} & ({ basin: Site; basinRadius: number } | { rift: Site })>

export type ProceduralBody = keyof typeof proceduralSites
export const proceduralNames = Object.keys(proceduralSites) as ProceduralBody[]
