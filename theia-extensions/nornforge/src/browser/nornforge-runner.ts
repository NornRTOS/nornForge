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
 * nornForge: what the buttons do. Build, upload, build and upload, and the serial
 * monitor act on one project of the workspace (the one of the file in the editor, or
 * the one chosen) through its Makefile, with the serial port chosen here.
 ********************************************************************************/

import { PreferenceScope, PreferenceService } from '@theia/core/lib/common/preferences';
import { DEFAULT_MONITOR_OPTIONS, MONITOR_BAUDS, MonitorOptions } from '../common/monitor';
import { Command, Emitter, MessageService } from '@theia/core';
import { FrontendApplicationContribution, QuickPickItem, QuickPickService, StatusBar, StatusBarAlignment, StorageService } from '@theia/core/lib/browser';
import { FrontendApplicationStateService } from '@theia/core/lib/browser/frontend-application-state';
import { DebugSessionManager } from '@theia/debug/lib/browser/debug-session-manager';
import { DebugConfiguration } from '@theia/debug/lib/common/debug-configuration';
import { WindowService } from '@theia/core/lib/browser/window/window-service';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { EditorManager } from '@theia/editor/lib/browser';
import { TaskService } from '@theia/task/lib/browser/task-service';
import { PanelKind, RevealKind, TaskScope, TaskWatcher } from '@theia/task/lib/common';
import { TerminalWidget } from '@theia/terminal/lib/browser/base/terminal-widget';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { GCC_PROBLEM_MATCHER } from '../common/generator';
import { EMULATOR_STAND_IN, UPLOAD_HINTS, boardInfo } from '../common/model';
import { NornForgeService, ProjectInfo, SerialPortInfo } from '../common/protocol';
import { NornForgeTools } from './nornforge-tools';

export namespace NornForgeRunCommands {
    export const BUILD: Command = { id: 'nornforge.build', category: 'nornForge', label: 'Build', iconClass: 'codicon codicon-check' };
    export const UPLOAD: Command = { id: 'nornforge.upload', category: 'nornForge', label: 'Upload', iconClass: 'codicon codicon-arrow-right' };
    export const BUILD_UPLOAD: Command = { id: 'nornforge.buildUpload', category: 'nornForge', label: 'Build and Upload', iconClass: 'codicon codicon-rocket' };
    export const MONITOR: Command = { id: 'nornforge.monitor', category: 'nornForge', label: 'Serial Monitor', iconClass: 'codicon codicon-plug' };
    export const MONITOR_SETTINGS: Command = { id: 'nornforge.monitorSettings', category: 'nornForge', label: 'Serial Monitor Settings...', iconClass: 'codicon codicon-settings' };
    export const LIVE: Command = { id: 'nornforge.live', category: 'nornForge', label: 'nornRTOS Live (tasks, CPU, stacks)', iconClass: 'codicon codicon-pulse' };
    export const PLOTTER: Command = { id: 'nornforge.plotter', category: 'nornForge', label: 'Serial Plotter', iconClass: 'codicon codicon-graph-line' };
    export const SELECT_PORT: Command = { id: 'nornforge.selectPort', category: 'nornForge', label: 'Select Serial Port...', iconClass: 'codicon codicon-debug-disconnect' };
    export const SELECT_PROJECT: Command = { id: 'nornforge.selectProject', category: 'nornForge', label: 'Select Project...', iconClass: 'codicon codicon-chip' };
    export const DEBUG: Command = { id: 'nornforge.debug', category: 'nornForge', label: 'Debug in the Emulator', iconClass: 'codicon codicon-debug-alt' };
    export const CHANGE_VERSION: Command = { id: 'nornforge.changeVersion', category: 'nornForge', label: 'Change nornRTOS Version...', iconClass: 'codicon codicon-tag' };
}

/** The console of every nornRTOS board (hal/uart.h, UART_BAUD_DEFAULT). */

/** The serial port chosen per project (its folder's URI): a port of one board must not be
    used for another's upload (the Black Pill's restarts the port it is given into DFU). */
