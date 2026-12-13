# HTTP API и проверяемые примеры

Канонический контракт — [openapi.json](openapi.json), OpenAPI 3.1.
Он описывает геослои, запись точек, distance и health. Статические файлы UI не являются API ресурсов. Spring обслуживает
UI и API на одном origin; необязательный dev proxy описан в [frontend.md](frontend.md).

## Как читать контракт

- `/api/v1/osm/points`, `/roads`, `/polygons` возвращают массивы DTO. Поле
  `geojson` — строка с JSON геометрии EPSG:4326, не FeatureCollection и не
  вложенный объект. Внутри неё координаты идут `[lng, lat]`.
- Точки имеют строковый `id`: `osm:<osm_id>` или `user:<uuid>`, и `source`.
  Для записи используются именованные числовые поля `lat` и `lng`.
  `osm_id` дорог/полигонов в v1 остаётся JSON integer; клиентам нужен разбор
  без потери точности bigint. Встроенный UI не использует это число как ID записи.
- Distance принимает последовательность `[lng, lat]` и возвращает соседние
  `lines` плюс историческое поле **`totalDistance`**. Его camelCase сохраняется
  в v1; это не alias `total_distance`. Все расстояния — метры на сфероиде WGS84.
- Ошибки API содержат только `code` и безопасный `message`. Корреляция —
  заголовок `X-Request-ID`, а не дополнительное поле body. Ошибки HTTP до
  servlet-фильтров заголовок не гарантируют. [Ошибки](api-errors.md),
  [диагностика](diagnostics.md).
- При создании и удалении добавь `X-Geoatlas-Write: 1`. При переданном
  `Origin` сервер проверяет совпадение origin. POST distance выполняет только
  чтение. [Доступ](access-control.md).

## Чтение и расстояние

После `make dev` из корня репозитория:

```sh
API_BASE=http://127.0.0.1:8080
curl -i "$API_BASE/api/v1/osm/points?bbox=49.060,55.775,49.155,55.825&zoom=14"
curl -i "$API_BASE/api/v1/osm/roads?bbox=49.060,55.775,49.155,55.825&zoom=14"
curl -i "$API_BASE/api/v1/osm/polygons?bbox=49.060,55.775,49.155,55.825&zoom=14"
# 400 invalid_spatial_query:
curl -i "$API_BASE/api/v1/osm/roads?bbox=bad"

curl -i -H 'Content-Type: application/json' \
  --data '{"points":[[0,0],[1,0]]}' "$API_BASE/api/v1/osm/distances"
# 400 invalid_distance_request: нужна как минимум пара точек:
curl -i -H 'Content-Type: application/json' \
  --data '{"points":[[0,0]]}' "$API_BASE/api/v1/osm/distances"
```

Успешный distance имеет один сегмент от `[0,0]` до `[1,0]`; его длина и
`totalDistance` равны примерно 111319.490793 м. Независимый эталон и допуск
0.02 м описаны в [testing.md](testing.md). Эти координаты не зависят от demo.
`bbox` с west>east пересекает антимеридиан; лимиты действуют и без bbox.
При 413 сузь область вместо ожидания частичного успешного массива.
Политика деталей/лимитов — [spatial-queries.md](spatial-queries.md).

## Создание и удаление

```sh
# 201, весь пакет с серверными UUID.
API_CREATED=$(curl -fsS -H 'X-Geoatlas-Write: 1' -H 'Content-Type: application/json' \
  --data '[{"name":"Контракт","lat":55.798,"lng":49.101}]' "$API_BASE/api/v1/osm/points/add")
API_POINT_ID=$(printf '%s' "$API_CREATED" | python3 -c 'import json,sys; print(json.load(sys.stdin)["points"][0]["id"])')

# 400 invalid_point_batch.
curl -i -H 'X-Geoatlas-Write: 1' -H 'Content-Type: application/json' \
  --data '[]' "$API_BASE/api/v1/osm/points/add"

# 204 без тела, затем 404 point_not_found.
curl -i -X DELETE -H 'X-Geoatlas-Write: 1' "$API_BASE/api/v1/osm/points/$API_POINT_ID"
curl -i -X DELETE -H 'X-Geoatlas-Write: 1' "$API_BASE/api/v1/osm/points/$API_POINT_ID"
```

Запись без заголовка или с чужим `Origin` даёт 403 `forbidden`. Удаление
`osm:*` даёт 403 `read_only_point`. После потери ответа POST сначала проверь
слой. Ключ идемпотентности в v1 отсутствует.

## Что проверяется автоматически

Примеры запросов хранятся также в исполняемом [api-examples.json](api-examples.json):
чтение трёх слоёв, неверный bbox, distance и его неверные пакеты/типы, защиту записи, создание, неверное создание/ID, запрет OSM, удаление и повтор.
ID успешного создания подставляется в последующее удаление.

```sh
make check-openapi   # Структура OpenAPI, ссылки и schema-примеры, без Docker
make test-contract  # Собственный JAR/PostGIS: реальные ответы против OpenAPI
```

Проверка контракта не заменяет пространственные эталоны, rollback, browser UI
или outage-проверки: они остаются в `make ci`. Покрытие контракта — набор
проверенных сценариев; бизнес-ограничения Unicode и топологии дополнительно
проверяет backend. Инструменты и условия запуска — [ci.md](ci.md).
