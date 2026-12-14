/* eslint-disable @typescript-eslint/tslint/config */
/********************************************************************************
 * Copyright (C) 2026 Tenforward AB.
 *
 * Licensed under the Apache License, Version 2.0; see the LICENSE file of this
 * extension (theia-extensions/nornforge) or http://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 ********************************************************************************/
/**
 * The serial monitor, a plain Node program with no modules of its own, written to
 * ~/.nornforge/serial-monitor.js and run in a terminal of the IDE:
 *     node serial-monitor.js PORT BAUD
 * The port is set up with stty (Linux, macOS). Keys go to the board as they are typed,
 * the board's bytes come straight to the terminal. When the port goes away (the board
 * restarts, a USB console enumerates afresh, a cable) it waits and opens it again.
 * Ctrl+] ends it.
 *
 * Every monitor puts its process id in ~/.nornforge/monitors. The IDE pauses them all
 * with SIGUSR1 before it writes to a board (two programs on one port lose bytes to each
 * other, and the upload fails) and lets them go on with SIGUSR2; a new monitor on a port
 * ends the one that had it (SIGTERM).
 */
export const SERIAL_MONITOR_SCRIPT = String.raw`'use strict';
const fs = require('fs');
const { execFileSync } = require('child_process');
const tty = require('tty');
const path = require('path');

const port = process.argv[2];
const baud = process.argv[3] || '115200';
const QUIT = 0x1d;                                  // Ctrl+]
let fd = -1;
let input = null;                                   // the port's bytes, read by the event loop: a blocking read would keep the process from ending
let paused = false;
let waitingSaid = false;
const registry = path.join(__dirname, 'monitors');
const entry = path.join(registry, process.pid + '.json');
let problemSaid = '';

const note = text => process.stdout.write('\r\n\x1b[2m[' + text + ']\x1b[0m\r\n');

function open() {
    try {
        // 8N1 at the rate, no translation of any byte, no modem lines (an open must not wait for a carrier).
        execFileSync('stty', [process.platform === 'darwin' ? '-f' : '-F', port, baud, 'raw', '-echo', 'cs8', '-parenb', '-cstopb', 'clocal', '-crtscts'],
            { stdio: ['ignore', 'ignore', 'pipe'] });
        fd = fs.openSync(port, fs.constants.O_RDWR | fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK);
    } catch (e) {
        fd = -1;
        const text = String(e.stderr || e.message || e);
        if (/EACCES|Permission denied/i.test(text) && problemSaid !== 'access') {
            problemSaid = 'access';
            note('no access to ' + port + ': on Linux, add yourself to the group of the port (ls -l ' + port + ', often dialout) and log in again');
        } else if (/EBUSY|busy/i.test(text) && problemSaid !== 'busy') {
            problemSaid = 'busy';
            note(port + ' is in use by another program');
        }
        return false;
    }
    problemSaid = '';
    waitingSaid = false;
    note('connected to ' + port + ' at ' + baud + ' baud');
    read();
    return true;
}

function read() {
    const stream = new tty.ReadStream(fd);
    input = stream;
    stream.on('data', data => process.stdout.write(data));
    const gone = () => {
        if (input === stream) {
            lost();
        }
    };
    stream.on('error', gone);
    stream.on('end', gone);
    stream.on('close', gone);
}

function closePort() {
    const stream = input;
    input = null;
    if (stream) {
        stream.destroy();                           // closes the descriptor too
    } else if (fd >= 0) {
        try { fs.closeSync(fd); } catch (e) { /* gone already */ }
    }
    fd = -1;
}

function real(p) {
    try { return fs.realpathSync(p); } catch (e) { return p; }
}

function register() {
    try {
        fs.mkdirSync(registry, { recursive: true });
        for (const name of fs.readdirSync(registry)) {
            const pid = parseInt(name, 10);
            if (pid === process.pid) {
                continue;
            }
            try {
                const other = JSON.parse(fs.readFileSync(path.join(registry, name), 'utf8'));
                if (other.port === port || other.device === real(port)) {
                    process.kill(pid, 'SIGTERM');
                    note('another monitor had ' + port + ': it is closed');
                }
            } catch (e) { /* gone, or not ours to end */ }
        }
        fs.writeFileSync(entry, JSON.stringify({ port, device: real(port) }));
    } catch (e) { /* the IDE cannot pause this one for an upload, the rest works */ }
}

function lost() {
    closePort();
    if (paused) {
        return;
    }
    if (!waitingSaid) {
        waitingSaid = true;
        note(port + ' went away: waiting for it to come back');
    }
    setTimeout(retry, 300);
}

function retry() {
    if (paused || fd >= 0) {
        return;
    }
    if (!fs.existsSync(port) || !open()) {
        setTimeout(retry, 300);
    }
}

function quit() {
    closePort();
    try { fs.unlinkSync(entry); } catch (e) { /* not there */ }
    process.stdout.write('\r\n');
    process.exit(0);
}

if (!port) {
    process.stdout.write('usage: serial-monitor.js PORT [BAUD]\r\n');
    process.exit(2);
}
process.stdout.write('\x1b[1mnornForge serial monitor\x1b[0m: ' + port + ', ' + baud + ' baud. Ctrl+] ends it.\r\n');
if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
}
process.stdin.on('data', chunk => {
    if (chunk.includes(QUIT)) {
        quit();
    }
    if (fd >= 0) {
        try {
            fs.writeSync(fd, chunk);                // keys: a few bytes, the port takes them at once
        } catch (e) {
            /* a write to a port that just went is lost with it */
        }
    }
});
process.on('SIGUSR1', () => {
    if (!paused) {
        paused = true;
        closePort();
        note('paused: the board is being written to');
    }
});
process.on('SIGUSR2', () => {
    if (paused) {
        paused = false;
        waitingSaid = false;
        retry();
    }
});
process.on('SIGTERM', quit);
process.on('SIGHUP', quit);
register();
if (!fs.existsSync(port)) {
    waitingSaid = true;
    note(port + ' is not there: waiting for it');
}
retry();
`;
