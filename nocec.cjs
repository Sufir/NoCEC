#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
'use strict';

const dgram = require('node:dgram');
const { execFile } = require('node:child_process');
const { isIPv4 } = require('node:net');
const { basename } = require('node:path');
const readline = require('node:readline/promises');
const { setTimeout: wait } = require('node:timers/promises');
const { promisify } = require('node:util');

const discoveryPort = 5050;
const discoveryRequest = Buffer.from('dd00000a000000000000000800000002', 'hex');
const [address, option, tv, ...extra] = process.argv.slice(2);
const tvAddress = tv?.match(/^([\d.]+):(\d{1,5})$/);
const validTv = tvAddress && isIPv4(tvAddress[1]) && Number(tvAddress[2]) > 0 && Number(tvAddress[2]) <= 65535;
const switching = option === '--switch' || option === '--switch-once';
const inputId = process.env.TV_INPUT_ID || 'com.tcl.tvinput/.TvPassThroughService/HW15';
const hdmiPort = Number(process.env.TV_HDMI_PORT || 1);
if (!isIPv4(address ?? '') || extra.length ||
    (switching ? !validTv : tv || (option && option !== '--once'))) {
    console.error(`Запуск: node ${basename(process.argv[1])} IP_XBOX [--switch IP_ТВ:порт | --switch-once IP_ТВ:порт | --once]`);
    process.exit(1);
}
if (switching && (!/^[\w.$]+\/[\w.$]+\/[\w.-]+$/.test(inputId) ||
    !Number.isInteger(hdmiPort) || hdmiPort < 1 || hdmiPort > 15)) {
    console.error('Укажи корректные TV_INPUT_ID и TV_HDMI_PORT.');
    process.exit(1);
}

async function* samplePower() {
    const socket = dgram.createSocket('udp4');
    let responseSeen = false;
    let socketError;

    socket.on('error', (error) => { socketError = error; });
    socket.on('message', (packet, sender) => {
        if (sender.address === address && packet.length >= 12 &&
            packet.readUInt16BE(0) === 0xdd01 && packet.readUInt16BE(2) <= packet.length - 6) {
            responseSeen = true;
        }
    });

    try {
        while (true) {
            responseSeen = false;
            await new Promise((resolve, reject) => {
                socket.send(discoveryRequest, discoveryPort, address, (error) => {
                    if (error) reject(error);
                    else resolve();
                });
            });
            await wait(1000);
            if (socketError) throw socketError;
            yield responseSeen;
        }
    } finally {
        socket.close();
    }
}

async function observe(seconds, stopAfterResponses = Infinity) {
    const samples = [];
    let responses = 0;
    for await (const response of samplePower()) {
        samples.push(response);
        if (response) responses++;
        if (samples.length >= seconds || responses >= stopAfterResponses) break;
    }
    return samples;
}

async function switchTv() {
    const adb = promisify(execFile);
    const client = process.env.ADB || 'adb';
    const options = { timeout: 3500 };
    const deadline = Date.now() + 20000;
    const uri = 'content://android.media.tv/passthrough/' + encodeURIComponent(inputId);
    const expectedRoute = '0x' + (hdmiPort * 4096).toString(16);
    const shell = (...args) => adb(client, ['-s', tv, 'shell', ...args], options);
    let awake = false;

    while (Date.now() < deadline) {
        try {
            const power = await shell('dumpsys', '-t', '2', 'power');
            awake = /mWakefulness=Awake\b/.test(power.stdout);
            if (awake) break;
        } catch {
            await adb(client, ['connect', tv], options).catch(() => {});
        }
        await wait(1000);
    }
    if (!awake) throw new Error('TCL не сообщил, что проснулся. Проверь, включился ли экран и доступен ли ADB.');
    await wait(2000);

    let route;
    for (let attempt = 1; attempt <= 2; attempt++) {
        const result = await shell(
            'am', 'start', '-a', 'android.intent.action.VIEW',
            '-t', 'vnd.android.cursor.item/channel', '-d', uri,
        );
        const output = [result.stdout, result.stderr].join('\n').trim();
        if (/\b(error|exception)\b/i.test(output)) throw new Error('Android не принял команду выбора входа.');

        let confirmations = 0;
        for (let check = 0; check < 4; check++) {
            await wait(1000);
            const state = await shell('dumpsys', '-t', '2', 'hdmi_control');
            route = state.stdout.match(/mActiveRoutingPath:\s*(0x[0-9a-f]+)/i)?.[1].toLowerCase();
            confirmations = route === expectedRoute ? confirmations + 1 : 0;
            if (confirmations === 2) {
                console.log(`Подтверждено: TCL выбрал HDMI${hdmiPort}.`);
                return;
            }
        }
    }
    throw new Error(`TCL не подтвердил HDMI${hdmiPort}. Последний маршрут: ${route ?? 'не получен'}.`);
}

