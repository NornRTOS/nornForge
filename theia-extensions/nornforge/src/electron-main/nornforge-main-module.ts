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
 * extension did, with nornForge's icon), and a guard for Wayland.
 ********************************************************************************/

import { ContainerModule, injectable } from '@theia/core/shared/inversify';
import { ElectronMainApplication, ElectronMainApplicationContribution } from '@theia/core/lib/electron-main/electron-main-application';
import { BrowserWindow, app, screen } from '@theia/core/electron-shared/electron';
import * as os from 'os';
import * as path from 'path';

/**
 * Wayland: screen.getCursorScreenPoint() takes Electron 38 down (a segfault; Wayland does
 * not tell a program where the pointer is), and Theia asks it where to put a new window
 * (ElectronMainApplication, getDisplayNearestPoint of the cursor). Under Wayland it
 * answers the middle of the primary display instead, so the window opens there; the
 * compositor places windows itself anyway. Installed when the application is ready,
 * before Theia opens its first window; X11 keeps the real one.
 */
function guardCursorPointOnWayland(): void {
    const onWayland = os.platform() === 'linux' && !!process.env.WAYLAND_DISPLAY
        && app.commandLine.getSwitchValue('ozone-platform') !== 'x11';
    if (!onWayland) {
        return;
    }
    app.whenReady().then(() => {
        screen.getCursorScreenPoint = () => {
            const { x, y, width, height } = screen.getPrimaryDisplay().bounds;
            return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
        };
    });
}
guardCursorPointOnWayland();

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
