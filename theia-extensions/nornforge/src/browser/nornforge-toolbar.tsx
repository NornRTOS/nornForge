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
 * nornForge in the main toolbar, in its middle: Build, Upload, Build and Upload and the
 * serial monitor as buttons, then the project and the serial port as two buttons that
 * show what they are set to and open a choice. Defaults for a toolbar that is new; a
 * toolbar the user already has gets the group once, at the front of its middle.
 ********************************************************************************/

import { CommandContribution, CommandRegistry } from '@theia/core';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { FrontendApplicationStateService } from '@theia/core/lib/browser/frontend-application-state';
import * as React from '@theia/core/shared/react';
import { inject, injectable, optional, postConstruct } from '@theia/core/shared/inversify';
import { AbstractToolbarContribution } from '@theia/toolbar/lib/browser/abstract-toolbar-contribution';
import { ToolbarDefaults } from '@theia/toolbar/lib/browser/toolbar-defaults';
import { DeflatedToolbarTree, ToolbarAlignment, ToolbarItemDeflated } from '@theia/toolbar/lib/browser/toolbar-interfaces';
import { ToolbarStorageProvider } from '@theia/toolbar/lib/browser/toolbar-storage-provider';
import { NornForgeService } from '../common/protocol';
import { NornForgeRunCommands, NornForgeRunner } from './nornforge-runner';

export const NORNFORGE_TOOLBAR_STATUS = 'nornforge.toolbar.status';

const button = (c: { id: string, label?: string, iconClass?: string }, tooltip: string): ToolbarItemDeflated =>
    ({ id: c.id, command: c.id, icon: c.iconClass, tooltip });

/** The groups nornForge puts in the toolbar's middle. */
export const NORNFORGE_TOOLBAR_GROUPS: ToolbarItemDeflated[][] = [
    [
        button(NornForgeRunCommands.BUILD, 'Build: compile the project and the kernel (make)'),
        button(NornForgeRunCommands.UPLOAD, 'Upload: write the image that is built to the board, without building'),
        button(NornForgeRunCommands.BUILD_UPLOAD, 'Build and Upload'),
        button(NornForgeRunCommands.MONITOR, 'Serial Monitor: the board\'s console'),
        button(NornForgeRunCommands.LIVE, 'nornRTOS Live: the tasks, CPU load and stacks on the board (nosh)'),
        button(NornForgeRunCommands.PLOTTER, 'Serial Plotter: the lines of numbers the board sends, as a chart'),
        button(NornForgeRunCommands.DEBUG, 'Debug in the Emulator: breakpoints and stepping in QEMU (ESP32) or simavr (AVR)')
    ],
    [{ id: NORNFORGE_TOOLBAR_STATUS, group: 'contributed' }]
];

export function nornForgeToolbarDefaults(): DeflatedToolbarTree {
    const tree = ToolbarDefaults();
    tree.items[ToolbarAlignment.CENTER] = NORNFORGE_TOOLBAR_GROUPS.map(g => [...g]);
    return tree;
}

/** The project and the port, as buttons that say what they are set to. */
@injectable()
export class NornForgeToolbarStatus extends AbstractToolbarContribution {

    @inject(NornForgeRunner) protected readonly runner: NornForgeRunner;

    id = NORNFORGE_TOOLBAR_STATUS;

    @postConstruct()
    protected init(): void {
        this.runner.onDidChange(() => this.didChangeEmitter.fire());
    }

    render(): React.ReactNode {
        const p = this.runner.project;
        return <div className='nornforge-toolbar-status'>
            <div className='nornforge-toolbar-button' role='button' tabIndex={0}
                title='The nornRTOS project the buttons act on. Click to choose another.'
                onClick={() => this.commandService.executeCommand(NornForgeRunCommands.SELECT_PROJECT.id)}>
                <i className='codicon codicon-chip' />
                <span>{p ? this.runner.projectText(p) : this.runner.hasProjects ? 'Choose a project' : 'No nornRTOS project'}</span>
            </div>
            <div className='nornforge-toolbar-button' role='button' tabIndex={0}
                title={this.runner.portTooltip}
                onClick={() => this.commandService.executeCommand(NornForgeRunCommands.SELECT_PORT.id)}>
                <i className='codicon codicon-debug-disconnect' />
                <span>{this.runner.portText}</span>
            </div>
        </div>;
    }
}

