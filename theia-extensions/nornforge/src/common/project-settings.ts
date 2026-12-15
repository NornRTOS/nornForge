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
 * nornForge: a project's settings after it was made. The guide's choices are kept in
 * .norn/nornforge.json, with a checksum of every file the guide owns as it wrote it, so
 * that Project Settings can write those files again and see which of them were changed
 * by hand since. src/ is never written again: an example that follows new settings is
 * put beside it, in .norn/suggested/.
 ********************************************************************************/

import { ProjectOptions } from './model';

/** The record of the guide's choices, in the project. */
export const PROJECT_FILE = '.norn/nornforge.json';
/** The files the guide owns and writes again when the settings change. */
export const MANAGED_FILES = ['include/rtos_config.h', 'app.mk', '.norn/tasks.json', '.norn/settings.json'];
/** Where the files about to be written wait while their differences are shown. */
export const PROPOSED_DIR = '.norn/proposed';
/** The example for the new settings, beside the src/main.c that stays as it is. */
export const SUGGESTED_MAIN = '.norn/suggested/main.c';

export interface ProjectRecord {
    nornforge: 1;
    /** The guide's choices. The network's name and password are not kept here (the
        project may go to git); they are in include/nw_secrets.h. */
    options: ProjectOptions;
    /** sha256 of each file the guide owns, as the guide last wrote it. */
    written: { [path: string]: string };
    /** Made from the SDK's examples/<this>, not by the guide. */
    example?: string;
}

/** The options as they are recorded: without the network's name and password. */
export function recordedOptions(o: ProjectOptions): ProjectOptions {
    return { ...o, network: { ...o.network, ssid: '', password: '' } };
}

/** What writing new settings does to one file. */
export interface SettingsChange {
    /** Relative to the project. */
    path: string;
    /** new: not there yet; update: as the guide wrote it, written again; edited: changed
        by hand since (or never recorded), the difference shown before it is written. */
    status: 'new' | 'update' | 'edited';
    /** URIs: the file, and what would be written (under .norn/proposed). */
    current: string;
    proposed: string;
}

export interface SettingsPlan {
    changes: SettingsChange[];
    /** URI of .norn/suggested/main.c when the example for the new settings differs from
        the old one; src/main.c is not touched. */
    suggestion?: string;
    /** Fewer task slots than before: main.c may start a task at a priority that is gone. */
    fewerSlots?: { before: number; after: number };
}

/** The project's settings as the guide shows them again. */
export interface ProjectSettings {
    options: ProjectOptions;
    /** false: no .norn/nornforge.json (a project of before it); the options were read
        from app.mk and rtos_config.h and the tasks are the guide's defaults. */
    recorded: boolean;
    /** Made from the SDK's examples/<this>: the guide's files are the example's own. */
    example?: string;
}
