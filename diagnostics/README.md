# Диагностика NoCEC

Проверь отдельно обнаружение Xbox и состояние входов телевизора. Команды запускай из корня репозитория.

## Проверить обнаружение Xbox

Нужны Node.js LTS и сетевой доступ к Xbox по IPv4 и UDP. Подставь IPv4 консоли и пройди один цикл выключения и включения:

```text
node diagnostics/xbox-smartglass-probe.cjs XBOX_IPV4
```

Для короткой проверки ответа добавь `--once`. Результат зависит от режима питания консоли.

## Собрать отчёт по HDMI

Нужны Bash, авторизованный ADB и команды `awk`, `tr`, `timeout` и `mktemp` с поддержкой шаблона с суффиксом. На macOS подходящие `timeout` и `mktemp` доступны в каталоге `gnubin` пакета GNU Coreutils. [GNU Coreutils через Homebrew](https://formulae.brew.sh/formula/coreutils)

Подставь адрес подключения ADB и следуй подсказкам скрипта:

```bash
bash diagnostics/xbox-hdmi-diag.sh TV_ADB_ADDRESS
```

Отчёт сохраняется в текущей папке. Проверь его перед публикацией. [Как интерпретировать сигналы и проверить профиль](../docs/research.md)