const PORTS_KEY = 'nornforge.ports';
const PROJECT_KEY = 'nornforge.project';
const OPEN_KEY = 'nornforge.openAfterReload';
const CLANGD_KEY = 'nornforge.clangdNoticeOff';

@injectable()
export class NornForgeRunner implements FrontendApplicationContribution {

    @inject(NornForgeService) protected readonly service: NornForgeService;
    @inject(WorkspaceService) protected readonly workspaceService: WorkspaceService;
    @inject(EditorManager) protected readonly editorManager: EditorManager;
    @inject(QuickPickService) protected readonly quickPick: QuickPickService;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(TaskService) protected readonly taskService: TaskService;
    @inject(TaskWatcher) protected readonly taskWatcher: TaskWatcher;
    @inject(TerminalService) protected readonly terminalService: TerminalService;
    @inject(StatusBar) protected readonly statusBar: StatusBar;
    @inject(StorageService) protected readonly storage: StorageService;
    @inject(DebugSessionManager) protected readonly debugManager: DebugSessionManager;
    @inject(WindowService) protected readonly windowService: WindowService;
    @inject(NornForgeTools) protected readonly tools: NornForgeTools;
    @inject(FrontendApplicationStateService) protected readonly appState: FrontendApplicationStateService;
    @inject(PreferenceService) protected readonly preferences: PreferenceService;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;
    /** A project was built (make, without DEBUG): its memory report is new. */
    protected readonly onDidBuildEmitter = new Emitter<ProjectInfo>();
    readonly onDidBuild = this.onDidBuildEmitter.event;

    protected projects: ProjectInfo[] = [];
    /** The newest release the source has, for "a newer one is there". */
    protected latest = '';
    protected chosenProject = '';
    /** '' is the SDK's default port for the board. */
    protected ports: { [folder: string]: { path: string, label: string } } = {};

    /** The port chosen for the current project; '' for the board's default. */
    protected get portPath(): string {
        return (this.project && this.ports[this.project.folder]?.path) || '';
    }

    protected get portLabel(): string {
        return (this.project && this.ports[this.project.folder]?.label) || '';
    }
    protected monitor: { widget: TerminalWidget, port: string } | undefined;
    protected sharedProject: string | undefined;
    protected readonly exits = new Map<number, number | undefined>();
    protected readonly exitWaiters = new Map<number, (code: number | undefined) => void>();

    /** Not awaited: the application does not wait for the backend's answers. */
    onStart(): void {
        this.start().catch(e => console.error('nornForge: the runner did not start', e));
    }

    protected async start(): Promise<void> {
        this.chosenProject = await this.storage.getData<string>(PROJECT_KEY, '');
        this.ports = await this.service.getUserState<{ [folder: string]: { path: string, label: string } }>(PORTS_KEY, {});
        this.taskWatcher.onTaskExit(e => {
            const waiter = this.exitWaiters.get(e.taskId);
            if (waiter) {
                this.exitWaiters.delete(e.taskId);
                waiter(e.code);
            } else {
                this.exits.set(e.taskId, e.code);       // before runTask told us its id
            }
        });
        this.editorManager.onCurrentEditorChanged(() => this.changed());
        this.workspaceService.onWorkspaceChanged(() => this.refreshProjects());
        await this.workspaceService.roots;
        await this.refreshProjects();
        await this.prepareProjects();
        await this.openPending();
        // The tools each project's board needs, offered once per board and window.
        for (const board of new Set(this.projects.map(p => p.board).filter(Boolean))) {
            this.tools.ensure(board).catch(e => console.error('nornForge: the tools were not checked', e));
        }
        // The editor's index from the SDK as it is now (it may have been updated since).
        for (const p of this.projects) {
            this.service.updateCompileDatabase(p.folder).catch(() => undefined);
        }
        await this.checkClangd();
    }

