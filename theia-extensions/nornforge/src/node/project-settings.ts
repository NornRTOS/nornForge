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
 * nornForge: Project Settings on the disk (common/project-settings.ts says what it is).
 ********************************************************************************/

import { FileUri } from '@theia/core/lib/common/file-uri';
import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import { GeneratedFile, generateProject, mainSource } from '../common/generator';
import { secrets } from '../common/module-code';
import { FLAGS, MODULE_CATALOGUE, ProjectOptions, defaultOptions, has, numTasks, withRequirements } from '../common/model';
import {
    MANAGED_FILES, PROJECT_FILE, PROPOSED_DIR, ProjectRecord, ProjectSettings, SUGGESTED_MAIN, SettingsChange, SettingsPlan, recordedOptions
} from '../common/project-settings';
import { makefileMap } from './sdk-modules';

export function sha256(text: string): string {
    return crypto.createHash('sha256').update(text).digest('hex');
}

async function readText(file: string): Promise<string | undefined> {
    try {
        return await fs.readFile(file, 'utf8');
    } catch {
        return undefined;
    }
}

async function readRecord(dir: string): Promise<ProjectRecord | undefined> {
    const text = await readText(path.join(dir, PROJECT_FILE));
    if (text === undefined) {
        return undefined;
    }
    try {
        const record = JSON.parse(text) as ProjectRecord;
        return record && record.options ? record : undefined;
    } catch {
        return undefined;
    }
}

/** Writes the record: the options, and the checksums of the files named (as they are now). */
export async function writeRecord(dir: string, options: ProjectOptions, written: { [path: string]: string }, example?: string): Promise<void> {
    const record: ProjectRecord = { nornforge: 1, options: recordedOptions(options), written, ...(example ? { example } : {}) };
    await fs.outputFile(path.join(dir, PROJECT_FILE), JSON.stringify(record, undefined, 2) + '\n');
}

/** At creation: the record of the files the guide just wrote. */
export async function recordNewProject(dir: string, options: ProjectOptions, files: GeneratedFile[], example?: string): Promise<void> {
    const written: { [path: string]: string } = {};
    for (const f of files) {
        if (MANAGED_FILES.includes(f.path) || f.path === 'src/main.c') {
            written[f.path] = sha256(f.content);
        }
    }
    await writeRecord(dir, options, written, example);
}

