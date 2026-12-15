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
 * Ctrl+] ends it, Ctrl+T switches the timestamps, Ctrl+E the line mode.
 *
 * NORNFORGE_MONITOR (JSON) has the options: timestamps, lineMode, eol (the bytes Enter
 * sends in line mode), log (a file every line goes to with its time). Every complete
 * line the board sends is also appended to ~/.nornforge/monitors/<pid>.lines (begun
 * afresh past 1 MB), where the IDE's plotter reads it.
 *
 * The IDE's live view asks the board through the monitor: it writes a request as JSON
 * ({ send, prompt, count }) to ~/.nornforge/monitors/<pid>.in; the monitor sends it when
 * no line of the user's is half typed, and keeps the answer out of the terminal until the
 * shell's prompt has come back count times (or two seconds have passed). The answer goes
 * to the lines file like everything else.
 *
 * A dump of nornCore's trace recorder (hal/trace.h: from "NTRACE 1" to "NTRACE END")
 * is also saved whole to options.traces/trace-<date>-<time>.ntrace, where the IDE turns
 * it into a timeline.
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
const TOGGLE_TIME = 0x14;                           // Ctrl+T
const TOGGLE_LINE = 0x05;                           // Ctrl+E
let options = {};
try { options = JSON.parse(process.env.NORNFORGE_MONITOR || '{}'); } catch (e) { /* the defaults */ }
let timestamps = !!options.timestamps;
let lineMode = !!options.lineMode;
const eol = typeof options.eol === 'string' ? options.eol : '\r\n';
let logFd = -1;
let atLineStart = true;                             // of what the terminal shows
let partial = '';                                   // the board's line so far, for the lines file and the log
let typed = '';                                     // line mode: the line being typed
const history = [];
let traceLines = null;                              // a trace dump being received
let historyAt = 0;
let fd = -1;
let input = null;                                   // the port's bytes, read by the event loop: a blocking read would keep the process from ending
let paused = false;
let waitingSaid = false;
const registry = path.join(__dirname, 'monitors');
const entry = path.join(registry, process.pid + '.json');
const linesFile = path.join(registry, process.pid + '.lines');
const requestFile = path.join(registry, process.pid + '.in');
let halfTyped = false;                              // character mode: keys since the last Enter
let pendingRequest = null;
let quiet = null;                                   // { prompt, left, until, seen }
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
    stream.on('data', fromBoard);
    const gone = () => {
        if (input === stream) {
            lost();
        }
    };
    stream.on('error', gone);
    stream.on('end', gone);
    stream.on('close', gone);
}

/** A trace dump, line by line: saved when its END line comes. */
function keepTrace(line) {
    if (!options.traces) {
        return;
    }
    if (/^NTRACE 1 /.test(line)) {
        traceLines = [line];
        return;
    }
    if (!traceLines) {
        return;
    }
    traceLines.push(line);
    if (/^NTRACE END /.test(line)) {
        const d = new Date();
        const two = n => String(n).padStart(2, '0');
        const file = path.join(options.traces, 'trace-' + d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-'
            + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds()) + '.ntrace');
        try {
            fs.mkdirSync(options.traces, { recursive: true });
            fs.writeFileSync(file, traceLines.join('\n') + '\n');
            note('trace of ' + (traceLines.length - 2) + ' events saved: ' + path.basename(file));
        } catch (e) {
            note('the trace could not be saved: ' + e.message);
        }
        traceLines = null;
    } else if (traceLines.length > 70000 || !/^T \d/.test(line)) {
        traceLines = null;                          // not a dump after all, or a broken one
    }
}

