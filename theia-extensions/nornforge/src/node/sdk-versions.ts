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
 * nornForge backend: nornRTOS versions, one folder each, and the projects' pins.
 *
 *   ~/.nornforge/sdk/versions/<tag>/    a release of the SDK: a shallow clone of the
 *                                       tag with its submodules (nornCore, the modules)
 *
 * A project names its version in its Makefile:
 *     NORNRTOS_VERSION = v0.2.1
 *     NORN_RTOS ?= $(HOME)/.nornforge/sdk/versions/$(NORNRTOS_VERSION)
 * so it builds with the same SDK until it is told otherwise, on any machine where
 * nornForge has fetched that version. NORN_RTOS can name any tree instead (a dev tree
 * of one's own: NORN_RTOS = ~/dev/gits/nornRTOS).
 ********************************************************************************/

import { execFile } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { pinLines } from '../common/pin';

export const VERSIONS_DIR = path.join(os.homedir(), '.nornforge', 'sdk', 'versions');
/** Where nornForge kept its one SDK before versions (the projects of then point there). */
export const LEGACY_SDK_DIR = path.join(os.homedir(), '.nornforge', 'sdk', 'nornRTOS');

/** In a release's folder: the submodules that could not be fetched, one per line. */
export const MISSING_FILE = '.nornforge-missing-modules';

/** The modules of a release nornForge could not fetch (see ensureVersion). */
export async function missingModules(dir: string): Promise<string[]> {
    const text = await fs.readFile(path.join(dir, MISSING_FILE), 'utf8').catch(() => '');
    return text.split('\n').map(l => l.trim().replace(/^modules\//, '')).filter(Boolean);
}

const TAG = /^v\d+\.\d+\.\d+([-.][0-9A-Za-z.]+)?$/;

export function git(cwd: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile('git', args, { cwd, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
            (error, stdout, stderr) => error ? reject(new Error((stderr || error.message).trim())) : resolve(stdout));
    });
}

/** Newest first: v0.10.0 after v0.9.1, a release after its pre-releases. */
export function compareVersions(a: string, b: string): number {
    const parse = (v: string) => {
        const m = /^v(\d+)\.(\d+)\.(\d+)(.*)$/.exec(v) ?? [];
        return [Number(m[1] ?? 0), Number(m[2] ?? 0), Number(m[3] ?? 0), m[4] ?? ''] as [number, number, number, string];
    };
    const [x, y] = [parse(a), parse(b)];
    for (let i = 0; i < 3; i++) {
        if (x[i] !== y[i]) {
            return (y[i] as number) - (x[i] as number);
        }
    }
    return x[3] === y[3] ? 0 : x[3] === '' ? -1 : y[3] === '' ? 1 : (x[3] < y[3] ? 1 : -1);
}

export function versionDir(tag: string): string {
    return path.join(VERSIONS_DIR, tag);
}

export function isVersion(tag: string): boolean {
    return TAG.test(tag);
}

export async function installedVersions(): Promise<string[]> {
    const names = await fs.readdir(VERSIONS_DIR).catch(() => [] as string[]);
    const ok: string[] = [];
    for (const n of names) {
        if (isVersion(n) && await fs.pathExists(path.join(VERSIONS_DIR, n, 'modules', 'nornCore', 'Makefile'))) {
            ok.push(n);
        }
    }
    return ok.sort(compareVersions);
}

/** The releases the source has (its v<major>.<minor>.<patch> tags), newest first. */
export async function remoteVersions(url: string): Promise<string[]> {
    const out = await git(os.homedir(), ['ls-remote', '--tags', '--refs', url]);
    return out.split('\n').map(l => l.split('\trefs/tags/')[1]).filter((t): t is string => !!t && isVersion(t)).sort(compareVersions);
}

const installing = new Map<string, Promise<string>>();

/** The folder of a version, fetched when it is not there yet. */
export function ensureVersion(url: string, tag: string): Promise<string> {
    if (!isVersion(tag)) {
        return Promise.reject(new Error(`${tag} is not a version (v1.2.3)`));
    }
    let job = installing.get(tag);
    if (!job) {
        job = (async () => {
            const dir = versionDir(tag);
            if (await fs.pathExists(path.join(dir, 'modules', 'nornCore', 'Makefile'))) {
                return dir;
            }
            const partial = dir + '.partial';
            await fs.remove(partial);
            await fs.ensureDir(VERSIONS_DIR);
            try {
                await git(VERSIONS_DIR, ['-c', 'advice.detachedHead=false', 'clone', '--quiet', '--depth', '1', '--branch', tag, url, partial]);
                // The submodules one at a time: a module the release names but that cannot be
                // fetched (nornSerialize in v0.98.1: no public repository behind its URL) is
                // left out and noted, the rest of the release stays usable. nornCore must come.
                const listed = await git(partial, ['config', '--file', '.gitmodules', '--get-regexp', 'path']).catch(() => '');
                const missing: string[] = [];
                for (const sub of listed.split('\n').map(l => l.split(' ')[1]).filter(Boolean)) {
                    try {
                        await git(partial, ['submodule', 'update', '--init', '--depth', '1', '--', sub]);
                    } catch {
                        if (sub === 'modules/nornCore') {
                            throw new Error(`nornRTOS ${tag}: nornCore could not be fetched`);
                        }
                        missing.push(sub);
                        await fs.remove(path.join(partial, sub));
                    }
                }
                if (missing.length > 0) {
                    await fs.writeFile(path.join(partial, MISSING_FILE), missing.join('\n') + '\n');
                }
                await fs.remove(dir);
                await fs.move(partial, dir);
            } finally {
                await fs.remove(partial);
            }
            return dir;
        })().finally(() => installing.delete(tag));
        installing.set(tag, job);
    }
    return job;
}

/** A project's SDK as its Makefile says: the version, and the tree with $(HOME) and
    $(NORNRTOS_VERSION) filled in. */
export async function projectSdk(projectDir: string): Promise<{ version: string; sdk: string; legacy: boolean }> {
    const makefile = await fs.readFile(path.join(projectDir, 'Makefile'), 'utf8').catch(() => '');
    const version = /^NORNRTOS_VERSION\s*:?=\s*(\S+)/m.exec(makefile)?.[1] ?? '';
    const raw = /^NORN_RTOS\s*\??:?=\s*(\S+)/m.exec(makefile)?.[1] ?? '';
    const sdk = raw.replace(/\$\((HOME)\)/g, os.homedir()).replace(/\$\(NORNRTOS_VERSION\)/g, version).replace(/^~(?=\/)/, os.homedir());
    return { version, sdk, legacy: path.resolve(sdk || '/') === LEGACY_SDK_DIR };
}

/** Writes the pin into a project's Makefile: the NORN_RTOS line (and a NORNRTOS_VERSION
    line and its comment, when there is one) replaced. A Makefile of before the tools
    file gets its include too. */
export async function writePin(projectDir: string, version: string): Promise<void> {
    const file = path.join(projectDir, 'Makefile');
    let text = await fs.readFile(file, 'utf8');
    const lines = text.split('\n');
    const out: string[] = [];
    let written = false;
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (/^# The nornRTOS (release|tree) this project builds with/.test(l)) {
            while (i + 1 < lines.length && lines[i + 1].startsWith('#')) {
                i++;                                        // the old comment
            }
            continue;
        }
        if (/^NORNRTOS_VERSION\s*:?=/.test(l)) {
            continue;
        }
        if (/^NORN_RTOS\s*\??:?=/.test(l)) {
            if (!written) {
                out.push(pinLines(version));
                written = true;
            }
            continue;
        }
        out.push(l);
    }
    if (!written) {
        throw new Error(`${file} has no NORN_RTOS line`);
    }
    text = out.join('\n');
    if (!/\.nornforge\/tools\.mk/.test(text)) {
        text = text.replace(/^include app\.mk$/m, `include app.mk

# The compilers and tools nornForge installed (~/.nornforge/tools), when it has; without
# the file the SDK finds them where its own makefiles say.
-include $(HOME)/.nornforge/tools.mk`);
    }
    await fs.writeFile(file, text);
}
