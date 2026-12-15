import type { DemoPhotoKind } from "./demo-photos";

/**
 * The content of the demo world: everything is invented (names, addresses, phone numbers in the 000 range, serial
 * numbers starting with DEMO-). Manufacturer and model names are real product lines used as plausible labels only;
 * the serial numbers and every reading are made up. HYPOTHESIS, verify via interviews: that these are the kinds of
 * objects, equipment and jobs a small HVAC/refrigeration company actually has.
 */
export type DemoAssetSpec = {
  key: string;
  name: string;
  category: "refrigeration" | "hvac" | "other";
  manufacturer: string;
  model: string;
  serialNumber: string;
  installedAt: string;
  notes?: string;
};
export type DemoLocationSpec = {
  key: string;
  name: string;
  address: string;
  contactName?: string;
  phone?: string;
  accessNotes?: string;
  assets: DemoAssetSpec[];
};
export type DemoCustomerSpec = {
  name: string;
  contactName: string;
  phone: string;
  email: string;
  notes: string;
  locations: DemoLocationSpec[];
};

export type DemoOrderFinal = "new" | "assigned" | "in_progress" | "completed" | "cancelled";
export type DemoOrderSpec = {
  title: string;
  description?: string;
  priority: "low" | "normal" | "high" | "emergency";
  /** Key of an asset (the location is the asset's) or of a location (an order without equipment). */
  asset?: string;
  location?: string;
  /** Name of a checklist template of the organization. */
  template?: "service" | "diagnostic";
  assignee?: "technician" | "technician2";
  final: DemoOrderFinal;
  /** When the work order was created, in days before the moment of seeding. */
  daysAgo: number;
  /** Checklist answers: all of them for a completed order, some for one in progress. */
  answers?: Record<string, boolean | number | string>;
  /** Pictures uploaded by the technician, in order. */
  photos?: { kind: DemoPhotoKind; caption: string }[];
  summary?: string;
  cancelReason?: string;
  /** Cancelled after it was assigned (default: cancelled while new). */
  cancelAfterAssign?: boolean;
  /** completed only: the customer link stays active (default), was revoked, or was issued again (version 2). */
  report?: "active" | "revoked" | "reissued";
};
export type DemoWorldSpec = {
  /** Name of the organization this world belongs to (it must already exist, with the demo users). */
  organization: string;
  customers: DemoCustomerSpec[];
  orders: DemoOrderSpec[];
};

const FICTION = "Вымышленные данные для демонстрации.";

