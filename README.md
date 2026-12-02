# outage-data

Графіки відключень електроенергії для Light Watcher (ESP32-C3) в єдиному форматі `data/<код>.json`.

Воркфлоу `Import external regions` кожні ~10 хв копіює дані з відкритих джерел
(`uapowerguardkit/outage-data-ua`, `yaroslav2901/OE_OUTAGE_DATA`, `vn-progr/gpv-voe-vinnytsia`, `szheliab/DNIPRO_CEK_PARSER`),
перевіряє структуру і зберігає у `data/`. Перелік джерел: `external_sources.json`.

Формат: `fact.data["<unix півночі>"]["GPVx.y"]["1".."24"]` = `yes/no/first/second/maybe/mfirst/msecond`.
Поля `attention`/`emergency` (оголошення оператора) стоять на початку файлу. Тижневий шаблон `preset` не зберігається.
Картинки графіків тут не зберігаються: їх беруть із репозиторіїв-джерел.
