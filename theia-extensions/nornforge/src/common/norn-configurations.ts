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
 * A project's own settings, tasks and launch configurations live in .norn/ (settings.json,
 * tasks.json, launch.json). Theia looks for them in a list of folders and writes new ones
 * to the first; .norn comes first, .theia and .vscode are still read, so a project of
 * before (or one from VS Code) keeps working. Bound in the frontend and in the backend.
 ********************************************************************************/

import { injectable } from '@theia/core/shared/inversify';
import { PreferenceConfigurations } from '@theia/core/lib/common/preferences/preference-configurations';

export const NORN_CONFIG_FOLDER = '.norn';

@injectable()
export class NornPreferenceConfigurations extends PreferenceConfigurations {

    override getPaths(): string[] {
        return [NORN_CONFIG_FOLDER, '.theia', '.vscode'];
    }
}
