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
 * nornForge backend: the tools of common/tools.ts, found or installed.
 *   ~/.nornforge/tools/<id>-<version>/   what nornForge installed
 *   ~/.nornforge/tools.mk                the variables a project's Makefile reads
 * An archive is checked against its sha256 before it is unpacked, and unpacked into a
 * folder of its own that takes the final name only when the tool's program is in it.
 ********************************************************************************/

import { execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import { TOOLS, ToolSpec, ToolState } from '../common/tools';

export const TOOLS_DIR = path.join(os.homedir(), '.nornforge', 'tools');
export const TOOLS_MK = path.join(os.homedir(), '.nornforge', 'tools.mk');

const expand = (p: string) => p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;

export function toolDir(t: ToolSpec): string {
    return path.join(TOOLS_DIR, `${t.id}-${t.version.replace(/[^A-Za-z0-9._-]+/g, '_')}`);
}

function run(cmd: string, args: string[], cwd?: string): Promise<{ ok: boolean, out: string }> {
    return new Promise(resolve => execFile(cmd, args, { cwd, maxBuffer: 16 * 1024 * 1024 },
        (error, stdout, stderr) => resolve({ ok: !error, out: (stdout + stderr).trim() })));
}

async function onPath(program: string): Promise<string> {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
        const candidate = path.join(dir, program);
        if (await fs.pathExists(candidate)) {
            return candidate;
        }
    }
    return '';
}

export async function toolState(t: ToolSpec): Promise<ToolState> {
    const state: ToolState = { id: t.id, label: t.label, version: t.version, kind: t.kind, found: '', apt: t.apt, megabytes: t.megabytes };
    if (t.kind === 'system') {
        state.found = await onPath(t.check);
        // avr-gcc without avr-libc compiles nothing of ours: the headers are part of it.
        if (state.found && t.id === 'avr-gcc' && !(await fs.pathExists('/usr/lib/avr/include/avr/io.h'))) {
            state.found = '';
        }
        return state;
    }
    for (const dir of [toolDir(t), ...(t.sdkDefault ? [expand(t.sdkDefault)] : [])]) {
        if (await fs.pathExists(path.join(dir, t.check))) {
            state.found = dir;
            break;
        }
    }
    return state;
}

function download(url: string, file: string, redirects = 8): Promise<string> {
    return new Promise((resolve, reject) => {
        https.get(url, { headers: { 'User-Agent': 'nornForge' } }, res => {
            const status = res.statusCode ?? 0;
            if (status >= 300 && status < 400 && res.headers.location && redirects > 0) {
                res.resume();
                download(new URL(res.headers.location, url).toString(), file, redirects - 1).then(resolve, reject);
                return;
            }
            if (status !== 200) {
                res.resume();
                reject(new Error(`${url}: HTTP ${status}`));
                return;
            }
            const hash = crypto.createHash('sha256');
            const out = fs.createWriteStream(file);
            res.on('data', chunk => hash.update(chunk));
            res.pipe(out);
            out.on('finish', () => resolve(hash.digest('hex')));
            out.on('error', reject);
            res.on('error', reject);
        }).on('error', reject);
    });
}

/** Installs one tool of kind download or venv; a system package is the user's (apt). */
export async function installTool(t: ToolSpec): Promise<void> {
    const dest = toolDir(t);
    await fs.ensureDir(TOOLS_DIR);
    if (t.kind === 'download') {
        const partial = dest + '.partial';
        const archive = path.join(TOOLS_DIR, `.${t.id}.download`);
        await fs.remove(partial);
        try {
            const sha = await download(t.url!, archive);
            if (t.sha256 && sha !== t.sha256) {
                throw new Error(`${t.label}: the download's sha256 is ${sha}, not ${t.sha256}; nothing was installed`);
            }
            await fs.ensureDir(partial);
            const untar = await run('tar', ['-xf', archive, '-C', partial, '--strip-components=1']);     // xz or gzip: tar tells
            if (!untar.ok) {
                throw new Error(`${t.label}: unpacking failed: ${untar.out.split('\n').slice(-2).join(' ')}`);
            }
            if (!(await fs.pathExists(path.join(partial, t.check)))) {
                throw new Error(`${t.label}: ${t.check} is not in the archive`);
            }
            await fs.remove(dest);
            await fs.move(partial, dest);
        } finally {
            await fs.remove(archive);
            await fs.remove(partial);
        }
    } else if (t.kind === 'venv') {
        await fs.remove(dest);
        const python = await onPath('python3');
        if (!python) {
            throw new Error('python3 is not installed (Debian, Ubuntu: sudo apt install python3 python3-venv)');
        }
        const venv = await run(python, ['-m', 'venv', dest]);
        if (!venv.ok) {
            await fs.remove(dest);
            throw new Error(`a Python venv could not be made (sudo apt install python3-venv): ${venv.out.split('\n').slice(-1)[0]}`);
        }
        const pip = await run(path.join(dest, 'bin', 'python'), ['-m', 'pip', 'install', '--disable-pip-version-check', ...t.pip!]);
        if (!pip.ok) {
            await fs.remove(dest);
            throw new Error(`pip install ${t.pip!.join(' ')} failed: ${pip.out.split('\n').slice(-2).join(' ')}`);
        }
    }
    await writeToolsMk();
}

/** ~/.nornforge/tools.mk: the variables of the tools nornForge installed. A tool found in
    the SDK's default place needs no line: the SDK finds it there itself. */
/** The Trace Compass server's program: the trace server manager starts what
    TRACE_SERVER_PATH names (set at the backend's start when nornForge installed it). */
export function traceServerPath(): string {
    const spec = TOOLS.find(t => t.id === 'trace-server')!;
    return path.join(toolDir(spec), spec.check);
}

export async function writeToolsMk(): Promise<void> {
    const lines = [
        '# Written by nornForge: the tools it installed in ~/.nornforge/tools. A nornForge',
        '# project\'s Makefile reads this file; exported, the variables reach the SDK\'s',
        '# makefiles (nornCore port/<arch>/arch.mk), whose defaults they replace.'
    ];
    for (const t of TOOLS) {
        if (t.makeVar && await fs.pathExists(path.join(toolDir(t), t.check))) {
            lines.push(`export ${t.makeVar.name} := ${path.join(toolDir(t), t.makeVar.value)}`.replace(/\/$/, ''));
        }
    }
    await fs.outputFile(TOOLS_MK, lines.join('\n') + '\n');
}

export async function toolStates(ids?: string[]): Promise<ToolState[]> {
    return Promise.all(TOOLS.filter(t => !ids || ids.includes(t.id)).map(toolState));
}
