# Геоатлас · Leaflet + PostGIS

Геоатлас — локальное однопользовательское GIS-приложение. Демо-карта открывается
в Казани, а в боковой панели можно выбрать Самару или Саратов. Карта показывает
точки, дороги и полигоны OpenStreetMap, позволяет добавлять свои точки и вычисляет
геодезические расстояния между ними.

Svelte 5, TypeScript и Leaflet отвечают за интерфейс. Spring Boot на Java 25
обслуживает UI и HTTP API с одного адреса, выполняет параметризованные запросы
через JdbcTemplate. PostgreSQL/PostGIS хранит данные и вычисляет геометрию.
Flyway управляет схемой. Maven собирает Vite и включает его результат в JAR.
[Архитектура](docs/architecture.md).

## Быстрый старт

1. Установи Git, полный JDK 25, Node.js 22.23.4 с npm, Python 3.10+, GNU Make,
   Docker Engine или Docker Desktop и Compose 2.20+. Укажи `JAVA_HOME` на JDK.
   Проверь `javac -version`, `node -v`, `python3 --version` и `docker compose version`.
   Для первого запуска нужен сетевой доступ к Maven, npm и реестру Docker.
2. Запусти Docker, затем выполни команды в терминале:

   ```sh
   git clone --branch stage https://github.com/Kenedy228/leaflet-geojson.git
   cd leaflet-geojson
   make dev
   ```

3. Дождись события `application_ready`. Открой [Геоатлас](http://127.0.0.1:8080/).
   Проба [readiness](http://127.0.0.1:8080/actuator/health/readiness) должна
   вернуть `{"status":"UP"}`.

`make dev` создаёт приватную `.env` с паролем БД, если файл и внешний пароль
отсутствуют. Существующая конфигурация сохраняется. Команда поднимает PostGIS,
применяет миграции, загружает встроенный demo-снимок и собирает приложение.
`make init-env` позволяет подготовить `.env` отдельно. Для занятых портов задай
`SERVER_PORT` и `DB_PORT` в `.env`. Параметры окружения, отдельная существующая БД
и диагностика запуска описаны в [руководстве по БД](infra/README.md) и
[диагностике](docs/diagnostics.md).

## Работа с картой

1. Выбери город и включи нужные слои.
2. Включи добавление. Создай черновики кликом и через поля координат, назови их и
   сохрани пакет. Обнови страницу, чтобы убедиться, что точки загружаются из БД.
3. Включи расчёт, выбери точки в нужном порядке и нажми «Рассчитать». Панель
   показывает сумму геодезических отрезков в метрах.
4. Выключи режим расстояния, выбери пользовательскую точку и нажми «Удалить точку».
   Импортированные OSM-точки доступны для чтения.

[Сценарий демонстрации](docs/demo.md) · [Модель локального доступа](docs/access-control.md)

## Остановка и данные

Нажми **Ctrl+C** в терминале приложения, затем выполни `make db-down`.
PostGIS остановится и сохранит именованный том. Повторный `make dev` использует
те же данные. Для подготовки окружения с существующей БД используй `make run`
с её настройками. Эта команда запускает backend без demo seed.

- `make db-reset-demo` восстанавливает только отмеченные демонстрационные объекты.
- `make db-backup` создаёт приватную копию. Порядок восстановления и отдельного
  импорта OSM приведён в [руководстве по БД](infra/README.md).

## Проверки и сборка

```sh
make install-browser
make ci
make build
```

Первая команда устанавливает npm-зависимости из lockfile и Chromium.
При недостающих системных библиотеках Linux выполни команду из [руководства CI](docs/ci.md).
`make ci` проверяет код, запускает тесты на собственных временных БД и собирает
`backend/target/gis.jar`. `make build` собирает тот же JAR отдельно.
Для запуска готового JAR нужен JDK и экспортированные настройки PostgreSQL.
Для разработки интерфейса доступен [Vite с HMR](docs/frontend.md).

## Документация

| Тема | Где читать |
| --- | --- |
| Архитектура и код | [Архитектура](docs/architecture.md), [frontend](docs/frontend.md), [AGENTS.md](AGENTS.md) |
| Модель, OSM и алгоритмы | [Модель данных](docs/data-model.md), [пользовательские точки](docs/user-points.md), [пространственные запросы](docs/spatial-queries.md), [происхождение геоданных](docs/demo-geodata.md) |
| API и эксплуатация | [OpenAPI](docs/openapi.json), [HTTP-примеры](docs/api.md), [ошибки](docs/api-errors.md), [локальный доступ](docs/access-control.md), [PostGIS и backup](infra/README.md), [диагностика](docs/diagnostics.md) |
| Проверки и передача | [CI](docs/ci.md), [покрытие](docs/testing.md), [Chromium](docs/browser-tests.md), [готовность и ограничения](docs/readiness.md) |
| Происхождение исходников | [История переноса](docs/migration.md) |

Код распространяется по [MIT](LICENSE). Демо-геоданные ©
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Фон карты запрашивает
внешние OSM-тайлы. Локальные слои и расчёты используют PostGIS.
