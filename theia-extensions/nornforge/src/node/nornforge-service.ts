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
 *     NORNFORGE_SDK_DIR   a tree of one's own instead of the releases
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
import { ExampleInfo, ExampleProject } from '../common/examples';
import { MemoryReport } from '../common/memory';
import { MonitorOptions } from '../common/monitor';
import { memoryReport } from './memory-report';
import { MCP_SERVER_SCRIPT } from './mcp-server-script';
import { parseNtrace, spanMs, toFtrace, traceNames } from './trace-convert';
import { TraceConversion } from '../common/protocol';
import { traceServerPath } from './tool-installer';
import { ProjectSettings, SettingsPlan } from '../common/project-settings';
import { createFromExample, listExamples } from './sdk-examples';
import { applyProjectSettings, discardProjectSettings, planProjectSettings, readProjectSettings, recordNewProject } from './project-settings';
import { writeCompileDatabase } from './compile-database';
import { emulatorDebugConfiguration } from './debug-emulator';
import { makefileMap, sdkModules } from './sdk-modules';
import { NORN_CONFIG_FOLDER } from '../common/norn-configurations';
import { installTool, toolState } from './tool-installer';
import {
    LEGACY_SDK_DIR, compareVersions, ensureVersion, git, installedVersions, isVersion, missingModules, projectSdk, remoteVersions, versionDir, writePin
} from './sdk-versions';
import { TOOLS, ToolState, toolsFor } from '../common/tools';
import { boardInfo } from '../common/model';
import { HIDDEN_BOARDS, ProjectOptions, SdkInfo, validate } from '../common/model';
import { CreatedProject, KernelNames, MonitorLaunch, NornForgeService, ProjectInfo, SerialPortInfo } from '../common/protocol';
import { SERIAL_MONITOR_SCRIPT } from './serial-monitor-script';

export const SDK_URL_DEFAULT = 'https://github.com/NornRTOS/nornRTOS.git';

@injectable()
export class NornForgeServiceImpl implements NornForgeService, BackendApplicationContribution {

    /** A tree of one's own instead of the releases (internal work on a development tree). */
    protected readonly customDir = process.env.NORNFORGE_SDK_DIR || '';
    /** Where the releases come from: the public nornRTOS, or NORNFORGE_SDK_URL. */
    protected readonly sdkUrl = process.env.NORNFORGE_SDK_URL || SDK_URL_DEFAULT;
    protected updating: Promise<SdkInfo> | undefined;
    protected lastProblem: string | undefined;
    protected remote: string[] = [];
    protected current = '';

    /** At start-up: the newest release, in the background. The IDE does not wait for it. */
    onStart(): void {
        this.traceServer().catch(() => undefined);      // TRACE_SERVER_PATH, when nornForge installed it
        if (process.env.NORNFORGE_SDK_AUTO_UPDATE !== '0') {
            this.updateSdk().catch(e => console.error('nornForge: SDK update failed', e));
        }
    }

    async getSdkInfo(): Promise<SdkInfo> {
        if (this.updating) {
            return this.updating;
        }
        if (!this.current && !this.customDir) {
            const installed = await installedVersions();
            this.current = installed[0] ?? '';
        }
        return this.readSdk();
    }

    updateSdk(): Promise<SdkInfo> {
        if (!this.updating) {
            this.updating = this.doUpdate().finally(() => this.updating = undefined);
        }
        return this.updating;
    }

    /** The releases of the source, and the newest of them fetched. Offline, the newest
        one already here. */
    protected async doUpdate(): Promise<SdkInfo> {
        this.lastProblem = undefined;
        if (this.customDir) {
            return this.readSdk();
        }
        try {
            this.remote = await remoteVersions(this.sdkUrl);
            if (this.remote.length === 0) {
                throw new Error(`${this.sdkUrl} has no release (no v1.2.3 tag)`);
            }
            await ensureVersion(this.sdkUrl, this.remote[0]);
            this.current = this.remote[0];
        } catch (e) {
            const text = (e instanceof Error ? e.message : String(e)).trim().split('\n').slice(-2).join(' ');
            const installed = await installedVersions();
            this.current = installed[0] ?? '';
            this.lastProblem = this.current
                ? `The releases could not be looked up (nornRTOS ${this.current}, already here, is used): ${text}`
                : `nornRTOS could not be fetched from ${this.sdkUrl}: ${text}`;
        }
        return this.readSdk();
    }