const SEVER_KLIMAT: DemoWorldSpec = {
  organization: "Север Климат",
  customers: [
    {
      name: "Гастроном «Сибиряк»",
      contactName: "Тимур Касенов",
      phone: "+7 (700) 000-10-01",
      email: "purchasing@sibiryak.test",
      notes: `Сеть из двух магазинов и склада. ${FICTION}`,
      locations: [
        {
          key: "sib-abaya",
          name: "Магазин на Абая",
          address: "г. Астана, ул. Абая, 14",
          contactName: "Гульнара Серикова",
          phone: "+7 (700) 000-10-02",
          accessNotes: "Заезд для техников со двора, звоните администратору магазина за 15 минут.",
          assets: [
            {
              key: "sib-chamber-1",
              name: "Холодильная камера №1 (молочная продукция)",
              category: "refrigeration",
              manufacturer: "Copeland",
              model: "ZB45KCE",
              serialNumber: "DEMO-SB-0001",
              installedAt: "2021-04-12",
              notes: "Рабочая температура от +2 до +6 °C.",
            },
            {
              key: "sib-showcase",
              name: "Витрина-горка мясная",
              category: "refrigeration",
              manufacturer: "Polair",
              model: "GM-105",
              serialNumber: "DEMO-SB-0002",
              installedAt: "2022-09-03",
            },
          ],
        },
        {
          key: "sib-respubliki",
          name: "Магазин на Республики",
          address: "г. Астана, пр. Республики, 72",
          contactName: "Асхат Нуров",
          phone: "+7 (700) 000-10-03",
          assets: [
            {
              key: "sib-freezer",
              name: "Морозильная камера",
              category: "refrigeration",
              manufacturer: "Bitzer",
              model: "2KES-05Y",
              serialNumber: "DEMO-SB-0003",
              installedAt: "2020-11-20",
              notes: "Рабочая температура -18 °C.",
            },
            {
              key: "sib-supply-air",
              name: "Приточная вентиляция торгового зала",
              category: "hvac",
              manufacturer: "Systemair",
              model: "SYSAQUA 30",
              serialNumber: "DEMO-SB-0004",
              installedAt: "2020-11-20",
            },
          ],
        },
        {
          key: "sib-warehouse",
          name: "Распределительный склад",
          address: "г. Астана, ул. Индустриальная, 5",
          accessNotes: "Пропуск на КПП по фамилии техника.",
          assets: [
            {
              key: "sib-lt-chamber",
              name: "Низкотемпературная камера хранения",
              category: "refrigeration",
              manufacturer: "Bitzer",
              model: "4PES-15Y",
              serialNumber: "DEMO-SB-0005",
              installedAt: "2019-06-01",
              notes: "Рабочая температура -22 °C. Две секции.",
            },
            {
              key: "sib-office-ac",
              name: "Кондиционер офиса склада",
              category: "hvac",
              manufacturer: "Daikin",
              model: "FTXB35C",
              serialNumber: "DEMO-SB-0006",
              installedAt: "2023-03-15",
            },
          ],
        },
      ],
    },
    {
      name: "Ресторан «Старый город»",
      contactName: "Айжан Муратова",
      phone: "+7 (700) 000-20-01",
      email: "chef@staryi-gorod.test",
      notes: `Шеф-повар на связи с 8:00. ${FICTION}`,
      locations: [
        {
          key: "city-hall",
          name: "Основной зал",
          address: "г. Астана, ул. Сарыарка, 9",
          contactName: "Айжан Муратова",
          phone: "+7 (700) 000-20-02",
          assets: [
            {
              key: "city-cassette",
              name: "Кондиционер зала (кассетный)",
              category: "hvac",
              manufacturer: "Daikin",
              model: "FCAG71B",
              serialNumber: "DEMO-SG-0001",
              installedAt: "2021-07-08",
            },
            {
              key: "city-display",
              name: "Холодильная витрина кондитерская",
              category: "refrigeration",
              manufacturer: "Cooleq",
              model: "VS-120",
              serialNumber: "DEMO-SG-0002",
              installedAt: "2022-02-14",
            },
          ],
        },
        {
          key: "city-kitchen",
          name: "Кухня и заготовочный цех",
          address: "г. Астана, ул. Сарыарка, 9, цокольный этаж",
          accessNotes: "Вход через служебную дверь с торца здания.",
          assets: [
            {
              key: "city-blast",
              name: "Шкаф шоковой заморозки",
              category: "refrigeration",
              manufacturer: "Irinox",
              model: "MF 70.1",
              serialNumber: "DEMO-SG-0003",
              installedAt: "2022-02-14",
            },
            {
              key: "city-hood",
              name: "Вытяжная система кухни",
              category: "hvac",
              manufacturer: "Systemair",
              model: "KT 400",
              serialNumber: "DEMO-SG-0004",
              installedAt: "2021-07-08",
            },
          ],
        },
      ],
    },
    {
      name: "Логистический центр «Степь-Логистик»",
      contactName: "Виктор Лаптев",
      phone: "+7 (700) 000-30-01",
      email: "service@step-logistic.test",
      notes: `Круглосуточный объект, согласуйте окно работ с дежурным. ${FICTION}`,
      locations: [
        {
          key: "step-a",
          name: "Холодильный терминал А",
          address: "г. Караганда, Южное шоссе, 3",
          contactName: "Дежурный инженер",
          phone: "+7 (700) 000-30-02",
          accessNotes: "Въезд через ворота 2, СИЗ обязательны.",
          assets: [
            {
              key: "step-unit-1",
              name: "Холодильная установка секции 1",
              category: "refrigeration",
              manufacturer: "Bitzer",
              model: "6FE-50Y",
              serialNumber: "DEMO-SL-0001",
              installedAt: "2018-05-22",
            },
            {
              key: "step-unit-2",
              name: "Холодильная установка секции 2",
              category: "refrigeration",
              manufacturer: "Bitzer",
              model: "6FE-50Y",
              serialNumber: "DEMO-SL-0002",
              installedAt: "2018-05-22",
            },
          ],
        },
        {
          key: "step-b",
          name: "Терминал Б",
          address: "г. Караганда, Южное шоссе, 3, корпус 2",
          assets: [
            {
              key: "step-dispatch",
              name: "Агрегат охлаждения экспедиции",
              category: "refrigeration",
              manufacturer: "Guntner",
              model: "GACC RX",
              serialNumber: "DEMO-SL-0003",
              installedAt: "2020-09-30",
            },
            {
              key: "step-curtain",
              name: "Тепловая завеса ворот",
              category: "hvac",
              manufacturer: "Ballu",
              model: "BHC-H20",
              serialNumber: "DEMO-SL-0004",
              installedAt: "2020-09-30",
            },
          ],
        },
      ],
    },
    {
      name: "Бизнес-центр «Алатау Плаза»",
      contactName: "Сергей Волков",
      phone: "+7 (700) 000-40-01",
      email: "facility@alatau-plaza.test",
      notes: `Управляющий объектом. Работы в серверной только с сопровождением. ${FICTION}`,
      locations: [
        {
          key: "alatau-1",
          name: "Башня 1",
          address: "г. Алматы, пр. Достык, 120",
          contactName: "Сергей Волков",
          phone: "+7 (700) 000-40-02",
          assets: [
            {
              key: "alatau-chiller-1",
              name: "Чиллер башни 1",
              category: "hvac",
              manufacturer: "Carrier",
              model: "30RB-162",
              serialNumber: "DEMO-AP-0001",
              installedAt: "2017-08-18",
              notes: "Холодопроизводительность 160 кВт.",
            },
            {
              key: "alatau-ahu",
              name: "Приточная установка 1 этажа",
              category: "hvac",
              manufacturer: "Systemair",
              model: "Topvex SR09",
              serialNumber: "DEMO-AP-0002",
              installedAt: "2017-08-18",
            },
          ],
        },
        {
          key: "alatau-2",
          name: "Башня 2",
          address: "г. Алматы, пр. Достык, 122",
          assets: [
            {
              key: "alatau-chiller-2",
              name: "Чиллер башни 2",
              category: "hvac",
              manufacturer: "Carrier",
              model: "30RB-162",
              serialNumber: "DEMO-AP-0003",
              installedAt: "2019-10-04",
            },
            {
              key: "alatau-fancoils",
              name: "Фанкойлы переговорных комнат",
              category: "hvac",
              manufacturer: "Ballu",
              model: "BFC-600",
              serialNumber: "DEMO-AP-0004",
              installedAt: "2019-10-04",
            },
          ],
        },
        {
          key: "alatau-server",
          name: "Серверная",
          address: "г. Алматы, пр. Достык, 120, -1 этаж",
          accessNotes: "Только в сопровождении службы безопасности, пропуск заказывается за сутки.",
          assets: [
            {
              key: "alatau-crac",
              name: "Прецизионный кондиционер серверной",
              category: "hvac",
              manufacturer: "Stulz",
              model: "CyberAir 3",
              serialNumber: "DEMO-AP-0005",
              installedAt: "2021-01-25",
            },
            {
              key: "alatau-crac-spare",
              name: "Резервный кондиционер серверной",
              category: "hvac",
              manufacturer: "Daikin",
              model: "FTXM50R",
              serialNumber: "DEMO-AP-0006",
              installedAt: "2021-01-25",
            },
          ],
        },
      ],
    },
    {
      name: "Молочная ферма «Берёзка»",
      contactName: "Нина Орлова",
      phone: "+7 (700) 000-50-01",
      email: "office@berezka-farm.test",
      notes: `Выезд в село, ближайший ориентир: молокоприёмный пункт. ${FICTION}`,
      locations: [
        {
          key: "berezka-milk",
          name: "Молокоприёмный пункт",
          address: "с. Берёзовка, ул. Центральная, 1",
          contactName: "Нина Орлова",
          phone: "+7 (700) 000-50-02",
          assets: [
            {
              key: "berezka-cooler",
              name: "Охладитель молока",
              category: "refrigeration",
              manufacturer: "Frigomilk",
              model: "G4-3000",
              serialNumber: "DEMO-BR-0001",
              installedAt: "2019-04-09",
              notes: "Танк 3000 л.",
            },
            {
              key: "berezka-unit",
              name: "Холодильный агрегат охладителя",
              category: "refrigeration",
              manufacturer: "Copeland",
              model: "ZB38KCE",
              serialNumber: "DEMO-BR-0002",
              installedAt: "2019-04-09",
            },
          ],
        },
        {
          key: "berezka-store",
          name: "Склад готовой продукции",
          address: "с. Берёзовка, ул. Центральная, 1А",
          assets: [
            {
              key: "berezka-chamber",
              name: "Холодильная камера готовой продукции",
              category: "refrigeration",
              manufacturer: "Polair",
              model: "KXN-12",
              serialNumber: "DEMO-BR-0003",
              installedAt: "2022-06-27",
            },
            {
              key: "berezka-office-ac",
              name: "Кондиционер офиса",
              category: "hvac",
              manufacturer: "Daikin",
              model: "FTXB25C",
              serialNumber: "DEMO-BR-0004",
              installedAt: "2022-06-27",
            },
          ],
        },
      ],
    },
  ],
  orders: [
    {
      title: "Плановое ТО холодильной камеры №1",
      description: "Квартальное техобслуживание, замечаний от клиента нет.",
      priority: "normal",
      asset: "sib-chamber-1",
      template: "service",
      assignee: "technician",
      final: "completed",
      daysAgo: 40,
      answers: {
        visual_inspection: true,
        condenser_cleaned: true,
        fans_checked: true,
        suction_pressure: 3.1,
        discharge_pressure: 14.2,
        compressor_current: 6.4,
        chamber_temperature: 3,
        defrost_checked: true,
        remarks: "Замечаний нет. Следующее ТО через три месяца.",
      },
      photos: [
        { kind: "unit", caption: "Агрегат после очистки конденсатора" },
        { kind: "gauge", caption: "Давление всасывания" },
      ],
      summary:
        "Выполнено плановое ТО: очищен конденсатор, проверены вентиляторы и давления, температура в камере в норме.",
      report: "active",
    },
    {
      title: "Кондиционер зала не охлаждает",
      description: "Со слов администратора, в зале жарко уже второй день, воздух из блока почти не холодный.",
      priority: "high",
      asset: "city-cassette",
      template: "diagnostic",
      assignee: "technician2",
      final: "completed",
      daysAgo: 33,
      answers: {
        complaint: "Не охлаждает, воздух едва прохладный",
        indoor_unit_checked: true,
        outdoor_unit_checked: true,
        drain_clear: true,
        supply_air_temperature: 17,
        return_air_temperature: 26,
        error_code: "нет",
        finding: "Недостаток хладагента (микроутечка на вентиле наружного блока).",
      },
      photos: [{ kind: "nameplate", caption: "Шильдик наружного блока" }],
      summary:
        "Найдена утечка на сервисном вентиле, вентиль заменён, система дозаправлена хладагентом. Клиент ознакомлен.",
      report: "revoked",
    },
    {
      title: "Плановое ТО холодильной установки секции 1",
      priority: "normal",
      asset: "step-unit-1",
      template: "service",
      assignee: "technician",
      final: "completed",
      daysAgo: 28,
      answers: {
        visual_inspection: true,
        condenser_cleaned: true,
        fans_checked: true,
        suction_pressure: 2.4,
        discharge_pressure: 16.8,
        compressor_current: 31,
        chamber_temperature: -21,
        defrost_checked: true,
        remarks: "Замечен износ ремня вентилятора, рекомендовано заменить на следующем ТО.",
      },
      photos: [
        { kind: "unit", caption: "Установка секции 1, общий вид" },
        { kind: "pipes", caption: "Трубопроводы, изоляция в норме" },
        { kind: "gauge", caption: "Давление нагнетания" },
      ],
      summary: "ТО выполнено в полном объёме. Рекомендация: заменить ремень вентилятора на следующем визите.",
      report: "reissued",
    },
    {
      title: "Плановое ТО низкотемпературной камеры",
      priority: "normal",
      asset: "sib-lt-chamber",
      template: "service",
      assignee: "technician2",
      final: "completed",
      daysAgo: 21,
      answers: {
        visual_inspection: true,
        condenser_cleaned: true,
        fans_checked: true,
        suction_pressure: 1.8,
        discharge_pressure: 15.1,
        chamber_temperature: -22,
        defrost_checked: true,
      },
      photos: [
        { kind: "coil", caption: "Испаритель после оттайки" },
        { kind: "gauge", caption: "Давление всасывания" },
      ],
      summary: "Плановое ТО выполнено, оттайка отработала штатно, температура в камере -22 °C.",
      report: "active",
    },
    {
      title: "Серверная: ошибка E4 на прецизионном кондиционере",
      description: "На панели ошибка E4, температура в серверной растёт.",
      priority: "emergency",
      asset: "alatau-crac",
      template: "diagnostic",
      assignee: "technician",
      final: "completed",
      daysAgo: 15,
      answers: {
        complaint: "Ошибка E4, температура в серверной выше нормы",
        indoor_unit_checked: true,
        outdoor_unit_checked: true,
        supply_air_temperature: 15,
        return_air_temperature: 29,
        error_code: "E4",
        finding:
          "Сработала защита по высокому давлению из-за загрязнённого конденсатора. Конденсатор промыт, ошибка сброшена.",
      },
      photos: [{ kind: "coil", caption: "Конденсатор до промывки" }],
      summary:
        "Конденсатор промыт, ошибка сброшена, температура вернулась в норму. Резервный кондиционер включён в работу на время ремонта.",
      report: "active",
    },
    {
      title: "Плановое ТО охладителя молока",
      priority: "normal",
      asset: "berezka-cooler",
      template: "service",
      assignee: "technician2",
      final: "completed",
      daysAgo: 9,
      answers: {
        visual_inspection: true,
        condenser_cleaned: true,
        fans_checked: true,
        suction_pressure: 3.4,
        discharge_pressure: 12.9,
        compressor_current: 5.2,
        chamber_temperature: 4,
        remarks: "Танк охлаждает до +4 °C за 2 часа 10 минут.",
      },
      photos: [
        { kind: "unit", caption: "Агрегат охладителя" },
        { kind: "nameplate", caption: "Шильдик компрессора" },
      ],
      summary: "ТО выполнено, показатели в норме, время охлаждения танка в пределах паспортного.",
      report: "active",
    },
    {
      title: "Замена фильтров приточной установки",
      description: "Плановая замена фильтров G4 и F7.",
      priority: "low",
      asset: "alatau-ahu",
      assignee: "technician",
      final: "completed",
      daysAgo: 5,
      photos: [{ kind: "coil", caption: "Новые фильтры установлены" }],
      summary: "Заменены фильтры G4 и F7, перепад давления на фильтрах в норме.",
      report: "active",
    },
    {
      title: "Плановое ТО холодильной камеры №1",
      description: "Повторный визит: проверить вентилятор, который шумел в прошлый раз.",
      priority: "normal",
      asset: "sib-chamber-1",
      template: "service",
      assignee: "technician",
      final: "completed",
      daysAgo: 2,
      answers: {
        visual_inspection: true,
        condenser_cleaned: true,
        fans_checked: true,
        suction_pressure: 3.0,
        discharge_pressure: 14.0,
        compressor_current: 6.5,
        chamber_temperature: 3,
        defrost_checked: true,
        remarks: "У вентилятора испарителя подтянуты крепления, шум пропал.",
      },
      photos: [
        { kind: "unit", caption: "Вентилятор после подтяжки креплений" },
        { kind: "gauge", caption: "Давление после обслуживания" },
      ],
      summary: "Подтянуты крепления вентилятора, шум устранён. Остальные показатели в норме.",
      report: "active",
    },
    {
      title: "Установка нового компрессора",
      description: "Клиент просил просчитать и заменить компрессор агрегата.",
      priority: "normal",
      asset: "step-dispatch",
      assignee: "technician2",
      final: "cancelled",
      daysAgo: 30,
      cancelAfterAssign: true,
      cancelReason: "Клиент отложил закупку оборудования до следующего квартала.",
    },
    {
      title: "Осмотр витрины",
      priority: "low",
      asset: "city-display",
      final: "cancelled",
      daysAgo: 12,
      cancelReason: "Дубликат другой заявки, работы выполнены по ней.",
    },
    {
      title: "Плановое ТО шкафа шоковой заморозки",
      priority: "normal",
      asset: "city-blast",
      template: "service",
      assignee: "technician",
      final: "in_progress",
      daysAgo: 1,
      answers: {
        visual_inspection: true,
        condenser_cleaned: true,
        suction_pressure: 2.2,
      },
      photos: [{ kind: "unit", caption: "Шкаф до начала работ" }],
    },
    {
      title: "Шум при пуске чиллера",
      description: "Дежурный инженер жалуется на металлический шум в первые секунды после пуска.",
      priority: "high",
      asset: "alatau-chiller-1",
      template: "diagnostic",
      assignee: "technician2",
      final: "in_progress",
      daysAgo: 1,
      answers: {
        complaint: "Металлический шум при пуске, затем стихает",
        indoor_unit_checked: true,
      },
    },
    {
      title: "Морозильная камера не держит температуру",
      description: "Температура в камере поднялась до -9 °C, продукция под угрозой.",
      priority: "emergency",
      asset: "sib-freezer",
      template: "service",
      assignee: "technician",
      final: "in_progress",
      daysAgo: 0,
      answers: { visual_inspection: true, chamber_temperature: -9 },
    },
    {
      title: "Плановое ТО чиллера башни 2",
      priority: "normal",
      asset: "alatau-chiller-2",
      template: "service",
      assignee: "technician",
      final: "assigned",
      daysAgo: 2,
    },
    {
      title: "Течёт вода из внутреннего блока",
      description: "В офисе склада капает вода с внутреннего блока.",
      priority: "high",
      asset: "sib-office-ac",
      template: "diagnostic",
      assignee: "technician2",
      final: "assigned",
      daysAgo: 1,
    },
    {
      title: "Замена ТЭНа оттайки",
      description: "Запчасть заказана, привезти на объект к визиту.",
      priority: "normal",
      asset: "berezka-unit",
      assignee: "technician2",
      final: "assigned",
      daysAgo: 1,
    },
    {
      title: "Плановый осмотр вытяжки",
      priority: "low",
      asset: "city-hood",
      assignee: "technician",
      final: "assigned",
      daysAgo: 0,
    },
    {
      title: "Повышенный шум вентилятора конденсатора",
      description: "Клиент слышит гул из холодильного терминала, особенно по вечерам.",
      priority: "high",
      asset: "step-unit-2",
      final: "new",
      daysAgo: 1,
    },
    {
      title: "Не работает кондиционер в переговорной",
      priority: "normal",
      asset: "alatau-fancoils",
      template: "diagnostic",
      final: "new",
      daysAgo: 0,
    },
    {
      title: "Запланировать сезонное ТО перед жарой",
      description: "Согласовать с клиентом даты, оборудование: все агрегаты молокоприёмного пункта.",
      priority: "low",
      location: "berezka-milk",
      final: "new",
      daysAgo: 0,
    },
  ],
};