    /** Every project pinned to its release and that release here; a project of before the
        releases is pinned to the one it used, and the user is told. */
    protected async prepareProjects(): Promise<void> {
        let moved = false;
        for (const p of this.projects) {
            const progress = await this.messages.showProgress({ text: `nornRTOS for ${p.name}...` });
            try {
                const r = await this.service.prepareProject(p.folder);
                moved = moved || r.moved;
                if (r.problem) {
                    this.messages.warn(`${p.name}: ${r.problem}`);
                } else if (r.pinned) {
                    this.messages.info(`${p.name} now builds with nornRTOS ${r.version} until you change it (nornForge: Change nornRTOS Version).`);
                } else if (r.fetched) {
                    this.messages.info(`nornRTOS ${r.version}, which ${p.name} builds with, was fetched.`);
                }
            } finally {
                progress.cancel();
            }
        }
        if (moved) {
            // Theia read the project's settings and tasks before .theia became .norn: once
            // more, from .norn. Only the first time an older project is opened.
            this.messages.info('The project\'s settings and tasks moved from .theia to .norn; the window reloads.');
            setTimeout(() => this.windowService.reload(), 1500);
            return;
        }
        if (this.projects.length > 0) {
            await this.refreshProjects();
            this.latest = (await this.service.getSdkInfo()).versions[0] ?? '';
            this.changed();
        }
    }

    /** The project's release to another one. */
    async changeVersion(): Promise<void> {
        const p = await this.needProject();
        if (!p) {
            return;
        }
        const sdk = await this.service.getSdkInfo();
        if (sdk.versions.length === 0) {
            this.messages.warn(sdk.problem ?? 'No nornRTOS release is known: is there a network?');
            return;
        }
        const pick = await this.quickPick.show(sdk.versions.map((v, i) => ({
            label: v, id: v,
            description: [v === p.version ? 'this project\'s' : '', i === 0 ? 'the newest' : ''].filter(Boolean).join(', ')
        })), { placeholder: `The nornRTOS release ${p.name} builds with${p.version ? ` (now ${p.version})` : ' (now a tree of its own)'}` });
        if (!pick?.id || pick.id === p.version) {
            return;
        }
        const progress = await this.messages.showProgress({ text: `${p.name} to nornRTOS ${pick.id}...` });
        try {
            await this.service.setProjectVersion(p.folder, pick.id);
            this.messages.info(`${p.name} builds with nornRTOS ${pick.id} now. Build it to see that it still does.`);
        } catch (e) {
            this.messages.error(`${p.name} was not changed: ${e instanceof Error ? e.message : e}`);
        } finally {
            progress.cancel();
        }
        await this.refreshProjects();
    }

    /** A file to open in the window the workspace switch reloads (the new project's main.c).
        In the user's state: the browser's storage is the workspace's, and the workspace changes. */
    openAfterReload(file: string): Promise<void> {
        return this.service.setUserState(OPEN_KEY, file);
    }

    protected async openPending(): Promise<void> {
        const file = await this.service.getUserState<string>(OPEN_KEY, '');
        if (file && this.projects.some(p => new URI(p.folder).isEqualOrParent(new URI(file)))) {
            await this.appState.reachedState('ready');   // after the window's layout is restored, which would close it again
            await this.service.setUserState(OPEN_KEY, '');
            await this.editorManager.open(new URI(file));
        }
    }

    /** Completion and go to definition come from clangd, a program the IDE does not carry. */
    protected async checkClangd(): Promise<void> {
        if (this.projects.length === 0 || await this.service.getUserState<boolean>(CLANGD_KEY, false) || await this.service.findClangd()) {
            return;
        }
        const off = 'Do not say again';
        const answer = await this.messages.warn(
            'clangd is not installed, so the editor has no completion or go to definition for C. '
            + 'Install it (Debian, Ubuntu: sudo apt install clangd) and reload the window.', off);
        if (answer === off) {
            await this.service.setUserState(CLANGD_KEY, true);
        }
    }

    async refreshProjects(): Promise<void> {
        const roots = this.workspaceService.tryGetRoots().map(r => r.resource.toString());
        this.projects = roots.length > 0 ? await this.service.findProjects(roots) : [];
        this.changed();
    }