    protected readSdk(): Promise<SdkInfo> {
        return this.sdkInfoAt(this.customDir || (this.current ? versionDir(this.current) : ''), this.current, !!this.customDir);
    }

    /** What an SDK tree has: its boards, modules and kernel switches. */
    protected async sdkInfoAt(dir: string, release: string, custom: boolean): Promise<SdkInfo> {
        const installed = await installedVersions();
        const info: SdkInfo = {
            path: '', version: '', custom, url: this.sdkUrl, boards: [], modules: [], knownFlags: [],
            versions: Array.from(new Set([...this.remote, ...installed])).sort(compareVersions), problem: this.lastProblem
        };
        const core = path.join(dir, 'modules', 'nornCore');
        if (!dir || !fs.existsSync(path.join(core, 'Makefile'))) {
            info.problem = info.problem ?? `There is no nornRTOS here yet${dir ? ` (${dir})` : ''}.`;
            return info;
        }
        info.path = dir;
        info.version = custom ? (await git(dir, ['describe', '--tags', '--always']).catch(() => '')).trim() || 'custom' : release;
        // The boards are the ARCH_<board> = <arch> lines of nornCore's Makefile.
        const makefile = await fs.readFile(path.join(core, 'Makefile'), 'utf8');
        for (const m of makefile.matchAll(/^ARCH_([A-Za-z0-9_-]+)\s*=\s*(\w+)/gm)) {
            if (!HIDDEN_BOARDS.includes(m[1])) {
                info.boards.push({ id: m[1], arch: m[2] });
            }
        }
        info.modules = sdkModules(dir);
        info.missing = await missingModules(dir);
        const template = path.join(core, 'config', 'rtos_config.template.h');
        if (fs.existsSync(template)) {
            const text = await fs.readFile(template, 'utf8');
            info.knownFlags = Array.from(new Set(Array.from(text.matchAll(/\b(RTOS_CFG_[A-Z0-9_]+)\b/g), m => m[1])));
        }
        return info;
    }

    async prepareProject(folder: string): Promise<{ version: string; pinned: boolean; fetched: boolean; moved: boolean; problem?: string }> {
        const dir = FileUri.fsPath(new URI(folder));
        // The project's settings and tasks from .theia to .norn (made before the folder
        // had nornForge's name); a project with both keeps both as they are.
        let moved = false;
        if (await fs.pathExists(path.join(dir, '.theia')) && !(await fs.pathExists(path.join(dir, NORN_CONFIG_FOLDER)))) {
            await fs.move(path.join(dir, '.theia'), path.join(dir, NORN_CONFIG_FOLDER));
            moved = true;
        }
        let { version, sdk, legacy } = await projectSdk(dir);
        let pinned = false;
        try {
            if (legacy) {
                // Made when nornForge kept one SDK for every project: pinned to the release
                // that SDK is at, so that a newer one does not change the project.
                version = (await git(LEGACY_SDK_DIR, ['describe', '--tags', '--abbrev=0']).catch(() => '')).trim();
                if (!isVersion(version)) {
                    return { version: '', pinned: false, fetched: false, moved, problem: `the release of ${LEGACY_SDK_DIR} is not known` };
                }
                await writePin(dir, version);
                pinned = true;
                sdk = versionDir(version);
            }
            if (!version) {
                return { version: '', pinned, fetched: false, moved };     // a tree of its own
            }
            const had = await fs.pathExists(path.join(sdk, 'modules', 'nornCore', 'Makefile'));
            if (!had) {
                await ensureVersion(this.sdkUrl, version);
            }
            if (pinned || !had) {
                await this.updateCompileDatabase(folder).catch(() => undefined);
            }
            return { version, pinned, fetched: !had, moved };
        } catch (e) {
            return { version, pinned, fetched: false, moved, problem: (e instanceof Error ? e.message : String(e)).split('\n').slice(-1)[0] };
        }
    }

