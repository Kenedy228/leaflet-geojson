# Демонстрационные геоданные

В [SQL-снимке](../backend/src/main/resources/db/demo/R__reference_dataset.sql)
хранятся отобранные объекты OpenStreetMap для трёх демонстрационных зон.
Метка строк в `tags` — `leaflet:demo=osm-three-cities-2026-12-13`.
Данные © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Лицензия MIT на код приложения не распространяется на этот снимок.
Фон браузер получает отдельно по [политике тайлов OSM](https://operations.osmfoundation.org/policies/tiles/).

| Город | Стартовый центр `[lat, lng]` | Bbox `[west, south, east, north]` | Точки | Дороги | Полигоны |
| --- | --- | --- | ---: | ---: | ---: |
| Казань | `[55.8000, 49.1055]` | `[49.060, 55.775, 49.155, 55.825]` | 80 | 55 | 20 |
| Самара | `[53.1975, 50.0940]` | `[50.050, 53.175, 50.145, 53.225]` | 80 | 55 | 20 |
| Саратов | `[51.5285, 46.0365]` | `[45.995, 51.505, 46.085, 51.555]` | 80 | 55 | 20 |

Прямоугольники задают покрытие демо. Карта открывается в Казани с zoom 14 и всеми
тремя слоями. Самару и Саратов можно выбрать в боковой панели. Локальные слои
загружаются только в видимой части активной зоны. Снимок содержит выборку объектов.

## Источник и исходные запросы

Три GET-запроса к [Overpass VK Maps](https://maps.vk.com/osm/tools/overpass/api/interpreter)
с URL-кодированным параметром `data`. Для всех ответов `timestamp_osm_base` равен
`2026-12-13T06:31:35Z`. SHA-256 рассчитан по исходным байтам каждого JSON-ответа.

| Город | Получен, UTC | SHA-256 исходного ответа |
| --- | --- | --- |
| Казань | `2026-12-13T06:32:47Z` | `fa7d9e13331cb38a7c9ef1f6c78bf91a69b38ebefadd15a2cf81a13d3580d35a` |
| Самара | `2026-12-13T06:33:10Z` | `d67754e30a69ac3cad9a1d2421ed2266d837fdb97ea8a99923f801ea44c056ed` |
| Саратов | `2026-12-13T06:33:20Z` | `874b9c1b15796db9b6786a926e264d8ac27b0a64f36075d38c68602a0183b1e3` |

Текст каждого запроса получен подстановкой одной из следующих строк на место
`BBOX` в шаблоне. В Overpass порядок `[south, west, north, east]`.

- Казань — `55.775,49.060,55.825,49.155`
- Самара — `53.175,50.050,53.225,50.145`
- Саратов — `51.505,45.995,51.555,46.085`

```text
[out:json][timeout:35][bbox:BBOX];
(
  node["name"]["tourism"~"^(attraction|museum|gallery|viewpoint|artwork)$"];
  node["name"]["historic"];
  node["name"]["amenity"~"^(theatre|library|arts_centre|place_of_worship|university|marketplace|townhall|cinema)$"];
  way["name"]["highway"~"^(primary|secondary|tertiary|residential|pedestrian|living_street|unclassified)$"];
  way["name"]["leisure"~"^(park|garden|square|sports_centre)$"](if:is_closed());
  way["name"]["landuse"~"^(recreation_ground|cemetery|retail|education)$"](if:is_closed());
  way["name"]["building"]["tourism"~"^(attraction|museum|gallery)$"](if:is_closed());
  way["name"]["building"]["amenity"~"^(theatre|library|arts_centre|place_of_worship|university|marketplace|townhall|cinema)$"](if:is_closed());
  way["name"]["building"~"^(civic|public|cathedral|church|mosque|synagogue|museum|theatre|train_station|university|school)$"](if:is_closed());
);
out body geom;
```

## Преобразования

- Именованные nodes стали точками, линейные `highway` ways — дорогами, замкнутые
  именованные ways парков, участков и зданий — полигонами. Полигональные отношения
  OSM в выборку не входили. ID и значения `name` сохранены. Сохранены используемые
  теги `amenity`, `building`, `highway`, `historic`, `landuse`, `leisure`, `tourism`.
  Метаданные учётных записей, правок и контактные теги в SQL не включены.
- В PostGIS проверяли исходную валидность и пересечение с bbox. При необходимости
  линии и полигоны обрезали `ST_Intersection` в EPSG:4326 и оставляли исходную
  размерность. Пустые и невалидные результаты исключали. Для геометрии свыше
  400 вершин использовали `ST_SimplifyPreserveTopology` с допуском 2 единицы
  EPSG:3857 и отсекали остаточные превышения. Убрали дороги короче 40 м и полигоны
  меньше 100 м² в этой проекции, а также объекты с неполными названиями.
- Сначала отбирали объекты вокруг стартового центра, затем добирали по сетке
  4×4 ячеек зоны. Приоритеты — музеи, достопримечательности, основные улицы и
  парки. Сортировка внутри приоритета — размер по убыванию и OSM ID по возрастанию.
  Одно имя могло войти до трёх раз для отдельных участков дороги и один раз
  в каждом из остальных слоёв города.
- Результат зафиксирован как WGS84 GeoJSON с точностью до 9 знаков координат.
  Seed преобразует геометрию в EPSG:3857 через `ST_Transform`. API выполняет
  обратное преобразование при чтении. Старый снимок Железногорска заменяется
  в той же транзакции только при наличии известных demo-меток.