    /** The project the buttons act on: the one of the file in the editor, else the one chosen, else the only one. */
    get project(): ProjectInfo | undefined {
        const editor = this.editorManager.currentEditor;
        if (editor) {
            const file = editor.editor.uri;
            const mine = this.projects.find(p => new URI(p.folder).isEqualOrParent(file));
            if (mine) {
                return mine;
            }
        }
        return this.projects.find(p => p.folder === this.chosenProject) ?? (this.projects.length === 1 ? this.projects[0] : undefined);
    }

    get hasProjects(): boolean {
        return this.projects.length > 0;
    }

    get portText(): string {
        return this.portPath ? this.portLabel || this.portPath : 'Port: the board\'s default';
    }

    get portTooltip(): string {
        return this.portPath
            ? `Serial port of ${this.project?.name ?? 'the project'}: ${this.portPath}. Click to choose another.`
            : 'Serial port: the SDK\'s default for the board. Click to choose one.';
    }

    projectText(p: ProjectInfo): string {
        return `${p.name} · ${boardInfo(p.board).label}`;
    }

    setProject(project: ProjectInfo): void {
        this.chosenProject = project.folder;
        this.storage.setData(PROJECT_KEY, project.folder);
        this.changed();
    }

    protected changed(): void {
        // The project the AI's tools answer about (the MCP server reads it per call).
        const folder = this.project ? new URI(this.project.folder).path.fsPath() : '';
        if (folder !== this.sharedProject) {
            this.sharedProject = folder;
            this.service.setUserState('nornforge.currentProject', folder).catch(() => undefined);
        }
        this.updateStatusBar();
        this.onDidChangeEmitter.fire();
    }

    protected updateStatusBar(): void {
        if (!this.hasProjects) {
            this.statusBar.removeElement('nornforge-project');
            this.statusBar.removeElement('nornforge-port');
            this.statusBar.removeElement('nornforge-version');
            return;
        }
        const p = this.project;
        this.statusBar.setElement('nornforge-project', {
            text: `$(chip) ${p ? this.projectText(p) : 'nornRTOS: choose a project'}`,
            tooltip: 'The nornRTOS project the toolbar\'s buttons act on. Click to choose another.',
            alignment: StatusBarAlignment.LEFT,
            priority: 20,
            command: NornForgeRunCommands.SELECT_PROJECT.id
        });
        if (p) {
            const newer = p.version && this.latest && this.latest !== p.version && compareReleases(this.latest, p.version) < 0;
            this.statusBar.setElement('nornforge-version', {
                text: `$(tag) nornRTOS ${p.version || 'tree of its own'}${newer ? ` (${this.latest} is out)` : ''}`,
                tooltip: p.version ? `${p.name} builds with nornRTOS ${p.version}. Click to change.` : `${p.name} builds with the tree its Makefile names (NORN_RTOS).`,
                alignment: StatusBarAlignment.LEFT,
                priority: 18,
                command: NornForgeRunCommands.CHANGE_VERSION.id
            });
        } else {
            this.statusBar.removeElement('nornforge-version');
        }
        this.statusBar.setElement('nornforge-port', {
            text: `$(debug-disconnect) ${this.portText}`,
            tooltip: this.portTooltip,
            alignment: StatusBarAlignment.LEFT,
            priority: 19,
            command: NornForgeRunCommands.SELECT_PORT.id
        });
    }

    async selectProject(): Promise<ProjectInfo | undefined> {
        await this.refreshProjects();
        if (this.projects.length === 0) {
            this.messages.info('There is no nornRTOS project in the workspace: File > New > New nornRTOS Project...');
            return undefined;
        }
        const items: QuickPickItem[] = this.projects.map(p => ({ label: this.projectText(p), description: new URI(p.folder).path.fsPath(), id: p.folder }));
        const pick = await this.quickPick.show(items, { placeholder: 'The project the buttons act on' });
        const project = this.projects.find(p => p.folder === pick?.id);
        if (project) {
            this.setProject(project);
        }
        return project;
    }

