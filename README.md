# NoCEC

NoCEC помогает проверить автопереключение HDMI при включении источника. В репозитории есть проверка Xbox по SmartGlass, диагностика HDMI на Android TV и прототип переключения через ADB.

## Выбери проверку

| Что нужно сделать | Утилита | Что понадобится |
| --- | --- | --- |
| Проверить, отвечает ли Xbox по сети при включении и после выключения | `diagnostics/xbox-smartglass-probe.cjs` | Node.js с API `node:readline/promises` и сетевой доступ к Xbox по IPv4 и UDP |
| Проверить автопереключение при запуске Xbox | Тот же скрипт с `--switch-once` | Дополнительно авторизованный сетевой ADB и совместимый профиль HDMI-входа |
| Собрать состояние входов и признаки пробуждения | `diagnostics/xbox-hdmi-diag.sh` | Bash, авторизованный ADB и команды `awk`, `tr`, `timeout`, `mktemp` с поддержкой шаблона с суффиксом |

Утилита Node.js использует встроенные модули. Запускай её с поддерживаемым выпуском LTS в Linux, macOS или Windows. Для Bash-диагностики подходят среды с командами из таблицы. На macOS `timeout` и совместимый `mktemp` можно взять из каталога `gnubin` пакета GNU Coreutils. [Выпуски Node.js](https://nodejs.org/en/about/previous-releases) · [Android SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools) · [GNU Coreutils через Homebrew](https://formulae.brew.sh/formula/coreutils)

## Быстрый старт

Команды выполняй из корня репозитория.

1. **Начни с Xbox.** Укажи его IPv4-адрес вместо `XBOX_IPV4` и пройди один цикл выключения и включения.

   ```text
   node diagnostics/xbox-smartglass-probe.cjs XBOX_IPV4
   ```

2. **Для автопереключения подключи ADB к телевизору.** Проверь статус `device` в выводе `adb devices`. Вместо `TV_ADB_ADDRESS` подставь адрес подключения к телевизору в формате `IPv4:порт`. Если используешь беспроводную отладку с кодом, возьми именно порт подключения с основного экрана настроек. При необходимости укажи имя или путь к ADB в переменной окружения `ADB`. [Подключение по ADB](https://developer.android.com/tools/adb)

   ```text
   node diagnostics/xbox-smartglass-probe.cjs XBOX_IPV4 --switch-once TV_ADB_ADDRESS
   ```

   Выключи Xbox и дождись сообщения «Жду включения». Затем включи Xbox. После обнаружения запуска скрипт проверит переключение и завершится. Для непрерывного наблюдения используй `--switch`.

3. **Для диагностики ТВ запусти Bash-скрипт.** Он снимет состояние входов до и после выбранных действий и сохранит отчёт в текущей папке.

   ```bash
   bash diagnostics/xbox-hdmi-diag.sh TV_ADB_ADDRESS
   ```

По умолчанию прототип использует профиль HDMI1 для TCL. Для другого входа или прошивки задай `TV_INPUT_ID` и `TV_HDMI_PORT`. Полный цикл проверен на связке Xbox One и TCL с Google TV. Совместимость с другими телевизорами зависит от обработки запроса HDMI и возможности подтвердить маршрут. [Как проверить профиль телевизора](docs/research.md#профиль-переключения)
