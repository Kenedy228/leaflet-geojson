# Объединение исходников

Задача: [#1](https://github.com/Kenedy228/leaflet-geojson/issues/1).

## Источники и история

| Источник | Commit | Исходный путь | Новый путь |
| --- | --- | --- | --- |
| [Frontend](https://github.com/Kenedy228/leaflet-geojson) | `6db3de45ce7aa5698c8fbc80b5708253eadbe767` | корень | `frontend/` |
| [Backend](https://github.com/Kenedy228/leaflet-geojson-backend) | `d1a210df696696d40943922c5e83976343fa3797` | `gis/` | `backend/` |

История frontend остаётся в этом Git-репозитории; перенос файлов можно проследить
через `git log --follow -- frontend/<file>`. Backend импортирован **снимком**
указанного commit, а не subtree-merge или submodule. Его прежние commits не
добавляются в локальную историю монорепозитория и доступны в исходном репозитории.
Для клонирования и сборки монорепозитория исходный backend-репозиторий не нужен.

## Текущая структура

После объединения classic scripts заменены Svelte и TypeScript в [#21](https://github.com/Kenedy228/leaflet-geojson/issues/21).
Maven строит Vite и включает только `frontend/dist` в JAR. Оба приложения
собираются из этой копии репозитория. Текущие инструкции — в [README](../README.md),
совместимость данных и Flyway — в [модели данных](data-model.md).
