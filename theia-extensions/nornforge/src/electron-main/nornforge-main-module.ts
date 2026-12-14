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
 * nornForge in the desktop application's main process: the window's icon on Linux,
 * where an AppImage does not carry the executable's own (as Blueprint's product
 * extension did, with nornForge's icon).
 ********************************************************************************/

import { ContainerModule, injectable } from '@theia/core/shared/inversify';
import { ElectronMainApplication, ElectronMainApplicationContribution } from '@theia/core/lib/electron-main/electron-main-application';
import { BrowserWindow } from '@theia/core/electron-shared/electron';
import * as os from 'os';
import * as path from 'path';

@injectable()
export class NornForgeWindowIcon implements ElectronMainApplicationContribution {

    onStart(application: ElectronMainApplication): void {
        if (os.platform() !== 'linux') {
            return;
        }
        const options = application.config.electron.windowOptions;
        if (options && options.icon === undefined) {
            // The bundle is in lib/backend of the application; the icons in its resources.
            const icon = path.join(__dirname, '../../resources/icons/WindowIcon/512-512.png');
            options.icon = icon;
            for (const window of BrowserWindow.getAllWindows()) {
                window.setIcon(icon);
            }
        }
    }
}

export default new ContainerModule(bind => {
    bind(NornForgeWindowIcon).toSelf().inSingletonScope();
    bind(ElectronMainApplicationContribution).toService(NornForgeWindowIcon);
});
