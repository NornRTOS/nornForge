/* eslint-disable @typescript-eslint/tslint/config */
/********************************************************************************
 * Copyright (C) 2026 Tenforward AB.
 *
 * Licensed under the Apache License, Version 2.0; see the LICENSE file of this
 * extension (theia-extensions/nornforge) or http://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 ********************************************************************************/

/********************************************************************************
 * nornForge: the serial monitor's settings (per project, in its .norn/settings.json)
 * and the plotter's reading of a line.
 ********************************************************************************/

import { PreferenceSchema, PreferenceScope } from '@theia/core/lib/common/preferences';

export const MONITOR_BAUDS = [9600, 19200, 38400, 57600, 74880, 115200, 230400, 460800, 921600];

export const MonitorPreferenceSchema: PreferenceSchema = {
    scope: PreferenceScope.Folder,
    properties: {
        'nornforge.monitor.baud': {
            type: 'number', default: 115200, enum: MONITOR_BAUDS,
            description: 'The serial monitor\'s baud rate. nornRTOS\'s console runs at UART_BAUD_DEFAULT, 115200, unless the application sets another.'
        },
        'nornforge.monitor.timestamps': {
            type: 'boolean', default: false,
            description: 'The time of arrival before every line the board sends (Ctrl+T in the monitor switches it).'
        },
        'nornforge.monitor.lineMode': {
            type: 'boolean', default: false,
            description: 'Line mode: what you type is shown and edited here and sent with Enter (with history on the arrow keys). '
                + 'Off, every key goes to the board as it is typed, as a shell such as nosh wants it (Ctrl+E in the monitor switches it).'
        },
        'nornforge.monitor.lineEnding': {
            type: 'string', default: 'CRLF', enum: ['CR', 'LF', 'CRLF'],
            description: 'What Enter sends in line mode. nosh takes any of them.'
        },
        'nornforge.monitor.log': {
            type: 'boolean', default: false,
            description: 'Write what the board sends, each line with its time, to logs/serial-<date>-<time>.log in the project.'
        }
    }
};

export interface MonitorOptions {
    baud: number;
    timestamps: boolean;
    lineMode: boolean;
    lineEnding: 'CR' | 'LF' | 'CRLF';
    log: boolean;
}

export const DEFAULT_MONITOR_OPTIONS: MonitorOptions = { baud: 115200, timestamps: false, lineMode: false, lineEnding: 'CRLF', log: false };

/** The values of a line for the plotter, or undefined when it is not a line of numbers.
    As the Arduino IDE's plotter reads them: numbers separated by spaces, commas or tabs,
    each with a name or not (`temp:21.5 hum=40`, `1 2 3`). Every word must be one. */
export function plotValues(line: string): { name: string, value: number }[] | undefined {
    const words = line.trim().split(/[\s,;]+/).filter(Boolean);
    if (words.length === 0 || words.length > 8) {
        return undefined;
    }
    const out: { name: string, value: number }[] = [];
    for (let i = 0; i < words.length; i++) {
        const m = /^(?:([A-Za-z_][\w.-]*)[:=])?([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)$/.exec(words[i]);
        if (!m) {
            return undefined;
        }
        out.push({ name: m[1] ?? `value ${i + 1}`, value: Number(m[2]) });
    }
    return out;
}