    emulatorDebugConfiguration(folder: string, board?: string): Promise<{ configuration?: object, problem?: string }> {
        const dir = FileUri.fsPath(new URI(folder));
        return emulatorDebugConfiguration(dir, `${path.basename(dir)}: debug in the emulator${board ? ` (as ${board})` : ''}`, board);
    }

    /** The SDK a project builds with (its release, fetched if need be, or its own tree). */
    protected async projectSdkInfo(dir: string): Promise<SdkInfo> {
        const { version, sdk } = await projectSdk(dir);
        if (version && !(await fs.pathExists(path.join(sdk, 'modules', 'nornCore', 'Makefile')))) {
            await ensureVersion(this.sdkUrl, version);
        }
        const info = await this.sdkInfoAt(sdk ? this.expand(sdk) : '', version, !version);
        if (!info.path) {
            throw new Error(info.problem ?? 'the project\'s Makefile names no nornRTOS');
        }
        return info;
    }

    async projectSettings(folder: string): Promise<ProjectSettings & { sdk: SdkInfo }> {
        const dir = FileUri.fsPath(new URI(folder));
        return { ...(await readProjectSettings(dir)), sdk: await this.projectSdkInfo(dir) };
    }

    async planProjectSettings(folder: string, options: ProjectOptions): Promise<SettingsPlan> {
        const dir = FileUri.fsPath(new URI(folder));
        return planProjectSettings(dir, (await this.projectSdkInfo(dir)).path, this.sameProject(dir, options));
    }

    async applyProjectSettings(folder: string, options: ProjectOptions, keep: string[]): Promise<void> {
        const dir = FileUri.fsPath(new URI(folder));
        const sdk = await this.projectSdkInfo(dir);
        await applyProjectSettings(dir, sdk.path, this.sameProject(dir, options), keep);
        await writeCompileDatabase(dir, path.join(sdk.path, 'modules', 'nornCore')).catch(() => undefined);
    }

    async convertTrace(file: string): Promise<TraceConversion> {
        const source = FileUri.fsPath(new URI(file));
        const dumps = parseNtrace(await fs.readFile(source, 'utf8'));
        if (dumps.length === 0) {
            throw new Error(`${path.basename(source)} has no nornRTOS trace (a dump of hal/trace.c begins with "NTRACE 1")`);
        }
        const whole = dumps.filter(d => d.whole);
        const dump = whole.length > 0 ? whole[whole.length - 1] : dumps[dumps.length - 1];
        // The project: the folder above with an app.mk; its SDK for the names of the kinds.
        let dir = path.dirname(source);
        while (dir !== path.dirname(dir) && !(await fs.pathExists(path.join(dir, 'app.mk')))) {
            dir = path.dirname(dir);
        }
        const project = await fs.pathExists(path.join(dir, 'app.mk')) ? dir : path.dirname(source);
        const { sdk } = await projectSdk(project);
        const names = await traceNames(project, sdk ? this.expand(sdk) : undefined);
        const title = `${path.basename(project)} ${path.basename(source, path.extname(source))}`;
        const ftrace = source.replace(/(\.ntrace|\.log|\.txt)?$/, '.ftrace');
        await fs.writeFile(ftrace, toFtrace(dump, names, title));
        return {
            ftrace: FileUri.create(ftrace).toString(), dumps: dumps.length, whole: dump.whole, kept: dump.kept, events: dump.events,
            spanMs: spanMs(dump)
        };
    }

    async kernelNames(folder: string): Promise<KernelNames> {
        const dir = FileUri.fsPath(new URI(folder));
        const { sdk } = await projectSdk(dir);
        const root = sdk ? this.expand(sdk) : undefined;
        const names = await traceNames(dir, root);
        const kernel = root ? await fs.readFile(path.join(root, 'modules', 'nornCore', 'kernel', 'rtos_kernel.h'), 'utf8').catch(() => '') : '';
        const constant = (name: string, fallback: number) => {
            const m = new RegExp(`^#define\\s+${name}\\s+(0x[0-9a-fA-F]+|\\d+)u?\\b`, 'm').exec(kernel);
            return m ? Number(m[1]) : fallback;
        };
        const terminated = [...names.waits].find(([, n]) => n === 'terminated')?.[0] ?? 12;
        return {
            tasks: Object.fromEntries(names.tasks), waits: Object.fromEntries(names.waits),
            suspended: constant('RTOS_TF_SUSPENDED', 0x40), timed: constant('RTOS_TF_IN_TIMED_LIST', 0x02),
            fill: constant('RTOS_STACK_FILL', 0xa5), terminated
        };
    }