    async selectPort(): Promise<void> {
        const project = await this.needProject();        // the port is the project's own
        if (!project) {
            return;
        }
        const ports = await this.service.listSerialPorts();
        const auto: QuickPickItem = { label: 'The board\'s default', description: 'what the SDK uses for the board', id: '' };
        const items: QuickPickItem[] = [auto, ...ports.map(p => ({
            label: p.label, description: p.device && p.device !== p.path ? p.device : '', detail: p.path, id: p.path
        }))];
        const hint = this.project ? UPLOAD_HINTS[this.project.board] : undefined;
        if (ports.length === 0 && hint && /BOOTSEL|BOOT0/.test(hint)) {
            this.messages.info(`No serial port found. ${hint}`);       // a USB board that runs no nornRTOS console
        }
        const pick = await this.quickPick.show(items, {
            placeholder: ports.length === 0 ? 'No serial port found: is the board connected?' : `The serial port of ${project.name} (upload and monitor)`
        });
        if (pick) {
            this.setPort(pick.id ?? '', pick.id ? pick.label : '');
        }
    }

    protected setPort(path: string, label: string): void {
        const p = this.project;
        if (!p) {
            return;
        }
        if (path) {
            this.ports[p.folder] = { path, label };
        } else {
            delete this.ports[p.folder];
        }
        this.service.setUserState(PORTS_KEY, this.ports);
        this.changed();
    }

    /** The project, asked for when it is not clear. */
    async needProject(): Promise<ProjectInfo | undefined> {
        if (this.projects.length === 0) {
            await this.refreshProjects();
        }
        return this.project ?? this.selectProject();
    }

    async build(): Promise<boolean> {
        const p = await this.needProject();
        if (!p) {
            return false;
        }
        const ok = await this.make(p, 'build', ['make']);
        this.service.updateCompileDatabase(p.folder).catch(() => undefined);     // the editor's index follows the build
        if (ok) {
            this.onDidBuildEmitter.fire(p);
        }
        return ok;
    }

    async upload(): Promise<boolean> {
        const p = await this.needProject();
        if (!p) {
            return false;
        }
        const ok = await this.make(p, 'upload', [this.uploadCommand(p)], true);
        this.afterUpload(p, ok);
        return ok;
    }

    /** A failed upload: how the board is made ready for one, beside the task's output. */
    protected afterUpload(p: ProjectInfo, ok: boolean): void {
        const hint = UPLOAD_HINTS[p.board];
        if (!ok && hint) {
            this.messages.warn(`${p.name} was not uploaded (the task's output says why). ${hint}`);
        }
    }

    async buildAndUpload(): Promise<boolean> {
        const p = await this.needProject();
        if (!p) {
            return false;
        }
        const ok = await this.make(p, 'build and upload', ['make', this.uploadCommand(p)], true);
        this.onDidBuildEmitter.fire(p);           // built also when the upload failed; the report says when it was linked
        this.afterUpload(p, ok);
        return ok;
    }

    /** Build for the debugger (make DEBUG=1), then the emulator with its GDB stub and the
        board's GDB through the GDB extension: breakpoints, stepping, variables, the call
        stack. ESP32 in QEMU, the AVR in simavr; the board's console in the Debug Console. */
    async debug(): Promise<void> {
        const p = await this.needProject();
        if (!p) {
            return;
        }
        // A board without an emulator of its own runs as the SDK's test bench of its port.
        const standIn = EMULATOR_STAND_IN[p.board];
        if (standIn) {
            this.messages.info(`The ${boardInfo(p.board).label} has no emulator of its own: ${p.name} runs in QEMU as ${standIn.label}. `
                + 'The kernel and your code are there; the USB console, Wi-Fi and the PIO are not (the console is a UART in QEMU).');
        }
        // avr-gdb (the distribution's 15.0) stops at an internal error on every array of
        // avr-gcc 7.3's default debug information; with DWARF 4 named it reads them.
        const dwarf = boardInfo(p.board).arch === 'avr' ? ' EXTRA_CFLAGS=-gdwarf-4' : '';
        if (!(await this.make(p, 'build for the debugger', [`make DEBUG=1${standIn ? ` BOARD=${standIn.board}` : ''}${dwarf}`]))) {
            if (standIn) {
                this.messages.warn(`${p.name} did not build for ${standIn.board}: a module of the board alone (nornWIFI) cannot run there. Debugging on the board comes later.`);
            }
            return;
        }
        const result = await this.service.emulatorDebugConfiguration(p.folder, standIn?.board);
        if (!result.configuration) {
            this.messages.warn(`${p.name} cannot be debugged in an emulator: ${result.problem}`);
            if (/not installed/.test(result.problem ?? '')) {
                await this.tools.ensure(p.board, true);
            }
            return;
        }
        const configuration = result.configuration as DebugConfiguration;
        await this.debugManager.start({ name: configuration.name, configuration, workspaceFolderUri: p.folder });
    }