/** The commands, and the group into a toolbar the user already has, once. */
@injectable()
export class NornForgeRunContribution implements CommandContribution, FrontendApplicationContribution {

    @inject(NornForgeRunner) protected readonly runner: NornForgeRunner;
    @inject(NornForgeService) protected readonly service: NornForgeService;
    @inject(FrontendApplicationStateService) protected readonly appState: FrontendApplicationStateService;
    @inject(ToolbarStorageProvider) @optional() protected readonly toolbarStorage: ToolbarStorageProvider | undefined;

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(NornForgeRunCommands.BUILD, { execute: () => this.runner.build() });
        commands.registerCommand(NornForgeRunCommands.UPLOAD, { execute: () => this.runner.upload() });
        commands.registerCommand(NornForgeRunCommands.BUILD_UPLOAD, { execute: () => this.runner.buildAndUpload() });
        commands.registerCommand(NornForgeRunCommands.MONITOR, { execute: () => this.runner.toggleMonitor() });
        commands.registerCommand(NornForgeRunCommands.MONITOR_SETTINGS, { execute: () => this.runner.monitorSettings() });
        commands.registerCommand(NornForgeRunCommands.SELECT_PORT, { execute: () => this.runner.selectPort() });
        commands.registerCommand(NornForgeRunCommands.SELECT_PROJECT, { execute: () => this.runner.selectProject() });
        commands.registerCommand(NornForgeRunCommands.CHANGE_VERSION, { execute: () => this.runner.changeVersion() });
        commands.registerCommand(NornForgeRunCommands.DEBUG, { execute: () => this.runner.debug() });
    }

    /** Not awaited: the application is ready only after every onStart has returned. */
    onStart(): void {
        this.addToExistingToolbar().catch(e => console.error('nornForge: the toolbar group was not added', e));
    }

    protected async addToExistingToolbar(): Promise<void> {
        const toolbar = this.toolbarStorage;
        if (!toolbar) {
            return;
        }
        await this.appState.reachedState('ready');
        await toolbar.ready;
        const items = toolbar.toolbarItems;
        if (!items) {
            return;
        }
        // The buttons nornForge has offered so far: a button new since then goes into the
        // group once; one the user took out stays out.
        const OFFERED = 'nornforge.toolbar.offered';
        const offered = new Set(await this.service.getUserState<string[]>(OFFERED, []));
        if (await this.service.getUserState<boolean>('nornforge.toolbar.added', false) && offered.size === 0) {
            ['nornforge.build', 'nornforge.upload', 'nornforge.buildUpload', 'nornforge.monitor', NORNFORGE_TOOLBAR_STATUS].forEach(id => offered.add(id));
        }
        const all = NORNFORGE_TOOLBAR_GROUPS.flat();
        const tree = JSON.parse(JSON.stringify(items)) as DeflatedToolbarTree;
        const present = new Set(Object.values(tree.items).flatMap(column => column.flatMap(group => group.map(item => item.id))));
        const fresh = all.filter(i => !offered.has(i.id) && !present.has(i.id));
        if (fresh.length > 0) {
            const center = tree.items[ToolbarAlignment.CENTER].filter(g => g.length > 0);
            const ours = center.find(g => g.some(i => i.id === 'nornforge.build'));
            if (!present.has('nornforge.build') && offered.size === 0) {
                tree.items[ToolbarAlignment.CENTER] = [...NORNFORGE_TOOLBAR_GROUPS.map(g => [...g]), ...center];
            } else if (ours) {
                ours.push(...fresh.filter(i => i.id !== NORNFORGE_TOOLBAR_STATUS));
            } else {
                center.unshift(fresh.filter(i => i.id !== NORNFORGE_TOOLBAR_STATUS));
                tree.items[ToolbarAlignment.CENTER] = center;
            }
            // writeToFile is the provider's own way to change the toolbar (toolbar.json).
            await (toolbar as unknown as { writeToFile(path: string[], value: unknown): Promise<boolean> }).writeToFile([], tree);
        }
        all.forEach(i => offered.add(i.id));
        await this.service.setUserState(OFFERED, [...offered]);
        await this.service.setUserState('nornforge.toolbar.added', true);
    }

}