    async traceServer(): Promise<{ installed: boolean, path: string }> {
        const p = traceServerPath();
        const installed = await fs.pathExists(p);
        if (installed && !process.env.TRACE_SERVER_PATH) {
            process.env.TRACE_SERVER_PATH = p;          // what the trace server manager starts
        }
        return { installed, path: process.env.TRACE_SERVER_PATH || p };
    }

    async mcpLaunch(): Promise<{ command: string, args: string[], env: { [key: string]: string } }> {
        const script = path.join(os.homedir(), '.nornforge', 'nornforge-mcp.js');
        await fs.outputFile(script, MCP_SERVER_SCRIPT);           // the IDE's own version, every time
        return { command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } };
    }

    memoryReport(folder: string): Promise<MemoryReport | undefined> {
        return memoryReport(FileUri.fsPath(new URI(folder)));
    }

    async listExamples(): Promise<{ sdk: SdkInfo, examples: ExampleInfo[] }> {
        let sdk = await this.getSdkInfo();
        if (!sdk.path) {
            sdk = await this.updateSdk();
        }
        return { sdk, examples: sdk.path ? await listExamples(sdk.path, sdk.missing ?? []) : [] };
    }

    async createFromExample(p: ExampleProject): Promise<CreatedProject> {
        const sdk = await this.getSdkInfo();
        if (!sdk.path) {
            throw new Error(sdk.problem ?? 'There is no nornRTOS SDK.');
        }
        const folder = path.join(this.expand(p.location), p.name);
        if (fs.existsSync(folder)) {
            throw new Error(`${folder} exists already.`);
        }
        await createFromExample({ path: sdk.path, version: sdk.version, custom: sdk.custom }, p.example, folder, p.name, p.board);
        await writeCompileDatabase(folder, path.join(sdk.path, 'modules', 'nornCore')).catch(() => undefined);
        const sources = (await fs.readdir(path.join(folder, 'src'))).filter(f => f.endsWith('.c')).sort();
        // The file to open: the one named after the example, else the first.
        const main = sources.find(f => f.replace(/\.c$/, '') === p.example) ?? sources.find(f => f.startsWith(p.example)) ?? sources[0];
        return { folder: FileUri.create(folder).toString(), mainFile: FileUri.create(path.join(folder, 'src', main)).toString() };
    }

    async discardProjectSettings(folder: string): Promise<void> {
        await discardProjectSettings(FileUri.fsPath(new URI(folder)));
    }

    /** The settings are checked as the guide checks them (the name is shown, not changed there). */
    protected sameProject(dir: string, options: ProjectOptions): ProjectOptions {
        const o = options;
        const errors = validate(o);
        if (errors.length > 0) {
            throw new Error(errors.join(' '));
        }
        return o;
    }

    async setProjectVersion(folder: string, version: string): Promise<void> {
        const dir = FileUri.fsPath(new URI(folder));
        await ensureVersion(this.sdkUrl, version);
        await writePin(dir, version);
        await this.updateCompileDatabase(folder).catch(() => undefined);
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
        const files = generateProject(options, { path: sdk.path, version: sdk.version, custom: sdk.custom }, makefileMap(sdk.path));
        for (const file of files) {
            await fs.outputFile(path.join(folder, file.path), file.content);
        }
        await recordNewProject(folder, options, files);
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
        const { sdk } = await projectSdk(dir);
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
        const skip = new Set(['node_modules', 'build', '.git', '.norn', '.theia', '.vscode']);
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
                        hasFlash: /^flash:/m.test(makefile),
                        version: /^NORNRTOS_VERSION\s*:?=\s*(\S+)/m.exec(makefile)?.[1] ?? ''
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

    async monitorLaunch(port: string, options: MonitorOptions, folder?: string): Promise<MonitorLaunch> {
        const script = path.join(os.homedir(), '.nornforge', 'serial-monitor.js');
        await fs.outputFile(script, SERIAL_MONITOR_SCRIPT);        // the IDE's own version, every time
        let log = '';
        if (options.log && folder) {
            // logs/ of the project, kept out of git.
            const dir = FileUri.fsPath(new URI(folder));
            const d = new Date();
            const two = (n: number) => String(n).padStart(2, '0');
            const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
            log = path.join(dir, 'logs', `serial-${stamp}.log`);
            const ignore = path.join(dir, '.gitignore');
            const text = await fs.readFile(ignore, 'utf8').catch(() => undefined);
            if (text !== undefined && !/^\/?logs\/?$/m.test(text)) {
                await fs.writeFile(ignore, text.replace(/\n?$/, '\n') + '# the serial monitor\'s logs\nlogs/\n');
            }
        }
        const eol = { CR: '\r', LF: '\n', CRLF: '\r\n' }[options.lineEnding] ?? '\r\n';
        const traces = folder ? path.join(FileUri.fsPath(new URI(folder)), 'traces') : '';
        // The backend's own Node: in the Electron application that is Electron, which runs
        // as Node with ELECTRON_RUN_AS_NODE.
        return {
            shellPath: process.execPath, shellArgs: [script, port, String(options.baud)],
            env: { ELECTRON_RUN_AS_NODE: '1', NORNFORGE_MONITOR: JSON.stringify({ timestamps: options.timestamps, lineMode: options.lineMode, eol, log, traces }) }
        };
    }

    /** The running monitor on a port: its process id and its lines file. */
    protected async monitorOn(port: string): Promise<{ pid: number, lines: string } | undefined> {
        for (const name of await fs.readdir(this.monitors).catch(() => [] as string[])) {
            if (!name.endsWith('.json')) {
                continue;
            }
            const entry = await fs.readJson(path.join(this.monitors, name)).catch(() => undefined);
            const pid = parseInt(name, 10);
            if (entry && entry.port === port && entry.lines && await this.isMonitor(pid)) {
                return { pid, lines: entry.lines };
            }
        }
        return undefined;
    }

    async monitorSend(port: string, request: { send: string, prompt: string, count: number }): Promise<boolean> {
        const monitor = await this.monitorOn(port);
        if (!monitor) {
            return false;
        }
        const file = path.join(this.monitors, `${monitor.pid}.in`);
        await fs.writeFile(`${file}.tmp`, JSON.stringify(request));
        await fs.rename(`${file}.tmp`, file);                    // whole, as the monitor reads it
        return true;
    }

    async monitorLines(port: string, offset: number): Promise<{ lines: string[], offset: number, running: boolean }> {
        const entry = await this.monitorOn(port);
        if (entry) {
            const size = (await fs.stat(entry.lines).catch(() => undefined))?.size ?? 0;
            const from = offset > size ? 0 : offset;        // begun afresh past 1 MB
            if (size === from) {
                return { lines: [], offset: from, running: true };
            }
            const fd = await fs.open(entry.lines, 'r');
            try {
                const length = Math.min(size - from, 256 * 1024);
                const buffer = Buffer.alloc(length);
                await fs.read(fd, buffer, 0, length, from);
                const text = buffer.toString('latin1');
                const end = text.lastIndexOf('\n') + 1;   // whole lines only
                return { lines: text.slice(0, end).split('\n').slice(0, -1), offset: from + end, running: true };
            } finally {
                await fs.close(fd);
            }
        }
        return { lines: [], offset: 0, running: false };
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
            if (!(pid > 0) || !name.endsWith('.json')) {
                continue;                                   // <pid>.lines: the plotter's
            }
            if (!(await this.isMonitor(pid))) {
                await fs.remove(path.join(this.monitors, name)).catch(() => undefined);
                await fs.remove(path.join(this.monitors, `${pid}.lines`)).catch(() => undefined);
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
