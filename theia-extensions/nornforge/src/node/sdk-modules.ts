/* eslint-disable @typescript-eslint/tslint/config */
/********************************************************************************
 * Copyright (C) 2026 Tenforward AB.
 *
 * Licensed under the Apache License, Version 2.0; see the LICENSE file of this
 * extension (theia-extensions/nornforge) or http://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 ********************************************************************************/
import * as fs from 'fs';
import * as path from 'path';
import { MODULE_CATALOGUE } from '../common/model';

/** The modules of the catalogue an SDK tree has: modules/<id>/ is there. mk: it has its
    own makefile fragment. nornWIFI runs on the Pico 2 W only with the CYW43 driver. */
export function sdkModules(sdkPath: string): { id: string; mk: boolean; boards?: string[] }[] {
    const found: { id: string; mk: boolean; boards?: string[] }[] = [];
    for (const m of MODULE_CATALOGUE) {
        const dir = path.join(sdkPath, 'modules', m.id);
        // A module of the release that could not be fetched leaves no folder, or an empty one.
        if (!fs.existsSync(dir) || fs.readdirSync(dir).length === 0) {
            continue;
        }
        const entry: { id: string; mk: boolean; boards?: string[] } = { id: m.id, mk: fs.existsSync(path.join(dir, m.mk)) };
        if (m.id === 'nornWIFI') {
            entry.boards = fs.existsSync(path.join(dir, 'cyw43')) ? ['esp32', 'pico2w'] : ['esp32'];
        }
        found.push(entry);
    }
    return found;
}

export function makefileMap(sdkPath: string): { [id: string]: boolean } {
    const map: { [id: string]: boolean } = {};
    for (const m of sdkModules(sdkPath)) {
        map[m.id] = m.mk;
    }
    return map;
}
