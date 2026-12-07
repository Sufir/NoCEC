#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Сбор состояния HDMI и причин пробуждения. Отчёт содержит только выбранные поля.
set -u -o pipefail

if [[ $# != 1 || -z "$1" || "$1" == -* ]]; then
    printf 'Запуск: bash xbox-hdmi-diag.sh АДРЕС_ПОДКЛЮЧЕНИЯ_ADB\n' >&2
    exit 1
fi

adb_client=${ADB:-adb}
for tool in "$adb_client" timeout; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        printf 'Для запуска нужны ADB и timeout в PATH. Путь к ADB можно указать через переменную ADB.\n' >&2
        exit 1
    fi
done

target=$1
tv() { timeout 12 "$adb_client" -s "$target" "$@" </dev/null 2>/dev/null | tr -d '\r'; }
connected() { [[ $(tv get-state) == device ]]; }
connect_tv() {
    local attempt
    for attempt in 1 2 3; do
        connected && return 0
        timeout 5 "$adb_client" connect "$target" </dev/null >/dev/null 2>&1 || true
        connected && return 0
    done
    return 1
}

if ! connect_tv; then
    printf 'ТВ недоступен через ADB. Проверь сопряжение и адрес подключения на телевизоре.\n' >&2
    exit 1
fi

report=$(mktemp './nocec-diagnostic-XXXXXX.txt') || exit 1
partial=0
trap 'printf "\nОтчёт: %s\n" "$report"' EXIT

snapshot() {
    local data
    printf '\n[%s]\n' "$1" >>"$report"
    if data=$(tv shell dumpsys -t 5 power); then
        printf '%s\n' "$data" | awk '
            match($0, /mWakefulness=(Awake|Asleep|Dreaming|Dozing)/) {print substr($0,RSTART,RLENGTH)}
            match($0, /mLastSleepReason=(power_button|hdmi|timeout|application)/) {print substr($0,RSTART,RLENGTH)}
            match($0, /mLowPowerStandbyActive=(true|false)/) {print substr($0,RSTART,RLENGTH)}' >>"$report"
    else
        printf 'Состояние питания недоступно.\n' >>"$report"
        partial=1
    fi
    if data=$(tv shell dumpsys -t 5 tv_input); then
        printf '%s\n' "$data" | awk '
            /hdmi_port=[0-9]+/ && match($0, /id=[0-9]+, type=9/) {
                id=substr($0,RSTART,RLENGTH)
                sub(/, type=9/,"",id)
                match($0, /hdmi_port=[0-9]+/)
                line=id " " substr($0,RSTART,RLENGTH)
                if (!seen[line]++) print line
            }
            /\/HW[0-9]+:.*state: [0-2]/ && match($0, /HW[0-9]+/) {
                id=substr($0,RSTART,RLENGTH)
                match($0, /state: [0-2]/)
                print id " " substr($0,RSTART,RLENGTH)
            }' >>"$report"
    else
        printf 'Состояние HDMI-входов недоступно.\n' >>"$report"
        partial=1
    fi
    if data=$(tv shell dumpsys -t 5 hdmi_control); then
        printf '%s\n' "$data" | awk '
            match($0, /mActiveRoutingPath: *0x[[:xdigit:]]{4}/) {print substr($0,RSTART,RLENGTH)}' >>"$report"
    else
        printf 'CEC-маршрут недоступен.\n' >>"$report"
        partial=1
    fi
}

events() {
    local data
    if ! data=$(tv logcat -b main -b system -d -T "$1" -v threadtime); then
        printf 'Журнал этапа недоступен.\n' >>"$report"
        partial=1
        return
    fi
    printf '[События]\n' >>"$report"
    printf '%s\n' "$data" | awk '
        match($0, /WAKE_REASON_[A-Z_]+/) {count[substr($0,RSTART,RLENGTH)]++}
        /IRkeycode=POWER/ {count["IR_POWER"]++}
        {
            line=tolower($0)
            if (line ~ /(hdmi|hdmirx|tvinput|tv_input|tif|hw[0-9]+)/) {
                if (line ~ /hotplug/) count["HDMI_HOTPLUG"]++
                if (line ~ /video[[:space:]_-]*(un)?available|signal|sync/) {
                    if (match(line, /hw[0-9]+/)) count["VIDEO_EVENT_" toupper(substr(line,RSTART,RLENGTH))]++
                    else count["VIDEO_EVENT_PORT_UNKNOWN"]++
                }
                if (line ~ /handlececcommand.*<(active source|text view on|image view on)>/) count["CEC_SOURCE_OR_WAKE"]++
            }
        }
        END {
            for (event in count) {
                print event ": " count[event]
                found=1
            }
            if (!found) print "Подходящих событий нет."
        }' >>"$report"
}

phase() {
    local title=$1 setup=$2 action=$3 answer since
    printf '\n%s\n%s\n' "$title" "$setup"
    printf 'Enter — начать этап, s — пропустить: '
    IFS= read -r answer || exit 2
    printf '\n===== %s =====\n' "$title" >>"$report"
    if [[ "$answer" == [sS] ]]; then
        printf 'Этап пропущен.\n' >>"$report"
        partial=1
        return
    fi

    snapshot 'До действия'
    since=$(tv shell "date '+%m-%d %H:%M:%S.000'") || since=
    printf '%s\n' "$action"
    printf 'Когда устройства закончат включаться, нажми Enter: '
    IFS= read -r answer || exit 2
    if ! connect_tv; then
        printf 'ADB не восстановился.\n' >>"$report"
        partial=1
        return
    fi
    if [[ $since =~ ^[0-9]{2}-[0-9]{2}[[:space:]][0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}$ ]]; then
        events "$since"
    else
        printf 'Не удалось определить начало интервала журнала.\n' >>"$report"
        partial=1
    fi
    snapshot 'После действия'
}

printf 'NoCEC — диагностика HDMI и питания\n' >"$report"
sdk=$(tv shell getprop ro.build.version.sdk) || sdk=
if [[ $sdk =~ ^[0-9]+$ ]]; then printf 'Android API: %s\n' "$sdk" >>"$report"; fi

phase '1. Запуск источника при включённом ТВ' \
    'Оставь ТВ включённым на другом входе. Пропусти этап, если источник посылает ИК-команду питания, которая может погасить ТВ.' \
    'Включи проверяемый источник и не меняй вход вручную.'
phase '2. Запуск источника при выключенном ТВ' \
    'Выключи источник. Если ТВ уже выключился вместе с ним, оставь его выключенным.' \
    'Если экран ещё горит, коротко нажми кнопку питания на пульте ТВ. Затем включи источник.'
phase '3. Включение от CEC' \
    'Выключи оба источника. Оставь телевизор выключенным.' \
    'Включи CEC-устройство его пультом или геймпадом.'
phase '4. Включение пультом телевизора' \
    'Оставь оба источника выключенными. Выключи телевизор.' \
    'Включи телевизор кнопкой питания на его пульте.'

if (( partial )); then
    printf '\nОтчёт частичный. Пропуски отмечены в файле.\n'
    exit 2
fi
printf '\nСбор завершён.\n'
