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
 * nornForge backend: debugging in the emulator, without a board (plan step 4a).
 *
 * The project is built for the debugger (make DEBUG=1: -Og -g3 in build/debug), and its
 * `make -n sim` says how the SDK runs it: QEMU for the ESP32 (nornCore's qemu_run.py, the
 * image and the flash code image at their offsets), simavr for the AVR. The emulator is
 * started with its GDB stub waiting, by the GDB extension (cdt-gdb-vscode, type
 * gdbtarget), which then connects the board's GDB: Espressif's for the ESP32 (one of
 * nornForge's tools), avr-gdb for the AVR. The board's console comes in the Debug
 * Console, as the emulator's output.
 ********************************************************************************/

import { execFile } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { TOOLS } from '../common/tools';
import * as net from 'net';
import { toolDir, toolState } from './tool-installer';

/**
 * QEMU for the ESP32 with GDB's stub waiting, as a program of its own for the GDB
 * extension to start: node qemu-gdb.js QEMU_DIR MACHINE IMAGE@OFFSET [FILE@OFFSET ...]
 * It writes the 4 MB flash as nornCore's qemu_run.py does, takes a free port, says it on
 * stdout (the extension waits for that line) and runs QEMU with the board's serial port on
 * stdout. The flash file goes when QEMU ends.
 */
export const QEMU_GDB_SCRIPT = String.raw`'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const { spawn } = require('child_process');
const [qemuDir, machine, ...parts] = process.argv.slice(2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nornforge-qemu-'));
const flash = path.join(dir, 'flash.bin');
const data = Buffer.alloc(4 * 1024 * 1024, 0xff);
for (const part of parts) {
    const at = part.lastIndexOf('@');
    fs.readFileSync(part.slice(0, at)).copy(data, parseInt(part.slice(at + 1), 0));
}
fs.writeFileSync(flash, data);
const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const port = probe.address().port;
    probe.close(() => {
        const qemu = spawn(path.join(qemuDir, 'bin', 'qemu-system-xtensa'),
            ['-M', machine, '-display', 'none', '-monitor', 'none', '-serial', 'stdio',
             '-drive', 'file=' + flash + ',if=mtd,format=raw', '-gdb', 'tcp:127.0.0.1:' + port, '-S'],
            { stdio: ['ignore', 'inherit', 'inherit'] });
        console.log('nornForge: QEMU (' + machine + ') waits for GDB on port ' + port);
        const end = () => { try { qemu.kill(); } catch (e) { /* gone */ } };
        process.on('SIGTERM', end);
        process.on('SIGINT', end);
        qemu.on('exit', code => { fs.rmSync(dir, { recursive: true, force: true }); process.exit(code ?? 0); });
    });
});
`;

function run(cmd: string, args: string[], cwd: string): Promise<{ ok: boolean, out: string }> {
    return new Promise(resolve => execFile(cmd, args, { cwd, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, MAKEFLAGS: '', MAKELEVEL: '' } },
        (error, stdout, stderr) => resolve({ ok: !error, out: stdout + stderr })));
}

async function which(program: string): Promise<string> {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
        if (await fs.pathExists(path.join(dir, program))) {
            return path.join(dir, program);
        }
    }
    return '';
}

/** The launch configuration for the GDB extension, or why there is none. */
function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const probe = net.createServer().listen(0, '127.0.0.1', () => {
            const port = (probe.address() as net.AddressInfo).port;
            probe.close(() => resolve(port));
        }).on('error', reject);
    });
}

