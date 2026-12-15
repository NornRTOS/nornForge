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
 * nornForge: what the browser asks the backend for.
 ********************************************************************************/

import { ProjectOptions, SdkInfo } from './model';
import { ExampleInfo, ExampleProject } from './examples';
import { MemoryReport } from './memory';
import { MonitorOptions } from './monitor';
import { ProjectSettings, SettingsPlan } from './project-settings';
import { ToolState } from './tools';

export const NornForgeService = Symbol('NornForgeService');
export const NORNFORGE_SERVICE_PATH = '/services/nornforge';

export interface CreatedProject {
    /** URI of the project folder. */
    folder: string;
    /** URI of the source file to open. */
    mainFile: string;
}

/** What the debugger's task list needs of a project and its SDK. */
export interface KernelNames {
    tasks: { [id: number]: string };
    waits: { [kind: number]: string };
    /** nornCore's constants (kernel/rtos_kernel.h, rtos.h), with the values of v0.98 where the SDK has none. */
    suspended: number;
    timed: number;
    fill: number;
    terminated: number;
}

export interface TraceConversion {
    /** URI of the .ftrace (Linux's ftrace text, which Trace Compass's kernel analyses read). */
    ftrace: string;
    /** Dumps in the file, whether the one taken arrived whole, its events kept and recorded, its span. */
    dumps: number;
    whole: boolean;
    kept: number;
    events: number;
    spanMs: number;
}

/** A nornRTOS project in the workspace: a folder with an app.mk and a Makefile of nornForge's. */
export interface ProjectInfo {
    /** URI of the folder. */
    folder: string;
    name: string;
    board: string;
    /** Its nornRTOS release (NORNRTOS_VERSION), or '' for a tree of its own. */
    version: string;
    /** The Makefile has `make flash` (upload without building); older projects do not. */
    hasFlash: boolean;
}

/** A serial port of the machine. */
export interface SerialPortInfo {
    /** What is passed as PORT: the stable /dev/serial/by-id name where there is one. */
    path: string;
    /** For people: the device's own name where it has one. */
    label: string;
    /** The device node it is now (/dev/ttyUSB0), or ''. */
    device: string;
}

/** How to start the serial monitor in a terminal. */
export interface MonitorLaunch {
    shellPath: string;
    shellArgs: string[];
    env: { [key: string]: string };
}

export interface NornForgeService {
    /** The installed SDK. Waits for an update that is under way (the one at start-up). */
    getSdkInfo(): Promise<SdkInfo>;
    /** Fetches the newest public nornRTOS, or clones it when there is none. */
    updateSdk(): Promise<SdkInfo>;
    /** Writes a new project in its own folder, <parent>/<name> (parent: a path), and its
        compile_commands.json for the editor. */
    createProject(parent: string, options: ProjectOptions): Promise<CreatedProject>;
    /** Where new projects go unless the user says otherwise: ~/Documents/nornForge, or
        ~/nornForge without a Documents folder. */
    defaultProjectsDir(): Promise<string>;
    /** Whether a folder (a path) exists, and whether there is a project folder of that name in it. */
    checkLocation(parent: string, name: string): Promise<{ parentExists: boolean, taken: boolean }>;
    /** build/compile_commands.json of a project (URI of its folder) from its build, for clangd. */
    updateCompileDatabase(folder: string): Promise<{ files: number, problem?: string }>;
    /** The clangd program the editor's C support needs, or '' when there is none. */
    findClangd(): Promise<string>;
    /** nornForge's own settings of the user, the same in every workspace and window
        (~/.nornforge/nornforge-state.json): the port, the projects' location. */
    getUserState<T>(key: string, fallback: T): Promise<T>;
    /** The tools a board needs (common/tools.ts) and whether they are there. */
    toolsForBoard(board: string): Promise<ToolState[]>;
    /** Downloads and installs one tool (download, venv) under ~/.nornforge/tools. */
    installTool(id: string): Promise<void>;
    /**
     * A project ready to build: pinned to a release (a project of before the versions,
     * which used the one shared SDK, is pinned to the release that SDK has) and that
     * release fetched. Says what it did.
     */
    prepareProject(folder: string): Promise<{ version: string; pinned: boolean; fetched: boolean; moved: boolean; problem?: string }>;
    /** The GDB extension's launch configuration for debugging the project in its emulator
        (after make DEBUG=1), or why there is none. */
    emulatorDebugConfiguration(folder: string, board?: string): Promise<{ configuration?: object, problem?: string }>;
    /** The project to another release: fetched, the Makefile's pin, the editor's index. */
    setProjectVersion(folder: string, version: string): Promise<void>;
    /** Project Settings: the guide's choices for a project (URI of its folder) and the SDK it is pinned to. */
    projectSettings(folder: string): Promise<ProjectSettings & { sdk: SdkInfo }>;
    /** What new settings would write; the files changed by hand wait in .norn/proposed to be compared. */
    planProjectSettings(folder: string, options: ProjectOptions): Promise<SettingsPlan>;
    /** Writes the new settings, except the files named in keep; src/ is never written. */
    applyProjectSettings(folder: string, options: ProjectOptions, keep: string[]): Promise<void>;
    discardProjectSettings(folder: string): Promise<void>;
    /** A file with a dump of nornCore's trace recorder (NTRACE) turned into ftrace text
        beside it, for Trace Compass; the last whole dump when there are several. */
    convertTrace(file: string): Promise<TraceConversion>;
    /** Names for the debugger's task list: the project's tasks (src/), the SDK's wait kinds. */
    kernelNames(folder: string): Promise<KernelNames>;
    /** The Trace Compass server nornForge installs (a tool), and whether it is there. */
    traceServer(): Promise<{ installed: boolean, path: string }>;
    /** nornForge's MCP server (~/.nornforge/nornforge-mcp.js), as a program to start. */
    mcpLaunch(): Promise<{ command: string, args: string[], env: { [key: string]: string } }>;
    /** The memory report of a project's last build (build/<image>.elf and .map), if it is built. */
    memoryReport(folder: string): Promise<MemoryReport | undefined>;
    /** The examples of the installed SDK (examples/*). */
    listExamples(): Promise<{ sdk: SdkInfo, examples: ExampleInfo[] }>;
    /** Copies an example to <location>/<name> as a project for the board. */
    createFromExample(project: ExampleProject): Promise<CreatedProject>;
    setUserState(key: string, value: unknown): Promise<void>;
    /** The nornRTOS projects in these folders (URIs) and up to three levels below them. */
    findProjects(roots: string[]): Promise<ProjectInfo[]>;
    /** The serial ports there are now. */
    listSerialPorts(): Promise<SerialPortInfo[]>;
    /** The serial monitor for this port, as a program for a terminal. */
    monitorLaunch(port: string, options: MonitorOptions, folder?: string): Promise<MonitorLaunch>;
    /** The lines a monitor on this port received after offset (for the plotter); running is false when no monitor has the port. */
    monitorSend(port: string, request: { send: string, prompt: string, count: number }): Promise<boolean>;
    monitorLines(port: string, offset: number): Promise<{ lines: string[], offset: number, running: boolean }>;
    /** Every serial monitor lets go of its port (before an upload); the number of them. */
    pauseMonitors(): Promise<number>;
    /** And opens it again. */
    resumeMonitors(): Promise<void>;
}
