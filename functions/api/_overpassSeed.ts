import type { OverpassElement } from './_overpass';

/**
 * The Overpass answer for one cell: the place written into the sample photo
 * (`public/images/demo.jpg`, «Пример: фото с геометкой»). Every new visitor opens the sample, and
 * on 2026-12-04 all four public Overpass servers were refusing work at once (overpass-api.de
 * «at capacity», two mirrors with a broken database, the fourth timing out), so the first thing
 * a visitor saw was «Не удалось получить объекты поблизости». The sample's place never changes,
 * so its answer does not have to be asked for: `loadOverpassSets` serves this cell from here and
 * sends nothing upstream. Every other cell still asks Overpass.
 *
 * Taken with the query of `buildQuery` (with a longer timeout) from the maps.mail.ru mirror;
 * `nodes` lists dropped, and every tag the three endpoints do not read (phones, sites, postal
 * addresses, opening hours): the copy holds what the page shows and nothing else. OpenStreetMap
 * data, ODbL. To refresh: run the same query for the cell
 * and replace the list — `overpass-seed.test.ts` checks the cell against the sample's EXIF.
 */
export const SEED_CELL = ['41.3363', '69.2941'] as const;
export const SEED_OSM_BASE = '2026-12-04T05:31:22Z';

export const SEED_ELEMENTS: OverpassElement[] = [
  {
    type: 'node',
    id: 1866924704,
    lat: 41.3310358,
    lon: 69.2804685,
    tags: {
      name: 'Minor (C-6) dahasi',
      'name:en': 'Minor (C-6)',
      'name:ru': 'Минор (Ц-6)',
      'name:uz': 'Minor (C-6)',
      place: 'neighbourhood'
    }
  },
  {
    type: 'node',
    id: 4479094596,
    lat: 41.3359835,
    lon: 69.2924462,
    tags: {
      amenity: 'cafe',
      name: 'Уйгур таомлари'
    }
  },
  {
    type: 'node',
    id: 4479094597,
    lat: 41.3379159,
    lon: 69.2932357,
    tags: {
      shop: 'car_repair'
    }
  },
  {
    type: 'node',
    id: 4479131891,
    lat: 41.3377032,
    lon: 69.2927886,
    tags: {
      amenity: 'cafe',
      name: 'Маржон',
      'name:en': 'Marjon',
      'name:ru': 'Маржон'
    }
  },
  {
    type: 'node',
    id: 4984439721,
    lat: 41.331682,
    lon: 69.300104,
    tags: {
      name: 'Элегант',
      'name:en': 'ELEGANT',
      'name:ru': 'Элегант',
      tourism: 'hotel'
    }
  },
  {
    type: 'node',
    id: 5702338021,
    lat: 41.332483,
    lon: 69.2920743,
    tags: {
      name: 'Бывшый центр плова',
      place: 'locality'
    }
  },
  {
    type: 'node',
    id: 5828393886,
    lat: 41.3382134,
    lon: 69.2932489,
    tags: {
      'name:en': 'Small Bakery',
      shop: 'bakery'
    }
  },
  {
    type: 'node',
    id: 6398293214,
    lat: 41.3360203,
    lon: 69.2930082,
    tags: {
      amenity: 'bar',
      name: 'GAP Bar & Grill'
    }
  },
  {
    type: 'node',
    id: 6669966287,
    lat: 41.3352747,
    lon: 69.2921943,
    tags: {
      name: "El'Porta",
      shop: 'furniture'
    }
  },
  {
    type: 'node',
    id: 6753699206,
    lat: 41.3361674,
    lon: 69.292413,
    tags: {
      name: 'Cozy Hostel',
      tourism: 'hostel'
    }
  },
  {
    type: 'node',
    id: 7058401985,
    lat: 41.3358816,
    lon: 69.2923234,
    tags: {
      amenity: 'bar',
      name: 'НОИР',
      'name:en': 'NOIR'
    }
  },
  {
    type: 'node',
    id: 8344782518,
    lat: 41.3359431,
    lon: 69.2928139,
    tags: {
      name: 'Rumaysa',
      shop: 'convenience'
    }
  },
  {
    type: 'node',
    id: 8677898617,
    lat: 41.3353773,
    lon: 69.2928447,
    tags: {
      'name:en': 'Makro',
      shop: 'supermarket'
    }
  },
  {
    type: 'node',
    id: 11027819859,
    lat: 41.3407959,
    lon: 69.2990541,
    tags: {
      name: 'Rever',
      tourism: 'hotel'
    }
  },
  {
    type: 'node',
    id: 11379500404,
    lat: 41.3307373,
    lon: 69.305605,
    tags: {
      name: 'Дархан',
      'name:en': 'Darhan',
      'name:ru': 'Дархан',
      place: 'locality'
    }
  },
  {
    type: 'node',
    id: 11397485133,
    lat: 41.3317252,
    lon: 69.2923862,
    tags: {
      name: 'Badem Garden',
      tourism: 'hotel'
    }
  },
  {
    type: 'node',
    id: 11843731624,
    lat: 41.337815,
    lon: 69.292751,
    tags: {
      name: 'Korzinka',
      shop: 'supermarket'
    }
  },
  {
    type: 'node',
    id: 12669486800,
    lat: 41.3243036,
    lon: 69.2868834,
    tags: {
      name: 'Buyuk Turon mahallasi',
      'name:en': 'Buyuk Turan mahalla',
      'name:ru': 'Буюк Туран махалля',
      place: 'neighbourhood'
    }
  },
  {
    type: 'way',
    id: 31960610,
    center: {
      lat: 41.3376511,
      lon: 69.2833456
    },
    tags: {
      name: 'AZIMUT Grand Hotel Tashkent',
      'name:en': 'AZIMUT Grand Hotel Tashkent',
      'name:ru': 'AZIMUT Grand Hotel Tashkent',
      tourism: 'hotel'
    }
  },
  {
    type: 'way',
    id: 32897455,
    center: {
      lat: 41.3345294,
      lon: 69.2852163
    },
    tags: {
      name: 'Radison SAS',
      'name:ru': 'Отель Radisson BLU',
      tourism: 'hotel'
    }
  },
  {
    type: 'way',
    id: 89665703,
    center: {
      lat: 41.3394824,
      lon: 69.2844185
    },
    tags: {
      name: 'Tashkent Land',
      'name:ru': 'Ташкент Ленд',
      natural: 'wood',
      tourism: 'theme_park'
    }
  },
  {
    type: 'way',
    id: 102675616,
    center: {
      lat: 41.3362676,
      lon: 69.2931625
    },
    tags: {
      amenity: 'cafe',
      name: 'Musaffo'
    }
  },
  {
    type: 'way',
    id: 147398061,
    center: {
      lat: 41.3283545,
      lon: 69.2956294
    },
    tags: {
      historic: 'monument',
      man_made: 'tower',
      name: 'Обсерватория'
    }
  },
  {
    type: 'way',
    id: 445447370,
    center: {
      lat: 41.3395932,
      lon: 69.2960529
    },
    tags: {
      leisure: 'pitch'
    }
  },
  {
    type: 'way',
    id: 448264978,
    center: {
      lat: 41.3348526,
      lon: 69.286195
    },
    tags: {
      name: 'Navruz Tashkent Hotel',
      tourism: 'hotel'
    }
  },
  {
    type: 'way',
    id: 589859642,
    center: {
      lat: 41.3271692,
      lon: 69.2962298
    },
    tags: {
      landuse: 'construction',
      name: 'Парк астрономии и аэронавтики',
      'name:ru': 'Парк астрономии и аэронавтики',
      tourism: 'theme_park'
    }
  },
  {
    type: 'way',
    id: 594393046,
    center: {
      lat: 41.3358281,
      lon: 69.2921229
    },
    tags: {
      name: 'Real Hotel',
      tourism: 'guest_house'
    }
  },
  {
    type: 'way',
    id: 1364603066,
    center: {
      lat: 41.3394584,
      lon: 69.2942467
    },
    tags: {
      leisure: 'pitch'
    }
  },
  {
    type: 'count',
    id: 0,
    tags: {}
  },
  {
    type: 'count',
    id: 0,
    tags: {}
  },
  {
    type: 'node',
    id: 1775804030,
    lat: 41.3371701,
    lon: 69.2845697,
    tags: {
      name: 'Bodomzor',
      'name:en': 'Badamzar',
      'name:ru': 'Бадамзар',
      'name:uz': 'Bodomzor',
      public_transport: 'station',
      railway: 'station',
      station: 'subway'
    }
  },
  {
    type: 'node',
    id: 4479094594,
    lat: 41.3330001,
    lon: 69.2916391,
    tags: {
      amenity: 'clinic',
      name: 'Vitros Diagnostics',
      'name:ru': 'Vitros Diagnostics Гематологические, Биохимические, Иммунохимические анализы'
    }
  },
  {
    type: 'node',
    id: 13152536701,
    lat: 41.3365518,
    lon: 69.2975208,
    tags: {
      amenity: 'clinic',
      name: 'MedInfo'
    }
  },
  {
    type: 'way',
    id: 45676480,
    center: {
      lat: 41.3373563,
      lon: 69.2908862
    },
    tags: {
      landuse: 'residential'
    }
  },
  {
    type: 'way',
    id: 45676481,
    center: {
      lat: 41.3370331,
      lon: 69.2943331
    },
    tags: {
      landuse: 'residential'
    }
  },
  {
    type: 'way',
    id: 45676483,
    center: {
      lat: 41.3367858,
      lon: 69.2965054
    },
    tags: {
      landuse: 'residential'
    }
  },
  {
    type: 'way',
    id: 98817542,
    center: {
      lat: 41.3409398,
      lon: 69.2884377
    },
    tags: {
      amenity: 'university',
      name: 'Muhammad al-Xorazmiy nomidagi Toshkent axborot texnologiyalari universiteti',
      'name:en': 'Tashkent University of Information Technologies',
      'name:ru': 'Ташкентский Университет Информационных Технологий',
      'name:uz': 'Toshkent axborot texnologiyalari universiteti'
    }
  },
  {
    type: 'way',
    id: 180658941,
    center: {
      lat: 41.3406531,
      lon: 69.293553
    },
    tags: {
      landuse: 'residential',
      name: 'Bodomzor',
      'name:en': 'Badamzar',
      'name:ru': 'Бадамзар'
    }
  },
  {
    type: 'way',
    id: 437981067,
    center: {
      lat: 41.3397664,
      lon: 69.296774
    },
    tags: {
      amenity: 'school',
      name: 'Muhammad al-Xorazmiy nomidagi Toshkent Axborot Texnologiyalari Universiteti akademik litseyi'
    }
  },
  {
    type: 'way',
    id: 443772334,
    center: {
      lat: 41.3397447,
      lon: 69.2919065
    },
    tags: {
      amenity: 'place_of_worship',
      name: "jom'e masjid",
      'name:ru': 'соборная мечеть'
    }
  },
  {
    type: 'way',
    id: 535736318,
    center: {
      lat: 41.3397578,
      lon: 69.2922454
    },
    tags: {
      amenity: 'place_of_worship',
      landuse: 'religious',
      name: 'Mirzo Yusuf jom`e masjidi',
      'name:en': 'Cathedral Mosque Mirza Yusuf',
      'name:ru': 'Соборная мечеть Мирза Юсуф'
    }
  },
  {
    type: 'way',
    id: 1005795694,
    center: {
      lat: 41.3364396,
      lon: 69.2890191
    },
    tags: {
      landuse: 'residential',
      name: 'Shayx Shivli mahallasi',
      'name:en': 'Shaykh Shivli mahalla',
      'name:ru': 'Шайх Шивли махалля',
      place: 'neighbourhood'
    }
  },
  {
    type: 'way',
    id: 1008828992,
    center: {
      lat: 41.3397131,
      lon: 69.3012313
    },
    tags: {
      landuse: 'residential',
      name: 'Yangitarnov mahallasi',
      'name:en': 'Yangitarnov mahalla',
      'name:ru': 'Янгитарнов махалля',
      place: 'neighbourhood'
    }
  },
  {
    type: 'way',
    id: 1008828993,
    center: {
      lat: 41.3348597,
      lon: 69.2983538
    },
    tags: {
      landuse: 'residential',
      name: 'Firdavsiy mahallasi',
      'name:en': 'Firdavsiy mahalla',
      'name:ru': 'Фирдавсий махалля',
      place: 'neighbourhood'
    }
  }
];
