import type { OverpassElement } from './_overpass';

/**
 * The Overpass answer for one cell: the place written into the sample photo
 * (`public/images/demo.jpg`, «Попробовать на примере»). Every new visitor opens the sample, and
 * on 2026-12-04 all four public Overpass servers were refusing work at once (overpass-api.de
 * «at capacity», two mirrors with a broken database, the fourth timing out), so the first thing
 * a visitor saw was «Не удалось получить объекты поблизости». The sample's place never changes,
 * so its answer does not have to be asked for: `loadOverpassSets` serves this cell from here and
 * sends nothing upstream. Every other cell still asks Overpass.
 *
 * Taken with the query of `buildQuery` (with a longer timeout) from the maps.mail.ru mirror;
 * `nodes` lists dropped. OpenStreetMap data, ODbL. To refresh: run the same query for the cell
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
      'name:fa': 'مینار (سی-۶)',
      'name:ru': 'Минор (Ц-6)',
      'name:uz': 'Minor (C-6)',
      old_name: 'Ц-6;C-6',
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
      name: 'Уйгур таомлари',
      phone: '+998712352527'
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
      'addr:street': "Bodomzor yo'l ko'chasi",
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
      'addr:housenumber': '12',
      'addr:postcode': '100052',
      'addr:street': "Qo'rg'on 2-o'tish ko'chasi",
      email: 'reception@eleganthotel.uz',
      internet_access: 'wlan',
      name: 'Элегант',
      'name:en': 'ELEGANT',
      'name:ru': 'Элегант',
      opening_hours: 'Mo-Su 07:00-22:00',
      operator: 'Nigmat',
      phone: '+998946862030',
      tourism: 'hotel',
      website: 'http://www.eleganthotel.uz'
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
      'addr:city': 'Ташкент',
      'addr:housenumber': '32',
      'addr:street': "Injobod ko'chasi",
      amenity: 'bar',
      brewery: 'ritzbrau;carslberg;craft_brew_company',
      email: 'like@gapbar.uz',
      min_age: '0',
      name: 'GAP Bar & Grill',
      opening_hours: 'Mo-Suu 15:00 - 02:00',
      'payment:cash': 'yes',
      'payment:mastercard': 'yes',
      'payment:visa': 'yes',
      phone: '+998 90 096 04 44',
      start_date: '2022-05-01',
      website: 'https://taplink.cc/gapbar'
    }
  },
  {
    type: 'node',
    id: 6669966287,
    lat: 41.3352747,
    lon: 69.2921943,
    tags: {
      'addr:housenumber': '54',
      'addr:street': "Chingiz Aytmatov ko'chasi",
      email: 'shop@dveri-elporta.uz',
      name: "El'Porta",
      opening_hours: 'Mo-Fr 09:00-13:00, 14:00-20:00; Sa-Su 09:00-18:00',
      phone: '+998712340410',
      shop: 'furniture',
      website: 'https://dveri-elporta.uz/'
    }
  },
  {
    type: 'node',
    id: 6753699206,
    lat: 41.3361674,
    lon: 69.292413,
    tags: {
      'addr:street': "Chingiz Aytmatov ko'chasi",
      internet_access: 'wlan',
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
      'addr:housenumber': '43',
      'addr:street': "Chingiz Aytmatov ko'chasi",
      amenity: 'bar',
      email: 'artem5344405@gmail.com',
      internet_access: 'wlan',
      name: 'НОИР',
      'name:en': 'NOIR',
      opening_hours: 'Mo-Su 12:00-02:00',
      phone: '+998998554518',
      website: 'https://t.me/noir_tashkent'
    }
  },
  {
    type: 'node',
    id: 8344782518,
    lat: 41.3359431,
    lon: 69.2928139,
    tags: {
      'addr:street': "Chingiz Aytmatov ko'chasi",
      name: 'Rumaysa',
      phone: '946504455',
      shop: 'convenience'
    }
  },
  {
    type: 'node',
    id: 8677898617,
    lat: 41.3353773,
    lon: 69.2928447,
    tags: {
      'addr:street': "Chingiz Aytmatov ko'chasi",
      'name:en': 'Makro',
      opening_hours: 'Mo-Su 08:00-01:00',
      shop: 'supermarket'
    }
  },
  {
    type: 'node',
    id: 11027819859,
    lat: 41.3407959,
    lon: 69.2990541,
    tags: {
      'contact:email': 'reverhoteluz@gmail.com',
      'contact:instagram': 'https://instagram.com/rever_hotel_uz',
      'contact:phone': '+998 95 169 69 69;+998 99 069 79 80',
      'contact:website': 'https://reverhotel.uz/',
      name: 'Rever',
      opening_hours: '24/7',
      operator: 'Rever Hotel',
      telegram: 'https://t.me/reverhotel',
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
      'contact:phone': '+998 33 907 11 11;+998 91 136 63 62',
      name: 'Badem Garden',
      opening_hours: '24/7',
      telegram: 'https://t.me/+998911366362',
      tourism: 'hotel'
    }
  },
  {
    type: 'node',
    id: 11843731624,
    lat: 41.337815,
    lon: 69.292751,
    tags: {
      'contact:email': 'info@korzinka.uz',
      'contact:facebook': 'https://fb.com/korzinkauz',
      'contact:instagram': 'https://instagram.com/korzinkauz',
      'contact:linkedin': 'https://linkedin.com/company/korzinka',
      'contact:phone': '+998 78 140 14 14',
      'contact:twitter': 'https://twitter.com/KorzinkaUzbek',
      'contact:website': 'https://korzinka.uz',
      name: 'Korzinka',
      opening_hours: 'Mo-Su 08:00-00:00',
      operator: 'ANGLESEY FOOD',
      shop: 'supermarket',
      telegram: 'https://t.me/korzinkauzb'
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
      'name:fa': 'محله بویوک توران',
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
      'addr:housenumber': '107',
      'addr:street': "Amir Temur shoh ko'chasi",
      building: 'yes',
      internet_access: 'wlan',
      name: 'AZIMUT Grand Hotel Tashkent',
      'name:en': 'AZIMUT Grand Hotel Tashkent',
      'name:ru': 'AZIMUT Grand Hotel Tashkent',
      phone: '1207000',
      smoking: 'yes',
      stars: '5',
      tourism: 'hotel',
      wikidata: 'Q111862400'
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
      'addr:city': 'Tashkent',
      'addr:country': 'UZ',
      'addr:housenumber': '88',
      'addr:postcode': '100084',
      'addr:street': "Amir Temur shoh ko'chasi",
      building: 'yes',
      'building:levels': '3',
      internet_access: 'wlan',
      name: 'Radison SAS',
      'name:ru': 'Отель Radisson BLU',
      opening_hours: '24/7',
      tourism: 'hotel',
      website: 'https://www.radisson.com/tashkent-hotel-uz-100084/taszh'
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
      barrier: 'fence',
      name: 'Tashkent Land',
      'name:ru': 'Ташкент Ленд',
      natural: 'wood',
      old_name: 'Парк Победы',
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
      'addr:housenumber': '56',
      'addr:street': "Chingiz Aytmatov ko'chasi",
      amenity: 'cafe',
      building: 'yes',
      cuisine: 'regional',
      internet_access: 'no',
      'internet_access:fee': 'no',
      name: 'Musaffo',
      phone: '+99871 235 67 78',
      smoking: 'no'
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
      building: 'tower',
      historic: 'monument',
      man_made: 'tower',
      name: 'Обсерватория',
      ref: '192',
      source: 'Bing',
      'tower:type': 'observation',
      wikipedia: 'ru:Астрономический институт им. Улугбека'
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
      'addr:housenumber': '1-1A',
      'addr:postcode': '100084',
      'addr:street': "Shivli 2-berk ko'chasi",
      building: 'hotel',
      'building:levels': '4',
      email: 'bakhtinuri@gmail.com',
      height: '12',
      name: 'Navruz Tashkent Hotel',
      smoking: 'outside',
      tourism: 'hotel',
      wikidata: 'Q112003891'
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
      note: 'Общая площадь – 12,57 га',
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
      'addr:city': 'Ташкент',
      'addr:housenumber': '51',
      'addr:street': "Shivli ko'chasi",
      building: 'yes',
      'building:levels': '2',
      name: 'Real Hotel',
      phone: '+998 71 2346110',
      phone_1: '+998 71 2350820',
      source: 'DuMont Reise-Handbuch Usbekistan',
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
      leisure: 'pitch',
      sport: 'soccer'
    }
  },
  {
    type: 'count',
    id: 0,
    tags: {
      nodes: '18',
      ways: '10',
      relations: '0',
      total: '28'
    }
  },
  {
    type: 'count',
    id: 0,
    tags: {
      nodes: '0',
      ways: '0',
      relations: '0',
      total: '0'
    }
  },
  {
    type: 'node',
    id: 1775804030,
    lat: 41.3371701,
    lon: 69.2845697,
    tags: {
      colour: 'green',
      layer: '-5',
      name: 'Bodomzor',
      'name:en': 'Badamzar',
      'name:fa': 'بادامزار',
      'name:ru': 'Бадамзар',
      'name:uz': 'Bodomzor',
      network: 'Ташкентский метрополитен',
      operator: 'Ассоциация «Тошшаҳартрансхизмат»',
      public_transport: 'station',
      railway: 'station',
      station: 'subway',
      subway: 'yes',
      transport: 'subway',
      wikidata: 'Q4074926',
      wikipedia: 'uz:Bodomzor (metro bekati)'
    }
  },
  {
    type: 'node',
    id: 4479094594,
    lat: 41.3330001,
    lon: 69.2916391,
    tags: {
      amenity: 'clinic',
      email: 'info@vitros.uz',
      name: 'Vitros Diagnostics',
      'name:ru': 'Vitros Diagnostics Гематологические, Биохимические, Иммунохимические анализы',
      opening_hours: 'Mo-Sa 07:30-06:00',
      phone: '2003002',
      website: 'https://www.vitros.uz/'
    }
  },
  {
    type: 'node',
    id: 13152536701,
    lat: 41.3365518,
    lon: 69.2975208,
    tags: {
      amenity: 'clinic',
      internet_access: 'wlan',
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
      landuse: 'residential',
      residential: 'rural'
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
      landuse: 'residential',
      residential: 'rural'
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
      'addr:city': 'Tashkent',
      'addr:housenumber': '108',
      'addr:street': "Amir Temur shoh ko'chasi",
      amenity: 'university',
      email: 'info@tuit.uz',
      name: 'Muhammad al-Xorazmiy nomidagi Toshkent axborot texnologiyalari universiteti',
      'name:en': 'Tashkent University of Information Technologies',
      'name:ru': 'Ташкентский Университет Информационных Технологий',
      'name:uz': 'Toshkent axborot texnologiyalari universiteti',
      website: 'https://tuit.uz/',
      wikidata: 'Q1348615',
      wikimedia_commons: 'Category:Tashkent University of Information Technologies',
      wikipedia: 'uz:Toshkent axborot texnologiyalari universiteti'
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
      'addr:city': 'Toshkent',
      'addr:country': 'UZ',
      'addr:housenumber': '112',
      'addr:street': "Bogishamol ko'chasi",
      amenity: 'school',
      email: 'info@tatual.uz',
      name: 'Muhammad al-Xorazmiy nomidagi Toshkent Axborot Texnologiyalari Universiteti akademik litseyi',
      opening_hours: 'Mo-Sa 08:00-16:00',
      phone: '+998 71 235 03 69',
      website: 'https://tatual.uz/'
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
      'addr:full': 'Боғишамол кўчаси 98',
      amenity: 'place_of_worship',
      building: 'yes',
      denomination: 'sunni',
      fixme: 'Боғишамол кўчаси 98',
      name: "jom'e masjid",
      'name:ru': 'соборная мечеть',
      note: 'Мирза Юсуф',
      religion: 'muslim'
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
      'addr:street': "Bogishamol ko'chasi",
      alt_name: 'Bodomzor masjidi',
      'alt_name:ru': 'Бадамзар',
      amenity: 'place_of_worship',
      denomination: 'sunni',
      landuse: 'religious',
      name: 'Mirzo Yusuf jom`e masjidi',
      'name:ar': 'مسجد الكاتدرائية ميرزا يوسف',
      'name:en': 'Cathedral Mosque Mirza Yusuf',
      'name:ru': 'Соборная мечеть Мирза Юсуф',
      religion: 'muslim',
      wikidata: 'Q116729730',
      wikipedia: 'ru:Мирзо-Юсуф (мечеть)'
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
      'name:fa': 'محله شیخ شیولی',
      'name:ru': 'Шайх Шивли махалля',
      place: 'neighbourhood',
      residential: 'urban'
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
      place: 'neighbourhood',
      residential: 'urban'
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
      place: 'neighbourhood',
      residential: 'urban'
    }
  }
];
