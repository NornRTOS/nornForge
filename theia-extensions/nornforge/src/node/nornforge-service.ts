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
 * nornForge backend: keeps the nornRTOS SDK at the newest public release and writes
 * new projects.
 *
 * The SDK is a git clone of the public nornRTOS tree with its submodules (the kernel
 * and the modules), outside the IDE's installation so that it can be updated without
 * one:
 *     NORNFORGE_SDK_DIR   where it is       (default ~/.nornforge/sdk/nornRTOS)
 *     NORNFORGE_SDK_URL   where it is from  (default the public repository)
 *     NORNFORGE_SDK_AUTO_UPDATE=0   do not fetch at start-up
 ********************************************************************************/

import { FileUri } from '@theia/core/lib/common/file-uri';
import URI from '@theia/core/lib/common/uri';
import { BackendApplicationContribution } from '@theia/core/lib/node';
import { injectable } from '@theia/core/shared/inversify';
import { execFile } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { generateProject, tasksJson } from '../common/generator';
import { HIDDEN_BOARDS, ProjectOptions, SdkInfo, validate } from '../common/model';
import { CreatedProject, NornForgeService } from '../common/protocol';

export const SDK_URL_DEFAULT = 'https://github.com/NornRTOS/nornRTOS.git';

@injectable()
export class NornForgeServiceImpl implements NornForgeService, BackendApplicationContribution {

    protected readonly sdkPath = process.env.NORNFORGE_SDK_DIR || path.join(os.homedir(), '.nornforge', 'sdk', 'nornRTOS');
    protected readonly sdkUrl = process.env.NORNFORGE_SDK_URL || SDK_URL_DEFAULT;
    protected updating: Promise<SdkInfo> | undefined;
    protected lastProblem: string | undefined;

    /** At start-up: the newest SDK, in the background. The IDE does not wait for it. */
    onStart(): void {
        if (process.env.NORNFORGE_SDK_AUTO_UPDATE !== '0') {
            this.updateSdk().catch(e => console.error('nornForge: SDK update failed', e));
        }
    }

    async getSdkInfo(): Promise<SdkInfo> {
        if (this.updating) {
            return this.updating;
        }
        return this.readSdk();
    }

    updateSdk(): Promise<SdkInfo> {
        if (!this.updating) {
            this.updating = this.doUpdate().finally(() => this.updating = undefined);
        }
        return this.updating;
    }

    protected async doUpdate(): Promise<SdkInfo> {
        this.lastProblem = undefined;
        try {
            if (!fs.existsSync(path.join(this.sdkPath, '.git'))) {
                await fs.ensureDir(path.dirname(this.sdkPath));
                await this.git(path.dirname(this.sdkPath), ['clone', '--recurse-submodules', this.sdkUrl, this.sdkPath]);
            } else {
                // The public tree only moves forward, a commit per release. A tree with
                // changes of the user's own is left as it is, and said so.
                await this.git(this.sdkPath, ['fetch', '--tags', 'origin']);
                const head = (await this.git(this.sdkPath, ['rev-parse', '--abbrev-ref', 'origin/HEAD']).catch(() => 'origin/main')).trim();
                await this.git(this.sdkPath, ['merge', '--ff-only', head]);
                await this.git(this.sdkPath, ['submodule', 'update', '--init', '--recursive']);
            }
        } catch (e) {
            const text = (e instanceof Error ? e.message : String(e)).trim().split('\n').slice(-3).join(' ');
            this.lastProblem = fs.existsSync(path.join(this.sdkPath, 'modules', 'nornCore'))
                ? `The SDK could not be brought up to date (the installed one is used): ${text}`
                : `The SDK could not be fetched from ${this.sdkUrl}: ${text}`;
        }
        return this.readSdk();
    }

    protected git(cwd: string, args: string[]): Promise<string> {
        return new Promise((resolve, reject) => {
            execFile('git', args, { cwd, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
                (error, stdout, stderr) => error ? reject(new Error(stderr || error.message)) : resolve(stdout));
        });
    }

    protected async readSdk(): Promise<SdkInfo> {
        const info: SdkInfo = { path: '', version: '', url: this.sdkUrl, boards: [], knownFlags: [], problem: this.lastProblem };
        const core = path.join(this.sdkPath, 'modules', 'nornCore');
        if (!fs.existsSync(path.join(core, 'Makefile'))) {
            info.problem = info.problem ?? `There is no nornRTOS SDK at ${this.sdkPath} yet.`;
            return info;
        }
        info.path = this.sdkPath;
        info.version = (await this.git(this.sdkPath, ['describe', '--tags', '--always']).catch(() => '')).trim();
        // The boards are the ARCH_<board> = <arch> lines of nornCore's Makefile.
        const makefile = await fs.readFile(path.join(core, 'Makefile'), 'utf8');
        for (const m of makefile.matchAll(/^ARCH_([A-Za-z0-9_-]+)\s*=\s*(\w+)/gm)) {
            if (!HIDDEN_BOARDS.includes(m[1])) {
                info.boards.push({ id: m[1], arch: m[2] });
            }
        }
        const template = path.join(core, 'config', 'rtos_config.template.h');
        if (fs.existsSync(template)) {
            const text = await fs.readFile(template, 'utf8');
            info.knownFlags = Array.from(new Set(Array.from(text.matchAll(/\b(RTOS_CFG_[A-Z0-9_]+)\b/g), m => m[1])));
        }
        return info;
    }

    async createProject(parent: string, workspaceRoot: string, options: ProjectOptions): Promise<CreatedProject> {
        const errors = validate(options);
        if (errors.length > 0) {
            throw new Error(errors.join(' '));
        }
        const sdk = await this.getSdkInfo();
        if (!sdk.path) {
            throw new Error(sdk.problem ?? 'There is no nornRTOS SDK.');
        }
        const parentPath = FileUri.fsPath(new URI(parent));
        const rootPath = FileUri.fsPath(new URI(workspaceRoot));
        const folder = path.join(parentPath, options.name);
        if (fs.existsSync(folder)) {
            throw new Error(`${folder} exists already.`);
        }
        for (const file of generateProject(options, sdk.path, sdk.version)) {
            await fs.outputFile(path.join(folder, file.path), file.content);
        }
        await this.addTasks(rootPath, path.relative(rootPath, folder), options);
        return {
            folder: FileUri.create(folder).toString(),
            mainFile: FileUri.create(path.join(folder, `${options.name}.c`)).toString()
        };
    }

    /** The project's build tasks into the workspace's .theia/tasks.json, the others kept. */
    protected async addTasks(rootPath: string, relativeFolder: string, options: ProjectOptions): Promise<void> {
        const file = path.join(rootPath, '.theia', 'tasks.json');
        let json: { version?: string, tasks?: object[] } = { version: '2.0.0', tasks: [] };
        if (fs.existsSync(file)) {
            try {
                json = JSON.parse(await fs.readFile(file, 'utf8'));
            } catch {
                return;     // a tasks.json with comments or a mistake in it: not ours to rewrite
            }
        }
        json.tasks = [...(json.tasks ?? []), ...tasksJson(options, relativeFolder.split(path.sep).join('/'))];
        await fs.outputFile(file, JSON.stringify(json, undefined, 2) + '\n');
    }
}