/** The guide's choices for a project: recorded, or read back from app.mk and rtos_config.h. */
export async function readProjectSettings(dir: string): Promise<ProjectSettings> {
    const record = await readRecord(dir);
    const appMk = await readText(path.join(dir, 'app.mk')) ?? '';
    const board = /^BOARD\s*\??=\s*(\S+)/m.exec(appMk)?.[1] ?? 'esp32';
    const secretsFile = await readText(path.join(dir, 'include', 'nw_secrets.h')) ?? '';
    const define = (name: string) => new RegExp(`^#define\\s+${name}\\s+"?([^"\\s]*)"?`, 'm').exec(secretsFile)?.[1];
    // The network's name and password, and the HTTP server, are in include/nw_secrets.h.
    const network = (o: ProjectOptions) => ({
        ...o.network,
        ssid: define('NW_SECRET_SSID') ?? '',
        password: define('NW_SECRET_PASSWORD') ?? '',
        serverIp: define('HTTP_SERVER_IP') ?? o.network.serverIp,
        serverPort: Number(define('HTTP_SERVER_PORT')) || o.network.serverPort,
        path: define('HTTP_PATH') ?? o.network.path
    });
    if (record && !record.example) {
        const base = defaultOptions(board);
        const kept: ProjectOptions = { ...base, ...record.options, board };
        kept.network = network({ ...kept, network: { ...base.network, ...record.options.network } });
        return { options: kept, recorded: true };
    }
    const options = defaultOptions(board);
    const makefile = await readText(path.join(dir, 'Makefile')) ?? '';
    options.name = /^#\s*([A-Za-z][\w-]*):/m.exec(appMk)?.[1] ?? /^#\s*([A-Za-z][\w-]*):/m.exec(makefile)?.[1] ?? path.basename(dir);
    // The modules: the fragments app.mk names (comments left out).
    const named = new Set<string>();
    for (const line of appMk.split('\n').filter(l => !l.trim().startsWith('#'))) {
        for (const m of line.matchAll(/modules\/(norn\w+)/g)) {
            named.add(m[1]);
        }
    }
    options.modules = withRequirements(MODULE_CATALOGUE.map(m => m.id).filter(id => named.has(id)));
    // The kernel: the #defines of rtos_config.h.
    const config = await readText(path.join(dir, 'include', 'rtos_config.h')) ?? '';
    const defines: { [name: string]: string } = {};
    for (const m of config.matchAll(/^#define\s+(RTOS_CFG_\w+)\s+(\S+)/gm)) {
        defines[m[1]] = m[2];
    }
    if (defines.RTOS_CFG_TICK_HZ) {
        options.tickHz = parseInt(defines.RTOS_CFG_TICK_HZ, 10) || options.tickHz;
    }
    for (const f of FLAGS) {
        const v = defines[f.id];
        if (v !== undefined && /^\d+u?l?$/i.test(v)) {
            options.flags[f.id] = parseInt(v, 10);
        }
    }
    options.timerTask = 'RTOS_CFG_TIMER_TASK_PRIO' in defines && defines.RTOS_CFG_TIMER_TASK_PRIO !== '0';
    const slots = parseInt(defines.RTOS_CFG_NUM_TASKS ?? '', 10);
    if (slots > 0) {
        options.spareSlots = Math.max(0, slots - numTasks(options));
    }
    options.network = network(options);
    // An example's record has nornForge's own files only: its settings are read back as well.
    return { options, recorded: !!record, example: record?.example };
}

interface Planned {
    plan: SettingsPlan;
    files: { [path: string]: string };
    record?: ProjectRecord;
}

/** What new settings write, file by file; the files of the guide that change are put in .norn/proposed. */
async function makePlan(dir: string, sdkPath: string, options: ProjectOptions): Promise<Planned> {
    const record = await readRecord(dir);
    const before = (await readProjectSettings(dir)).options;
    const generated = generateProject(options, { path: sdkPath, version: '', custom: false }, makefileMap(sdkPath));
    const files: { [path: string]: string } = {};
    for (const f of generated) {
        if (MANAGED_FILES.includes(f.path)) {
            files[f.path] = f.content;
        }
    }
    // A network module taken in: its secrets file, when there is none (never written over).
    if (has(options, 'nornWIFI')) {
        for (const [file, placeholders] of [['include/nw_secrets.h', false], ['include/nw_secrets.example.h', true]] as const) {
            if (!(await fs.pathExists(path.join(dir, file)))) {
                files[file] = secrets(options, placeholders);
            }
        }
        // nornHTTP taken in where nornWIFI was: the server's lines added to the secrets file.
        const own = await readText(path.join(dir, 'include', 'nw_secrets.h'));
        if (own !== undefined && has(options, 'nornHTTP') && !/HTTP_SERVER_IP/.test(own)) {
            const block = secrets(options, false);
            files['include/nw_secrets.h'] = own.replace(/\n?$/, '\n') + block.slice(block.indexOf('\n/* The HTTP server'));
        }
        const ignore = await readText(path.join(dir, '.gitignore')) ?? 'build/\n';
        if (!/^include\/nw_secrets\.h$/m.test(ignore)) {
            files['.gitignore'] = ignore.replace(/\n?$/, '\n') + '# the network\'s password\ninclude/nw_secrets.h\n';
        }
    }
    // No record (a project of before it): a file that is what the guide writes for the
    // settings read back from it was not changed by hand either.
    const unchanged: { [path: string]: string } = {};
    if (!record) {
        for (const f of generateProject(before, { path: sdkPath, version: '', custom: false }, makefileMap(sdkPath))) {
            unchanged[f.path] = sha256(f.content);
        }
    }
    const plan: SettingsPlan = { changes: [] };
    await fs.remove(path.join(dir, PROPOSED_DIR));
    for (const [file, content] of Object.entries(files)) {
        const current = await readText(path.join(dir, file));
        if (current === content) {
            continue;
        }
        let status: SettingsChange['status'];
        if (current === undefined) {
            status = 'new';
        } else if (!MANAGED_FILES.includes(file) || (record ? record.written[file] : unchanged[file]) === sha256(current)) {
            status = 'update';                  // as nornForge wrote it, or a line added (.gitignore)
        } else {
            status = 'edited';
        }
        // Only a file changed by hand is shown as a difference first; the secrets file never is.
        const proposed = path.join(dir, PROPOSED_DIR, file);
        if (status === 'edited') {
            await fs.outputFile(proposed, content);
        }
        plan.changes.push({
            path: file, status, current: FileUri.create(path.join(dir, file)).toString(), proposed: status === 'edited' ? FileUri.create(proposed).toString() : ''
        });
    }
    // The example: src/main.c stays; one that follows the new settings is put beside it.
    const example = mainSource(options);
    const main = await readText(path.join(dir, 'src', 'main.c'));
    if (example !== mainSource(before) && example !== main) {
        plan.suggestion = FileUri.create(path.join(dir, SUGGESTED_MAIN)).toString();
        files[SUGGESTED_MAIN] = example;
    }
    if (numTasks(options) < numTasks(before)) {
        plan.fewerSlots = { before: numTasks(before), after: numTasks(options) };
    }
    return { plan, files, record };
}

export async function planProjectSettings(dir: string, sdkPath: string, options: ProjectOptions): Promise<SettingsPlan> {
    return (await makePlan(dir, sdkPath, options)).plan;
}

/** Writes the new settings, except the files in keep (edited files their owner keeps). */
export async function applyProjectSettings(dir: string, sdkPath: string, options: ProjectOptions, keep: string[]): Promise<void> {
    const { plan, files, record } = await makePlan(dir, sdkPath, options);
    const written: { [path: string]: string } = { ...(record?.written ?? {}) };
    for (const change of plan.changes) {
        if (keep.includes(change.path)) {
            continue;                           // its old checksum stays: asked again next time
        }
        await fs.outputFile(path.join(dir, change.path), files[change.path]);
    }
    for (const file of MANAGED_FILES) {
        if (!keep.includes(file) && files[file] !== undefined) {
            written[file] = sha256(files[file]);
        }
    }
    if (plan.suggestion) {
        await fs.outputFile(path.join(dir, SUGGESTED_MAIN), files[SUGGESTED_MAIN]);
    }
    await fs.remove(path.join(dir, PROPOSED_DIR));
    await writeRecord(dir, options, written, record?.example);
}

/** Settings not written after all: the waiting files go. */
export async function discardProjectSettings(dir: string): Promise<void> {
    await fs.remove(path.join(dir, PROPOSED_DIR));
}
