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
import { BrowserWindow, app, nativeImage, screen } from '@theia/core/electron-shared/electron';
import * as fs from 'fs';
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

/**
 * Run from an AppImage, nornForge puts itself in the desktop's application menu: a
 * nornforge.desktop and its icon (several sizes) under ~/.local/share, the entry pointing
 * at the AppImage where it is now (rewritten when it moves). The window's Wayland app id
 * is nornforge (desktopName of the application's package.json), so the dock shows the
 * icon too. Left alone when the .deb is installed: its own entry is the one.
 */
@injectable()
export class NornForgeAppImageMenu implements ElectronMainApplicationContribution {

    onStart(): void {
        const appImage = process.env.APPIMAGE;
        if (os.platform() !== 'linux' || !appImage || fs.existsSync('/usr/share/applications/nornforge.desktop')) {
            return;
        }
        try {
            const share = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'));
            const desktop = path.join(share, 'applications', 'nornforge.desktop');
            // The icon by its path: COSMIC reads no icon theme under ~/.local/share/icons
            // without an index.theme, so the name alone shows the generic icon there.
            const iconFile = path.join(share, 'icons', 'hicolor', '512x512', 'apps', 'nornforge.png');
            const entry = [
                '[Desktop Entry]',
                'Name=nornForge',
                'Comment=The IDE of nornRTOS',
                `Exec="${appImage}" %U`,
                'Terminal=false',
                'Type=Application',
                `Icon=${iconFile}`,
                'StartupWMClass=nornForge',
                'Categories=Development;IDE;',
                'X-nornForge-AppImage=true',
                ''
            ].join('\n');
            const old = fs.existsSync(desktop) ? fs.readFileSync(desktop, 'utf8') : undefined;
            if (old === entry) {
                return;                                         // in the menu already, from here
            }
            if (old !== undefined && !old.includes('X-nornForge-AppImage=true')) {
                return;                                         // an entry the user made: theirs
            }
            const icon = nativeImage.createFromPath(path.join(__dirname, '../../resources/icons/WindowIcon/512-512.png'));
            if (!icon.isEmpty()) {
                for (const size of [16, 32, 48, 64, 128, 256, 512]) {
                    const dir = path.join(share, 'icons', 'hicolor', `${size}x${size}`, 'apps');
                    fs.mkdirSync(dir, { recursive: true });
                    fs.writeFileSync(path.join(dir, 'nornforge.png'), (size === 512 ? icon : icon.resize({ width: size, height: size, quality: 'best' })).toPNG());
                }
            }
            fs.mkdirSync(path.dirname(desktop), { recursive: true });
            fs.writeFileSync(desktop, entry);
            console.info(`nornForge: added to the application menu (${desktop})`);
        } catch (e) {
            console.warn('nornForge: the application menu entry was not written', e);
        }
    }
}

export default new ContainerModule(bind => {
    bind(NornForgeAppImageMenu).toSelf().inSingletonScope();
    bind(ElectronMainApplicationContribution).toService(NornForgeAppImageMenu);
    bind(NornForgeWindowIcon).toSelf().inSingletonScope();
    bind(ElectronMainApplicationContribution).toService(NornForgeWindowIcon);
});
