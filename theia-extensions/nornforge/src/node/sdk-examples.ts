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
 * nornForge: the SDK's examples read, and one copied to a project: *.c to src/, *.h to
 * include/, its app.mk with the board chosen and include/ on the include path, and
 * nornForge's Makefile, tasks and settings around it.
 ********************************************************************************/

import * as fs from 'fs-extra';
import { promises as fsp } from 'fs';
import * as path from 'path';
import { ExampleInfo } from '../common/examples';
import { SdkPin, makefile, settingsJson, tasksJson } from '../common/generator';
import { defaultOptions } from '../common/model';
import { recordNewProject } from './project-settings';

/** The module of a MODULES line or a *_DIR line, as the folder in modules/. */
function modulesOf(appMk: string): string[] {
    const named = new Set<string>();
    for (const line of appMk.split('\n').filter(l => !l.trim().startsWith('#'))) {
        for (const m of line.matchAll(/modules\/(norn\w+)/g)) {
            named.add(m[1]);
        }
    }
    return [...named];
}

function summaryOf(appMk: string): string {
    const lines: string[] = [];
    for (const line of appMk.split('\n')) {
        const m = /^#\s?(.*)$/.exec(line);
        if (!m) {
            break;
        }
        // The lines about building from the SDK's own folder do not apply to the project.
        const cut = /(Run from|From) the nornRTOS (directory|repository)|^\s*make /.exec(m[1]);
        if (cut) {
            lines.push(m[1].slice(0, cut.index).trim());
            break;
        }
        lines.push(m[1].trim());
    }
    const text = lines.join(' ').replace(/\s+/g, ' ').replace(/[,:;]\s*$/, '.').trim();
    // Two sentences at most: the dialog's cards are a list, the rest is in the example.
    return text.split(/(?<=\.)\s+(?=[A-Z])/).slice(0, 2).join(' ');
}

export async function listExamples(sdkPath: string, missing: string[]): Promise<ExampleInfo[]> {
    const dir = path.join(sdkPath, 'examples');
    const out: ExampleInfo[] = [];
    for (const id of (await fs.readdir(dir).catch(() => [] as string[])).sort()) {
        const appMk = await fs.readFile(path.join(dir, id, 'app.mk'), 'utf8').catch(() => undefined);
        if (appMk === undefined) {
            continue;
        }
        const only = /^ONLY_BOARDS\s*=\s*(.+)$/m.exec(appMk)?.[1].trim().split(/\s+/);
        const modules = modulesOf(appMk);
        out.push({
            id,
            summary: summaryOf(appMk),
            defaultBoard: /^BOARD\s*\??=\s*(\S+)/m.exec(appMk)?.[1] ?? 'esp32',
            boards: only,
            modules,
            missing: modules.filter(m => missing.includes(m) || !fs.existsSync(path.join(sdkPath, 'modules', m))),
            boardOnly: /^(NW_BOARD_ONLY|NO_QEMU)\s*=\s*1/m.test(appMk),
            secrets: await fs.pathExists(path.join(dir, id, 'nw_secrets.example.h'))
        });
    }
    return out;
}

/** The example's app.mk for the project: the board chosen, include/ on the include path,
    and OTA=1 where the example is built that way. */
function projectAppMk(appMk: string, id: string, board: string): string {
    const lines = appMk.split('\n');
    const at = lines.findIndex(l => /^BOARD\s*\??=/.test(l));
    const added = [
        '',
        '# nornForge: the example\'s headers are in include/ (rtos_config.h among them); a module\'s',
        '# configuration header (nn_config.h, http_config.h, ...) stays in src/, where the module looks.',
        'MOD_INC += -I$(PROJECT_DIR)/include'
    ];
    if (/OTA=1/.test(appMk) && !/^OTA\s*\??=/m.test(appMk)) {
        added.push('# The example is an OTA build (the selector and the slots); OTA=0 on the command line is not.', 'OTA ?= 1');
    }
    const head = `# ${id}: nornRTOS's examples/${id}, opened as a project by nornForge. Its own comments\n`
        + '# below say "from the nornRTOS directory"; here it is `make`, `make upload` and the\n'
        + '# toolbar, in this folder.\n#\n';
    if (at < 0) {
        return head + [`BOARD ?= ${board}`, ...added, '', ...lines].join('\n');
    }
    lines[at] = `BOARD ?= ${board}`;
    lines.splice(at + 1, 0, ...added);
    return head + lines.join('\n');
}