/** @param board the board to build and run for (a test bench standing in), or the project's own. */
export async function emulatorDebugConfiguration(projectDir: string, name: string, board?: string): Promise<{ configuration?: object, problem?: string }> {
    const dry = await run('make', ['-s', '-n', 'sim', 'DEBUG=1', ...(board ? [`BOARD=${board}`] : [])], projectDir);
    const lines = dry.out.split('\n');
    const qemuLine = lines.find(l => /qemu_run\.py/.test(l));
    const avrLine = lines.find(l => /^\s*simavr\s/.test(l));
    const armLine = lines.find(l => /qemu-system-arm\s/.test(l));

    if (qemuLine) {
        const words = qemuLine.trim().split(/\s+/);
        const qemuDir = (words.find(w => w.startsWith('QEMU_ESP=')) ?? '').slice('QEMU_ESP='.length);
        // An SDK of before the ESP32-S3 gives no -M: an ESP32 then.
        const script = words.findIndex(w => w.endsWith('qemu_run.py'));
        const hasMachine = words[script + 1] === '-M';
        const machine = hasMachine ? words[script + 2] : 'esp32';
        const image = words[script + (hasMachine ? 3 : 1)];
        const extras = words.slice(script + 1).filter(w => /@0x[0-9a-fA-F]+$/.test(w));
        const imageOffset = machine === 'esp32s3' ? '0x0' : '0x1000';
        const gdbTool = TOOLS.find(t => t.id === 'xtensa-gdb')!;
        const gdb = path.join(toolDir(gdbTool), gdbTool.check);
        if (!qemuDir || !image) {
            return { problem: 'the SDK\'s make sim did not say how it runs QEMU' };
        }
        if (!(await fs.pathExists(gdb))) {
            return { problem: 'GDB for the ESP32 is not installed (nornForge: Install Tools...)' };
        }
        const launcher = path.join(os.homedir(), '.nornforge', 'qemu-gdb.js');
        await fs.outputFile(launcher, QEMU_GDB_SCRIPT);
        return {
            configuration: {
                type: 'gdbtarget', request: 'launch', name,
                program: image.replace(/\.bin$/, '.elf'),
                gdb,
                cwd: projectDir,
                initCommands: ['set remotetimeout 10'],
                target: {
                    server: process.execPath,
                    serverParameters: [launcher, qemuDir, machine, `${image}@${imageOffset}`, ...extras],
                    environment: { ELECTRON_RUN_AS_NODE: '1' },
                    serverPortRegExp: 'waits for GDB on port (\\d+)',
                    automaticallyKillServer: true
                }
            }
        };
    }
    if (avrLine) {
        const words = avrLine.trim().split(/\s+/);
        const elf = words[words.length - 1];
        const gdb = await which('avr-gdb');
        if (!gdb) {
            return { problem: 'avr-gdb is not installed (sudo apt install gdb-avr)' };
        }
        return {
            configuration: {
                type: 'gdbtarget', request: 'launch', name,
                program: elf,
                gdb,
                cwd: projectDir,
                target: {
                    server: words[0],
                    serverParameters: [...words.slice(1, -1), '-g', elf],
                    // simavr's stub is always on 1234, and its "listening on port" line sits in
                    // C's buffer while the output is a pipe: the port given, a moment's wait.
                    port: '1234',
                    serverStartupDelay: 700,
                    automaticallyKillServer: true
                }
            }
        };
    }
    if (armLine) {
        // timeout --foreground N <qemu-system-arm> -M <machine> -cpu <cpu> -nographic -kernel <elf> ; true
        const words = armLine.replace(/;\s*true\s*$/, '').trim().split(/\s+/);
        const start = words.findIndex(w => /qemu-system-arm$/.test(w));
        const qemu = words.slice(start);
        const elf = qemu[qemu.length - 1];
        const armTool = TOOLS.find(t => t.id === 'arm-gnu')!;
        const arm = (await toolState(armTool)).found;
        const gdb = arm ? path.join(arm, 'bin', 'arm-none-eabi-gdb') : '';
        if (!gdb || !(await fs.pathExists(gdb))) {
            return { problem: 'the Arm GNU Toolchain\'s GDB is not there (nornForge: Install Tools...)' };
        }
        const qemuThere = qemu[0].includes('/') ? await fs.pathExists(qemu[0]) : !!(await which(qemu[0]));
        if (!qemuThere) {
            return { problem: 'qemu-system-arm is not installed (sudo apt install qemu-system-arm)' };
        }
        const port = await freePort();
        return {
            configuration: {
                type: 'gdbtarget', request: 'launch', name,
                program: elf,
                gdb,
                cwd: projectDir,
                target: {
                    server: qemu[0],
                    serverParameters: [...qemu.slice(1), '-S', '-gdb', `tcp:127.0.0.1:${port}`],
                    port: String(port),
                    serverStartupDelay: 700,
                    automaticallyKillServer: true
                }
            }
        };
    }
    return { problem: 'this board has no emulator to debug in; debugging on the board comes later (nornForge plan step 4b)' };
}