    /** make flash writes what is built without building; a project from before it had flash, upload. */
    protected uploadCommand(p: ProjectInfo): string {
        return `make ${p.hasFlash ? 'flash' : 'upload'}${this.portPath ? ' PORT=' + shellQuote(this.portPath) : ''}`;
    }

    /** One task, the commands one after the other, stopping at the first that fails. The
        serial monitors let go of their ports for an upload (two programs on one port lose
        bytes to each other) and go on afterwards, in the same terminal. */
    protected async make(p: ProjectInfo, what: string, commands: string[], usesPort = false): Promise<boolean> {
        const paused = usesPort ? await this.service.pauseMonitors() : 0;
        try {
            return await this.runTask(p, what, commands);
        } finally {
            if (paused > 0) {
                await this.service.resumeMonitors();
            }
        }
    }

    protected async runTask(p: ProjectInfo, what: string, commands: string[]): Promise<boolean> {
        const info = await this.taskService.runTask({
            label: `${p.name}: ${what}`,
            type: 'shell',
            command: commands.join(' && '),
            options: { cwd: new URI(p.folder).path.fsPath() },
            problemMatcher: [GCC_PROBLEM_MATCHER],
            presentation: { reveal: RevealKind.Always, panel: PanelKind.Shared, clear: true, showReuseMessage: false, focus: false },
            _scope: TaskScope.Workspace,
            _source: 'nornForge'
        });
        if (!info) {
            return false;
        }
        return await this.exitOf(info.taskId) === 0;
    }

    protected exitOf(taskId: number): Promise<number | undefined> {
        if (this.exits.has(taskId)) {
            const code = this.exits.get(taskId);
            this.exits.delete(taskId);
            return Promise.resolve(code);
        }
        return new Promise(resolve => this.exitWaiters.set(taskId, resolve));
    }

    /** The monitor: shown if it is open, else opened on the chosen port, or on the only port
        there is, or on one the user picks. */
    async toggleMonitor(): Promise<void> {
        if (this.monitor) {
            this.terminalService.open(this.monitor.widget, { mode: 'activate' });
            return;
        }
        let path = this.portPath;
        let label = this.portLabel;
        if (!path) {
            const ports = await this.service.listSerialPorts();
            let port: SerialPortInfo | undefined = ports.length === 1 ? ports[0] : undefined;
            if (ports.length === 0) {
                this.messages.warn('No serial port found: is the board connected?');
                return;
            }
            if (!port) {
                const pick = await this.quickPick.show(ports.map(x => ({ label: x.label, description: x.device, detail: x.path, id: x.path })),
                    { placeholder: 'Which port is the board on?' });
                port = ports.find(x => x.path === pick?.id);
            }
            if (!port) {
                return;
            }
            path = port.path;
            label = port.label;
        }
        await this.openMonitor(path, label);
    }

    /** The monitor's settings for a project: its .norn/settings.json, else the user's, else the defaults. */
    monitorOptions(p: ProjectInfo | undefined): MonitorOptions {
        const get = <T>(key: string, fallback: T): T => this.preferences.get<T>(`nornforge.monitor.${key}`, fallback, p?.folder);
        const d = DEFAULT_MONITOR_OPTIONS;
        return {
            baud: get('baud', d.baud), timestamps: get('timestamps', d.timestamps), lineMode: get('lineMode', d.lineMode),
            lineEnding: get('lineEnding', d.lineEnding), log: get('log', d.log)
        };
    }