function safeError(error) {
    // Системные ошибки могут содержать адрес назначения и путь к исполняемому файлу.
    if (error.code || error.killed) {
        return 'Команда ADB или запрос SmartGlass завершились ошибкой. Проверь доступность устройств и ADB.';
    }
    return error.message;
}

async function watchXbox() {
    console.log('Когда Xbox выключен, жду 8 секунд без ответов. Для остановки нажми Ctrl+C.');
    let silent = 0;
    let armed = false;
    const recent = [];

    for await (const response of samplePower()) {
        if (!armed) {
            silent = response ? 0 : silent + 1;
            if (silent >= 8) {
                armed = true;
                recent.length = 0;
                console.log('Ответов Xbox нет. Жду включения.');
            }
            continue;
        }

        recent.push(response);
        if (recent.length > 5) recent.shift();
        if (recent.filter(Boolean).length < 3) continue;

        silent = 0;
        armed = false;
        console.log(`Xbox ответил трижды. Жду готовности TCL и проверю переключение на HDMI${hdmiPort}.`);
        try {
            await switchTv();
        } catch (error) {
            console.error(`Переключение не подтверждено. ${safeError(error)}`);
            if (option === '--switch-once') process.exitCode = 2;
        }
        if (option === '--switch-once') return;
        console.log('Жду следующего выключения и запуска Xbox.');
    }
}

function show(label, samples) {
    const answers = samples.filter(Boolean).length;
    const last = samples.lastIndexOf(true) + 1;
    const first = samples.indexOf(true) + 1;
    console.log(`${label} — ${answers} из ${samples.length} опросов с ответом. ` +
        (answers ? `Первый ответ на ${first}-й секунде, последний на ${last}-й.` : 'Ответов нет.'));
}

async function main() {
    if (switching) {
        await watchXbox();
        return;
    }
    if (option === '--once') {
        const samples = await observe(4, 1);
        show('SmartGlass', samples);
        if (!samples.some(Boolean)) process.exitCode = 2;
        return;
    }

    const input = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
        console.log('Xbox не нужно отключать от розетки или менять его режим питания. ТВ может оставаться на любом входе.');
        await input.question('1. Включи Xbox и дождись главного экрана. Нажми Enter. ');
        const before = await observe(5);
        show('Xbox включён', before);
        if (before.filter(Boolean).length < 3) {
            console.log('Ответов во включённом состоянии недостаточно. Дальше выключать Xbox не нужно.');
            process.exitCode = 2;
            return;
        }

        await input.question('2. Выключи Xbox обычным способом. Когда погаснет кнопка питания Xbox, нажми Enter. ');
        console.log('Проверяю ответы выключенного Xbox 25 секунд.');
        const off = await observe(25);
        show('После выключения', off);

        await input.question('3. Включи Xbox геймпадом и сразу нажми Enter. ');
        console.log('Жду ответы от Xbox до 45 секунд.');
        const after = await observe(45, 3);
        show('После повторного запуска', after);

        if (off.slice(-5).some(Boolean)) {
            console.log('В этом режиме Xbox продолжал отвечать после выключения. Для быстрого переключения одного ответа SmartGlass недостаточно.');
        } else if (after.filter(Boolean).length >= 3) {
            console.log('В этом цикле ответы исчезли после выключения и вернулись при запуске. SmartGlass подходит для проверки в прототипе.');
        } else {
            console.log('Устойчивого ответа после повторного запуска нет. Триггер пока не подтверждён.');
            process.exitCode = 2;
        }
    } finally {
        input.close();
    }
}

main().catch((error) => {
    console.error(`Ошибка проверки: ${safeError(error)}`);
    process.exitCode = 1;
});
