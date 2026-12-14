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
import { Dirent, promises as fsp } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { generateProject } from '../common/generator';
import { writeCompileDatabase } from './compile-database';
import { makefileMap, sdkModules } from './sdk-modules';
import { installTool, toolState } from './tool-installer';
import { TOOLS, ToolState, toolsFor } from '../common/tools';
import { boardInfo } from '../common/model';
import { HIDDEN_BOARDS, ProjectOptions, SdkInfo, validate } from '../common/model';
import { CreatedProject, MonitorLaunch, NornForgeService, ProjectInfo, SerialPortInfo } from '../common/protocol';
import { SERIAL_MONITOR_SCRIPT } from './serial-monitor-script';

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
        const info: SdkInfo = { path: '', version: '', url: this.sdkUrl, boards: [], modules: [], knownFlags: [], problem: this.lastProblem };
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
        info.modules = sdkModules(this.sdkPath);
        const template = path.join(core, 'config', 'rtos_config.template.h');
        if (fs.existsSync(template)) {
            const text = await fs.readFile(template, 'utf8');
            info.knownFlags = Array.from(new Set(Array.from(text.matchAll(/\b(RTOS_CFG_[A-Z0-9_]+)\b/g), m => m[1])));
        }
        return info;
    }

    async createProject(parent: string, options: ProjectOptions): Promise<CreatedProject> {
        const errors = validate(options);
        if (errors.length > 0) {
            throw new Error(errors.join(' '));
        }
        const sdk = await this.getSdkInfo();
        if (!sdk.path) {
            throw new Error(sdk.problem ?? 'There is no nornRTOS SDK.');
        }
        const folder = path.join(this.expand(parent), options.name);
        if (fs.existsSync(folder)) {
            throw new Error(`${folder} exists already.`);
        }
        for (const file of generateProject(options, sdk.path, sdk.version, makefileMap(sdk.path))) {
            await fs.outputFile(path.join(folder, file.path), file.content);
        }
        // For the editor at once; a toolchain that is not there yet only means it comes with the first build.
        await writeCompileDatabase(folder, path.join(sdk.path, 'modules', 'nornCore')).catch(() => undefined);
        return {
            folder: FileUri.create(folder).toString(),
            mainFile: FileUri.create(path.join(folder, 'src', 'main.c')).toString()
        };
    }

    protected expand(p: string): string {
        return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : path.resolve(p);
    }

    async defaultProjectsDir(): Promise<string> {
        const documents = path.join(os.homedir(), 'Documents');
        return path.join(fs.existsSync(documents) ? documents : os.homedir(), 'nornForge');
    }

    async checkLocation(parent: string, name: string): Promise<{ parentExists: boolean, taken: boolean }> {
        const dir = this.expand(parent);
        return { parentExists: fs.existsSync(dir), taken: name.length > 0 && fs.existsSync(path.join(dir, name)) };
    }

    async updateCompileDatabase(folder: string): Promise<{ files: number, problem?: string }> {
        const dir = FileUri.fsPath(new URI(folder));
        const makefile = await fs.readFile(path.join(dir, 'Makefile'), 'utf8').catch(() => '');
        const sdk = /^NORN_RTOS\s*\??=\s*(\S+)/m.exec(makefile)?.[1];
        if (!sdk) {
            return { files: 0, problem: 'the Makefile names no NORN_RTOS' };
        }
        return writeCompileDatabase(dir, path.join(this.expand(sdk), 'modules', 'nornCore'));
    }

    protected readonly stateFile = path.join(os.homedir(), '.nornforge', 'nornforge-state.json');
    protected stateWrite: Promise<void> = Promise.resolve();

    protected async readState(): Promise<{ [key: string]: unknown }> {
        try {
            return JSON.parse(await fs.readFile(this.stateFile, 'utf8'));
        } catch {
            return {};
        }
    }

    async getUserState<T>(key: string, fallback: T): Promise<T> {
        const state = await this.readState();
        return key in state ? state[key] as T : fallback;
    }

    setUserState(key: string, value: unknown): Promise<void> {
        // One write at a time, each on the state the one before left.
        this.stateWrite = this.stateWrite.then(async () => {
            const state = await this.readState();
            state[key] = value;
            await fs.outputFile(this.stateFile, JSON.stringify(state, undefined, 2) + '\n');
        }).catch(e => console.error('nornForge: the state was not saved', e));
        return this.stateWrite;
    }

    async toolsForBoard(board: string): Promise<ToolState[]> {
        const sdk = await this.getSdkInfo();
        const arch = sdk.boards.find(b => b.id === board)?.arch ?? boardInfo(board).arch;
        return Promise.all(toolsFor(board, arch).map(toolState));
    }

    protected installing = new Map<string, Promise<void>>();

    installTool(id: string): Promise<void> {
        const spec = TOOLS.find(t => t.id === id);
        if (!spec || spec.kind === 'system') {
            return Promise.reject(new Error(`${id} is not a tool nornForge installs`));
        }
        // One install of a tool at a time, also from two windows.
        let job = this.installing.get(id);
        if (!job) {
            job = installTool(spec).finally(() => this.installing.delete(id));
            this.installing.set(id, job);
        }
        return job;
    }

    async findClangd(): Promise<string> {
        const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
        for (const name of ['clangd', ...Array.from({ length: 12 }, (_, i) => `clangd-${22 - i}`)]) {
            for (const dir of dirs) {
                const candidate = path.join(dir, name);
                if (await fs.pathExists(candidate)) {
                    return candidate;
                }
            }
        }
        return '';
    }

    async findProjects(roots: string[]): Promise<ProjectInfo[]> {
        const found: ProjectInfo[] = [];
        const skip = new Set(['node_modules', 'build', '.git', '.theia']);
        const walk = async (dir: string, depth: number): Promise<void> => {
            let entries: Dirent[];
            try {
                entries = await fsp.readdir(dir, { withFileTypes: true });
            } catch {
                return;
            }
            const names = new Set(entries.map(e => e.name));
            if (names.has('app.mk') && names.has('Makefile')) {
                const makefile = await fs.readFile(path.join(dir, 'Makefile'), 'utf8').catch(() => '');
                if (makefile.includes('NORN_RTOS')) {
                    const appMk = await fs.readFile(path.join(dir, 'app.mk'), 'utf8').catch(() => '');
                    found.push({
                        folder: FileUri.create(dir).toString(),
                        name: /^APP\s*:?=\s*(\S+)/m.exec(makefile)?.[1] ?? path.basename(dir),
                        board: /^BOARD\s*\??=\s*(\S+)/m.exec(appMk)?.[1] ?? '',
                        hasFlash: /^flash:/m.test(makefile)
                    });
                    return;                         // a project's subfolders are its own
                }
            }
            if (depth > 0) {
                for (const e of entries) {
                    if (e.isDirectory() && !skip.has(e.name) && !e.name.startsWith('.')) {
                        await walk(path.join(dir, e.name), depth - 1);
                    }
                }
            }
        };
        for (const root of roots) {
            await walk(FileUri.fsPath(new URI(root)), 3);
        }
        return found;
    }

    /** Linux: /dev/serial/by-id names the devices and stays the same across restarts;
        ttyUSB and ttyACM nodes without one are added. macOS: the call-out devices. */
    async listSerialPorts(): Promise<SerialPortInfo[]> {
        const ports: SerialPortInfo[] = [];
        const seen = new Set<string>();
        const byId = '/dev/serial/by-id';
        for (const name of await fs.readdir(byId).catch(() => [] as string[])) {
            const link = path.join(byId, name);
            const device = await fs.realpath(link).catch(() => '');
            seen.add(device);
            const label = name.replace(/^usb-/, '').replace(/-if\d+(-port\d+)?$/, '').replace(/_[0-9A-Fa-f]{4,}$/, '').replace(/_/g, ' ');
            ports.push({ path: link, label, device });
        }
        for (const name of await fs.readdir('/dev').catch(() => [] as string[])) {
            const device = path.join('/dev', name);
            const linux = /^tty(USB|ACM)\d+$/.test(name);
            const mac = process.platform === 'darwin' && /^cu\./.test(name) && !/Bluetooth|debug-console/i.test(name);
            if ((linux || mac) && !seen.has(device)) {
                ports.push({ path: device, label: name, device });
            }
        }
        return ports;
    }

    async monitorLaunch(port: string, baud: number): Promise<MonitorLaunch> {
        const script = path.join(os.homedir(), '.nornforge', 'serial-monitor.js');
        await fs.outputFile(script, SERIAL_MONITOR_SCRIPT);        // the IDE's own version, every time
        // The backend's own Node: in the Electron application that is Electron, which runs
        // as Node with ELECTRON_RUN_AS_NODE.
        return { shellPath: process.execPath, shellArgs: [script, port, String(baud)], env: { ELECTRON_RUN_AS_NODE: '1' } };
    }

    protected readonly monitors = path.join(os.homedir(), '.nornforge', 'monitors');

    async pauseMonitors(): Promise<number> {
        const n = await this.signalMonitors('SIGUSR1');
        if (n > 0) {
            await new Promise(resolve => setTimeout(resolve, 400));    // the ports closed
        }
        return n;
    }

    async resumeMonitors(): Promise<void> {
        await this.signalMonitors('SIGUSR2');
    }

    /** The monitors of ~/.nornforge/monitors that still run; an entry whose process is gone,
        or is no longer the monitor (a reused process id), is removed, not signalled. */
    protected async signalMonitors(signal: NodeJS.Signals): Promise<number> {
        let n = 0;
        for (const name of await fs.readdir(this.monitors).catch(() => [] as string[])) {
            const pid = parseInt(name, 10);
            if (!(pid > 0)) {
                continue;
            }
            if (!(await this.isMonitor(pid))) {
                await fs.remove(path.join(this.monitors, name)).catch(() => undefined);
                continue;
            }
            try {
                process.kill(pid, signal);
                n++;
            } catch {
                /* ended in between */
            }
        }
        return n;
    }

    protected isMonitor(pid: number): Promise<boolean> {
        return new Promise(resolve => {
            fs.readFile(`/proc/${pid}/cmdline`, 'utf8')
                .then(cmd => resolve(cmd.includes('serial-monitor.js')))
                .catch(() => execFile('ps', ['-p', String(pid), '-o', 'args='], (error, stdout) => resolve(!error && stdout.includes('serial-monitor.js'))));
        });
    }
}