function clock() {
    const d = new Date();
    const two = n => String(n).padStart(2, '0');
    return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

/** The board's bytes: to the terminal (with the time at each line's start when asked),
    and line by line to the plotter's file and the log. */
function fromBoard(data) {
    let text = data.toString('latin1');
    if (quiet) {
        // The live view's answer: not shown, only counted to its last prompt.
        quiet.seen += text;
        let at;
        while (quiet.left > 0 && (at = quiet.seen.indexOf(quiet.prompt)) >= 0) {
            quiet.seen = quiet.seen.slice(at + quiet.prompt.length);
            quiet.left--;
        }
        if (quiet.left <= 0 || Date.now() > quiet.until) {
            quiet = null;
        }
        keepLines(text);
        return;
    }
    if (timestamps) {
        let out = '';
        for (const c of text) {
            if (atLineStart && c !== '\n' && c !== '\r') {
                out += '\x1b[2m' + clock() + '\x1b[0m ';
                atLineStart = false;
            }
            out += c;
            if (c === '\n') {
                atLineStart = true;
            }
        }
        process.stdout.write(Buffer.from(out, 'latin1'));
    } else {
        process.stdout.write(data);
        atLineStart = text.endsWith('\n');
    }
    keepLines(text);
}

/** The board's text, line by line, to the plotter's file and the log. */
function keepLines(text) {
    partial += text;
    const lines = partial.split('\n');
    partial = lines.pop();
    if (partial.length > 4096) {
        lines.push(partial);
        partial = '';
    }
    if (lines.length === 0) {
        return;
    }
    const clean = lines.map(l => l.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, ''));
    for (const l of clean) {
        keepTrace(l);
    }
    try {
        let size = 0;
        try { size = fs.statSync(linesFile).size; } catch (e) { /* not there yet */ }
        if (size > 1024 * 1024) {
            fs.writeFileSync(linesFile, '');
        }
        fs.appendFileSync(linesFile, clean.join('\n') + '\n', 'latin1');
    } catch (e) { /* the plotter has nothing, the monitor goes on */ }
    if (logFd >= 0) {
        const stamp = new Date().toISOString();
        try { fs.writeSync(logFd, clean.map(l => stamp + '  ' + l).join('\n') + '\n'); } catch (e) { /* the disk */ }
    }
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
            if (pid === process.pid || !name.endsWith('.json')) {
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
        fs.writeFileSync(entry, JSON.stringify({ port, device: real(port), lines: linesFile }));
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
    try { fs.unlinkSync(linesFile); } catch (e) { /* not there */ }
    try { fs.unlinkSync(requestFile); } catch (e) { /* not there */ }
    if (logFd >= 0) {
        try { fs.closeSync(logFd); } catch (e) { /* closed */ }
    }
    process.stdout.write('\r\n');
    process.exit(0);
}

if (!port) {
    process.stdout.write('usage: serial-monitor.js PORT [BAUD]\r\n');
    process.exit(2);
}
process.stdout.write('\x1b[1mnornForge serial monitor\x1b[0m: ' + port + ', ' + baud + ' baud'
    + (timestamps ? ', timestamps' : '') + (lineMode ? ', line mode' : '') + '. Ctrl+] ends it, Ctrl+T timestamps, Ctrl+E line mode.\r\n');
if (options.log) {
    try {
        fs.mkdirSync(path.dirname(options.log), { recursive: true });
        logFd = fs.openSync(options.log, 'a');
        process.stdout.write('\x1b[2mwriting to ' + options.log + '\x1b[0m\r\n');
    } catch (e) {
        note('the log ' + options.log + ' could not be opened: ' + e.message);
    }
}

/** The live view's request, when the user is not half way through a line. */
function request() {
    let raw = '';
    try {
        raw = fs.readFileSync(requestFile, 'utf8');
        fs.unlinkSync(requestFile);
    } catch (e) {
        return;
    }
    try {
        pendingRequest = JSON.parse(raw);
    } catch (e) {
        return;
    }
    sendRequest();
}

function sendRequest() {
    if (quiet && Date.now() > quiet.until) {
        quiet = null;                               // an answer that never came
    }
    if (!pendingRequest || fd < 0 || paused || halfTyped || (lineMode && typed.length > 0) || quiet) {
        return;
    }
    const r = pendingRequest;
    pendingRequest = null;
    quiet = { prompt: String(r.prompt || ''), left: Number(r.count) || 1, until: Date.now() + 2000, seen: '' };
    if (!quiet.prompt) {
        quiet = null;
    }
    toBoard(Buffer.from(String(r.send || ''), 'utf8'));
}

function toBoard(bytes) {
    if (fd >= 0) {
        try {
            fs.writeSync(fd, bytes);                // a few bytes, the port takes them at once
        } catch (e) {
            /* a write to a port that just went is lost with it */
        }
    }
}

/** Line mode: the line is edited here, Enter sends it with the line ending. */
function lineKeys(chunk) {
    const s = chunk.toString('utf8');
    if (s === '\x1b[A' || s === '\x1b[B') {          // the history
        if (history.length === 0) {
            return;
        }
        historyAt = Math.max(0, Math.min(history.length, historyAt + (s === '\x1b[A' ? -1 : 1)));
        const line = historyAt < history.length ? history[historyAt] : '';
        process.stdout.write('\b \b'.repeat(typed.length) + line);
        typed = line;
        return;
    }
    if (s.startsWith('\x1b')) {
        return;                                     // the other cursor keys: not in a line of this kind
    }
    for (const c of s) {
        if (c === '\r' || c === '\n') {
            process.stdout.write('\r\n');
            atLineStart = true;
            toBoard(Buffer.from(typed + eol, 'utf8'));
            if (typed && history[history.length - 1] !== typed) {
                history.push(typed);
            }
            historyAt = history.length;
            typed = '';
        } else if (c === '\x7f' || c === '\b') {
            if (typed.length > 0) {
                typed = typed.slice(0, -1);
                process.stdout.write('\b \b');
            }
        } else if (c === '\x03' || c === '\x04') {
            toBoard(Buffer.from(c));                // Ctrl+C and Ctrl+D go to the board at once
        } else if (c >= ' ') {
            typed += c;
            process.stdout.write(c);
        }
    }
}
if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
}
process.stdin.on('data', chunk => {
    if (chunk.includes(QUIT)) {
        quit();
    }
    if (chunk.length === 1 && chunk[0] === TOGGLE_TIME) {
        timestamps = !timestamps;
        note('timestamps ' + (timestamps ? 'on' : 'off'));
        atLineStart = true;
        return;
    }
    if (chunk.length === 1 && chunk[0] === TOGGLE_LINE) {
        lineMode = !lineMode;
        typed = '';
        note(lineMode ? 'line mode: type a line, Enter sends it' : 'character mode: every key goes to the board');
        return;
    }
    if (lineMode) {
        lineKeys(chunk);
    } else {
        toBoard(chunk);
        const last = chunk[chunk.length - 1];
        halfTyped = !(last === 0x0d || last === 0x0a || last === 0x03);
    }
    if (!halfTyped && !typed) {
        sendRequest();                              // one that waited for the user's line
    }
});
fs.watchFile(requestFile, { interval: 150 }, () => request());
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
