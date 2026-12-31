// Latitude, east longitude and heading in degrees. Distances are in metres.
// The low flights and near-ground views use sunlit sites from the project's
// maps. The same source on two worlds can have different directions of light.
export type Site = readonly [latitude: number, longitude: number, bearing: number]

export const iceGroups = [
  { label: 'Система Юпитера', rootId: 1 },
  { label: 'Система Сатурна', rootId: 1 },
  { label: 'Система Урана', rootId: 1 },
  { label: 'Нептун и дальние миры', rootId: 1 },
  { label: 'Tatoo', rootId: 59 },
  { label: 'Horuset', rootId: 86 },
  { label: 'Alkaid', rootId: 128 }
] as const

export const iceSites = {
  Europa: {
    name: 'Европа', group: 0, height: 420,
    low: [11.00128, 84.95025, 153.17313], ground: [11.00128, 84.95025, 153.17313], cliff: [6.95, 66.4, 95.89124]
  },
  Ganymede: {
    name: 'Ганимед', group: 0, height: 496,
    low: [60.70141, 61.13818, -24.78893], ground: [59.39198, 58.05772, -19.30608], cliff: [-47.65, 54.33, 123.43896]
  },
  Callisto: {
    name: 'Каллисто', group: 0, height: 496,
    low: [-1.6237, 62.71347, -164.02119], ground: [-0.61891, 63.27384, 179.76317], cliff: [35.55, 67.82, -25.23851]
  },
  Mimas: {
    name: 'Мимас', group: 1, height: 63,
    low: [-9.40167, 82.92236, -23.4777], ground: [12.14805, 66.34732, -2.37831], cliff: [-15.15, -62.82, 89.89806]
  },
  Enceladus: {
    name: 'Энцелад', group: 1, height: 68,
    low: [22.92136, -66.23382, -177.02513], ground: [55.54044, 165.22579, -131.29863], cliff: [18.65, 158.7, -78.93985]
  },
  Tethys: {
    name: 'Тефия', group: 1, height: 144,
    low: [-11.78878, -56.03055, 151.69073], ground: [-11.78878, -56.03055, 151.69073], cliff: [-56.1, -97.61, 133.71018]
  },
  Dione: {
    name: 'Диона', group: 1, height: 151,
    low: [5.03801, 150.03156, -0.50779], ground: [5.03801, 150.03156, -0.50779], cliff: [52.45, -172.16, -33.86148]
  },
  Rhea: {
    name: 'Рея', group: 1, height: 206,
    low: [19.25463, 150.96907, -147.63701], ground: [19.25463, 150.96907, -147.63701], cliff: [45.3, -75.6, 50.2893]
  },
  Iapetus: {
    name: 'Япет', group: 1, height: 198,
    low: [-26.24587, 150.67747, -14.65899], ground: [-26.24587, 150.67747, -14.65899], cliff: [54.4, -175, -42.91629]
  },
  Miranda: {
    name: 'Миранда', group: 2, height: 65,
    low: [-33.85268, 160.64637, -99.55016], ground: [-33.85268, 160.64637, -99.55016], cliff: [-19.05, 165.8, 153.01231]
  },
  Ariel: {
    name: 'Ариэль', group: 2, height: 155,
    low: [-31.37802, 150.29004, 84.96552], ground: [-31.37802, 150.29004, 84.96552], cliff: [19.95, -111.81, 130.84548]
  },
  Umbriel: {
    name: 'Умбриэль', group: 2, height: 157,
    low: [8.60879, -92.94579, 66.99774], ground: [8.60879, -92.94579, 66.99774], cliff: [1.11415, -89.41244, -165.21396]
  },
  Titania: {
    name: 'Титания', group: 2, height: 212,
    low: [34.49827, 58.61655, -57.19413], ground: [34.49827, 58.61655, -57.19413], cliff: [-23.6, 155.15, -163.90324]
  },
  Oberon: {
    name: 'Оберон', group: 2, height: 205,
    low: [60.40089, -42.5987, -129.665], ground: [60.40089, -42.5987, -129.665], cliff: [-13.2, -157.96, 161.25732]
  },
  Triton: {
    name: 'Тритон', group: 3, height: 364,
    low: [40.84776, -26.2822, 72.77766], ground: [40.84776, -26.2822, 72.77766], cliff: [-9.3, 165.09, -150.19659]
  },
  Pluto: {
    name: 'Плутон', group: 3, height: 320,
    low: [21.18822, 178.47099, -147.88647], ground: [18.31318, 179.53092, -144.49135], cliff: [-24.25, -3.18, -142.52299]
  },
  Charon: {
    name: 'Харон', group: 3, height: 163,
    low: [-54.53881, -6.02852, -174.73908], ground: [-55.50986, -10.84795, 162.12325], cliff: [1.40959, 128.87422, -82.30131]
  },
  Haumea: {
    name: 'Хаумеа', group: 3, height: 220,
    low: [-46.80104, -82.32905, -145.99155], ground: [-46.80104, -82.32905, -145.99155], cliff: [47.25, 42.97, 18.94395]
  },
  Makemake: {
    name: 'Макемаке', group: 3, height: 199,
    low: [22.76974, -5.53198, -69.17442], ground: [22.76974, -5.53198, -69.17442], cliff: [34.25, -26.61, -25.0367]
  },
  Eris: {
    name: 'Эрида', group: 3, height: 313,
    low: [-37.82744, -75.21681, 13.78799], ground: [-41.77118, -76.45817, 11.8999], cliff: [39.45, 168.64, -46.98599]
  },
  Dysnomia: {
    name: 'Дисномия', group: 3, height: 86,
    low: [51.09829, 113.00003, -162.29739], ground: [51.09829, 113.00003, -162.29739], cliff: [-44.4, -150.15, 161.01888]
  },
  Sedna: {
    name: 'Седна', group: 3, height: 215,
    low: [22.9957, -65.38457, 155.49319], ground: [22.9957, -65.38457, 155.49319], cliff: [-50.0199, -173.42906, -150.71345]
  },
  'Ohann II': {
    name: 'Ohann II', group: 4, height: 234,
    low: [35.30275, 103.16271, 8.48376], ground: [35.30275, 103.16271, 8.48376], cliff: [-27.10881, 171.58266, -104.61114]
  },
  Vesper: {
    name: 'Vesper', group: 5, height: 65,
    low: [-5.4751, -80.38561, -106.43159], ground: [-5.4751, -80.38561, -106.43159], cliff: [-30.67307, -138.25753, 30.02194]
  },
  Nacre: {
    name: 'Nacre', group: 5, height: 68,
    low: [-5.62414, -95.684, 92.10096], ground: [-5.9838, -95.95781, -83.87501], cliff: [-50.11226, 134.55837, -68.6288]
  },
  Rime: {
    name: 'Rime', group: 5, height: 172,
    low: [-9.90625, 38.87695, -71.91849], ground: [-9.90625, 38.87695, -71.91849], cliff: [-22.28466, -141.98945, -44.6679]
  },
  Veyra: {
    name: 'Veyra', group: 5, height: 347,
    low: [-17.92748, 2.44257, 110.54583], ground: [-17.92748, 2.44257, 110.54583], cliff: [-47.31425, 60.53324, -67.84405]
  },
  Pallid: {
    name: 'Pallid', group: 5, height: 468,
    low: [-10.40709, 152.47503, -106.49878], ground: [-18.50862, 151.17693, 50.26302], cliff: [-62.13789, 97.86264, 56.0564]
  },
  Sable: {
    name: 'Sable', group: 5, height: 206,
    low: [-11.17513, 39.94773, -96.71111], ground: [-11.17513, 39.94773, -96.71111], cliff: [-5.16272, -31.6508, 37.12463]
  },
  Threnody: {
    name: 'Threnody', group: 5, height: 155,
    low: [40.63028, 102.49899, -91.94796], ground: [40.76674, 102.52963, -115.80699], cliff: [-48.73841, 32.30543, -145.5358]
  },
  Isvara: {
    name: 'Isvara', group: 6, height: 496,
    low: [-37.46026, -21.68336, 151.03345], ground: [-31.60014, -19.73355, 177.23042], cliff: [32.57242, 87.11807, 135.8136]
  }
} as const satisfies Record<string, { name: string; group: number; height: number; low: Site; ground: Site; cliff: Site }>

export type IceBody = keyof typeof iceSites
export const iceNames = Object.keys(iceSites) as IceBody[]
