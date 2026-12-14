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

export const NornForgeService = Symbol('NornForgeService');
export const NORNFORGE_SERVICE_PATH = '/services/nornforge';

export interface CreatedProject {
    /** URI of the project folder. */
    folder: string;
    /** URI of the source file to open. */
    mainFile: string;
}

/** A nornRTOS project in the workspace: a folder with an app.mk and a Makefile of nornForge's. */
export interface ProjectInfo {
    /** URI of the folder. */
    folder: string;
    name: string;
    board: string;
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
    /**
     * Writes a new project.
     * @param parent URI of the folder the project folder is created in.
     * @param workspaceRoot URI of the folder whose .theia/tasks.json gets the project's tasks.
     */
    createProject(parent: string, workspaceRoot: string, options: ProjectOptions): Promise<CreatedProject>;
    /** The nornRTOS projects in these folders (URIs) and up to three levels below them. */
    findProjects(roots: string[]): Promise<ProjectInfo[]>;
    /** The serial ports there are now. */
    listSerialPorts(): Promise<SerialPortInfo[]>;
    /** The serial monitor for this port, as a program for a terminal. */
    monitorLaunch(port: string, baud: number): Promise<MonitorLaunch>;
    /** Every serial monitor lets go of its port (before an upload); the number of them. */
    pauseMonitors(): Promise<number>;
    /** And opens it again. */
    resumeMonitors(): Promise<void>;
}