// A deliberately small second organization: its role in the demo is to prove that one organization sees nothing of another.
const ALTYN_HOLOD: DemoWorldSpec = {
  organization: "Алтын Холод",
  customers: [
    {
      name: "Кондитерская «Лакомка»",
      contactName: "Зарина Тулегенова",
      phone: "+7 (700) 000-60-01",
      email: "owner@lakomka.test",
      notes: FICTION,
      locations: [
        {
          key: "lakomka",
          name: "Кондитерская и цех",
          address: "г. Шымкент, ул. Тауке хана, 31",
          assets: [
            {
              key: "lakomka-display",
              name: "Витрина с охлаждением",
              category: "refrigeration",
              manufacturer: "Cooleq",
              model: "VS-90",
              serialNumber: "DEMO-AH-0001",
              installedAt: "2022-03-02",
            },
            {
              key: "lakomka-ac",
              name: "Кондиционер цеха",
              category: "hvac",
              manufacturer: "Daikin",
              model: "FTXB50C",
              serialNumber: "DEMO-AH-0002",
              installedAt: "2022-03-02",
            },
          ],
        },
      ],
    },
  ],
  orders: [
    {
      title: "Диагностика кондиционера цеха",
      priority: "normal",
      asset: "lakomka-ac",
      template: "diagnostic",
      assignee: "technician",
      final: "completed",
      daysAgo: 10,
      answers: {
        complaint: "Плохо охлаждает в жару",
        indoor_unit_checked: true,
        outdoor_unit_checked: true,
        supply_air_temperature: 12,
        finding: "Загрязнён наружный блок, очистка устранила проблему.",
      },
      photos: [{ kind: "unit", caption: "Наружный блок" }],
      summary: "Наружный блок очищен, температура на выходе вернулась в норму.",
      report: "active",
    },
    {
      title: "Плановый осмотр витрины",
      priority: "low",
      asset: "lakomka-display",
      final: "new",
      daysAgo: 0,
    },
  ],
};

export const DEMO_WORLDS: DemoWorldSpec[] = [SEVER_KLIMAT, ALTYN_HOLOD];