    /** The port of the open monitor, for the plotter. */
    get monitorPort(): string | undefined {
        return this.monitor?.port;
    }

    /** The monitor's settings, one at a time, written to the project's .norn/settings.json;
        an open monitor starts again with them. */
    async monitorSettings(): Promise<void> {
        const p = await this.needProject();
        if (!p) {
            return;
        }
        for (;;) {
            const o = this.monitorOptions(p);
            const onOff = (b: boolean) => b ? 'on' : 'off';
            const pick = await this.quickPick.show([
                { label: `Baud rate: ${o.baud}`, description: 'the console\'s speed; nornRTOS: UART_BAUD_DEFAULT, 115200', id: 'baud' },
                { label: `Timestamps: ${onOff(o.timestamps)}`, description: 'the time before each line (Ctrl+T in the monitor)', id: 'timestamps' },
                { label: `Line mode: ${onOff(o.lineMode)}`, description: 'edit a line here and send it with Enter (Ctrl+E); off: each key at once', id: 'lineMode' },
                { label: `Enter sends: ${o.lineEnding}`, description: 'in line mode', id: 'lineEnding' },
                { label: `Log to a file: ${onOff(o.log)}`, description: 'logs/serial-<date>.log in the project, each line with its time', id: 'log' }
            ], { placeholder: `The serial monitor of ${p.name}: choose what to change (Escape: done)` });
            if (!pick) {
                return;
            }
            let value: unknown;
            if (pick.id === 'baud') {
                const baud = await this.quickPick.show(MONITOR_BAUDS.map(b => ({ label: String(b), description: b === o.baud ? 'now' : '', id: String(b) })),
                    { placeholder: 'Baud rate' });
                if (!baud) {
                    continue;
                }
                value = Number(baud.id);
            } else if (pick.id === 'lineEnding') {
                value = { CR: 'LF', LF: 'CRLF', CRLF: 'CR' }[o.lineEnding];
            } else {
                value = !(o as unknown as { [k: string]: boolean })[pick.id!];
            }
            await this.preferences.set(`nornforge.monitor.${pick.id}`, value, PreferenceScope.Folder, p.folder);
            if (this.monitor) {
                const { port } = this.monitor;
                const label = this.portLabel && this.portPath === port ? this.portLabel : port;
                this.monitor.widget.dispose();
                await new Promise(resolve => setTimeout(resolve, 300));
                await this.openMonitor(port, label);
            }
        }
    }

    protected async openMonitor(path: string, label: string): Promise<void> {
        const p = this.project;
        const options = this.monitorOptions(p);
        const launch = await this.service.monitorLaunch(path, options, p?.folder);
        const widget = await this.terminalService.newTerminal({
            title: `Monitor: ${label || path} (${options.baud})`,
            shellPath: launch.shellPath,
            shellArgs: launch.shellArgs,
            env: launch.env,
            destroyTermOnClose: true,
            useServerTitle: false
        });
        await widget.start();
        this.terminalService.open(widget, { mode: 'activate' });
        this.monitor = { widget, port: path };
        widget.onDidDispose(() => {
            if (this.monitor?.widget === widget) {
                this.monitor = undefined;
                this.changed();
            }
        });
        this.changed();
    }
}

function shellQuote(s: string): string {
    return /^[\w@%+=:,./-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'";
}

/** v1.2.3 before v1.2.4: negative when a is the newer (as node/sdk-versions.ts sorts). */
function compareReleases(a: string, b: string): number {
    const n = (v: string) => (/^v(\d+)\.(\d+)\.(\d+)/.exec(v) ?? []).slice(1).map(Number);
    const [x, y] = [n(a), n(b)];
    for (let i = 0; i < 3; i++) {
        if ((x[i] ?? 0) !== (y[i] ?? 0)) {
            return (y[i] ?? 0) - (x[i] ?? 0);
        }
    }
    return 0;
}
