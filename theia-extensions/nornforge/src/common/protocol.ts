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
}