/** The headers the SDK's makefiles look for next to the application ($(APPDIR)/nn_config.h
    and the like): a module is configured by one only when it is in src/. */
async function appdirHeaders(sdkPath: string): Promise<Set<string>> {
    const found = new Set<string>();
    const makefiles: string[] = [path.join(sdkPath, 'modules', 'nornCore', 'Makefile')];
    for (const module of await fs.readdir(path.join(sdkPath, 'modules')).catch(() => [] as string[])) {
        const dir = path.join(sdkPath, 'modules', module);
        for (const f of await fs.readdir(dir).catch(() => [] as string[])) {
            if (f.endsWith('.mk')) {
                makefiles.push(path.join(dir, f));
            }
        }
    }
    for (const arch of await fs.readdir(path.join(sdkPath, 'modules', 'nornCore', 'port')).catch(() => [] as string[])) {
        makefiles.push(path.join(sdkPath, 'modules', 'nornCore', 'port', arch, 'arch.mk'));
    }
    for (const file of makefiles) {
        const text = await fs.readFile(file, 'utf8').catch(() => '');
        for (const m of text.matchAll(/\$\(APPDIR\)\/(\w+\.h)/g)) {
            found.add(m[1]);
        }
    }
    return found;
}

/** Copies examples/<id> to <folder> (which must not exist) as a project for the board. */
export async function createFromExample(sdk: SdkPin, id: string, folder: string, name: string, board: string): Promise<void> {
    const source = path.join(sdk.path, 'examples', id);
    const appMk = await fs.readFile(path.join(source, 'app.mk'), 'utf8');
    const options = { ...defaultOptions(board), name };
    const ignore = ['build/'];
    const nextToSources = await appdirHeaders(sdk.path);
    for (const entry of await fsp.readdir(source, { withFileTypes: true })) {
        const from = path.join(source, entry.name);
        if (!entry.isFile()) {
            continue;
        }
        if (entry.name.endsWith('.c') || entry.name.endsWith('.S')) {
            await fs.copy(from, path.join(folder, 'src', entry.name));
        } else if (entry.name.endsWith('.h') && nextToSources.has(entry.name)) {
            await fs.copy(from, path.join(folder, 'src', entry.name));      // a module's configuration, found there
        } else if (entry.name.endsWith('.h')) {
            await fs.copy(from, path.join(folder, 'include', entry.name));
        } else if (entry.name === 'README.md') {
            await fs.copy(from, path.join(folder, 'README.md'));
        }
    }
    if (await fs.pathExists(path.join(source, 'nw_secrets.example.h'))) {
        // The network's name and password: the example's placeholders, filled in by hand, not in git.
        await fs.copy(path.join(source, 'nw_secrets.example.h'), path.join(folder, 'include', 'nw_secrets.h'));
        ignore.push('# the network\'s password', 'include/nw_secrets.h');
    }
    if (!(await fs.pathExists(path.join(folder, 'README.md')))) {
        await fs.outputFile(path.join(folder, 'README.md'), `# ${name}\n\nnornRTOS's example \`${id}\` (nornRTOS ${sdk.version || 'tree of its own'}), `
            + 'opened as a project by nornForge: the sources in src/, the headers in include/, the board and the modules in app.mk.\n');
    }
    const files = [
        { path: 'app.mk', content: projectAppMk(appMk, id, board) },
        { path: 'Makefile', content: makefile(options, sdk) },
        { path: '.norn/tasks.json', content: JSON.stringify(tasksJson(options), undefined, 2) + '\n' },
        { path: '.norn/settings.json', content: JSON.stringify(settingsJson(), undefined, 2) + '\n' },
        { path: '.gitignore', content: ignore.join('\n') + '\n' }
    ];
    for (const f of files) {
        await fs.outputFile(path.join(folder, f.path), f.content);
    }
    // The record: an example, not the guide's; only the files nornForge wrote as they are
    // count as untouched, so Project Settings shows app.mk and rtos_config.h as differences.
    await recordNewProject(folder, options, files.filter(f => f.path.startsWith('.norn/')), id);
}
