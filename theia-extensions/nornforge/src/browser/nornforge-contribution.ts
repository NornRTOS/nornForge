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
 * nornForge: the commands and where they are found.
 *   File > New nornRTOS Project...   the guide
 *   nornForge: Update nornRTOS SDK   the newest public nornRTOS, now
 ********************************************************************************/

import { Command, CommandContribution, CommandRegistry, CommandService, MenuContribution, MenuModelRegistry, MessageService } from '@theia/core';
import { CommonMenus } from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { EditorManager } from '@theia/editor/lib/browser';
import { FileDialogService } from '@theia/filesystem/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { FileNavigatorCommands } from '@theia/navigator/lib/browser/navigator-contribution';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { NornForgeService } from '../common/protocol';
import { NewProjectDialog } from './new-project-dialog';
import { NornForgeRunner } from './nornforge-runner';

export namespace NornForgeCommands {
    export const NEW_PROJECT: Command = { id: 'nornforge.newProject', category: 'nornForge', label: 'New nornRTOS Project...' };
    export const UPDATE_SDK: Command = { id: 'nornforge.updateSdk', category: 'nornForge', label: 'Update nornRTOS SDK' };
}

@injectable()
export class NornForgeContribution implements CommandContribution, MenuContribution {

    @inject(NornForgeService) protected readonly service: NornForgeService;
    @inject(WorkspaceService) protected readonly workspaceService: WorkspaceService;
    @inject(FileService) protected readonly fileService: FileService;
    @inject(FileDialogService) protected readonly fileDialogService: FileDialogService;
    @inject(MessageService) protected readonly messageService: MessageService;
    @inject(EditorManager) protected readonly editorManager: EditorManager;
    @inject(CommandService) protected readonly commandService: CommandService;
    @inject(NornForgeRunner) protected readonly runner: NornForgeRunner;

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(NornForgeCommands.NEW_PROJECT, { execute: () => this.newProject() });
        commands.registerCommand(NornForgeCommands.UPDATE_SDK, { execute: () => this.updateSdk() });
    }

    registerMenus(menus: MenuModelRegistry): void {
        menus.registerMenuAction(CommonMenus.FILE_NEW, { commandId: NornForgeCommands.NEW_PROJECT.id, label: 'New nornRTOS Project...', order: 'a00' });
    }

    protected async updateSdk(): Promise<void> {
        const progress = await this.messageService.showProgress({ text: 'Fetching the newest public nornRTOS...' });
        try {
            const sdk = await this.service.updateSdk();
            if (sdk.problem) {
                this.messageService.warn(sdk.problem);
            } else {
                this.messageService.info(`nornRTOS ${sdk.version} is installed at ${sdk.path}.`);
            }
        } finally {
            progress.cancel();
        }
    }

    protected async newProject(): Promise<void> {
        // The SDK first: the guide offers its boards. At the first start this is the clone.
        const progress = await this.messageService.showProgress({ text: 'Looking at the nornRTOS SDK...' });
        let sdk;
        try {
            sdk = await this.service.getSdkInfo();
            if (!sdk.path) {
                sdk = await this.service.updateSdk();
            }
        } finally {
            progress.cancel();
        }
        if (!sdk.path || sdk.boards.length === 0) {
            this.messageService.error(sdk.problem ?? 'There is no nornRTOS SDK, and it could not be fetched.');
            return;
        }

        // Where: in the open workspace, or in a folder the user picks, which is then opened.
        const roots = this.workspaceService.tryGetRoots();
        let parent: URI | undefined = roots.length > 0 ? roots[0].resource : undefined;
        const inWorkspace = parent !== undefined;
        if (!parent) {
            parent = await this.fileDialogService.showOpenDialog({
                title: 'Folder to create the nornRTOS project in', canSelectFolders: true, canSelectFiles: false, openLabel: 'Select'
            });
            if (!parent) {
                return;
            }
        }
        const stat = await this.fileService.resolve(parent);
        const existing = (stat.children ?? []).map(c => c.name);

        const options = await new NewProjectDialog(sdk, existing).open();
        if (!options) {
            return;
        }
        try {
            // Outside a workspace the project folder becomes the workspace, tasks.json in it.
            const workspaceRoot = inWorkspace ? parent : parent.resolve(options.name);
            const created = await this.service.createProject(parent.toString(), workspaceRoot.toString(), options);
            if (inWorkspace) {
                await this.runner.refreshProjects();
                await this.commandService.executeCommand(FileNavigatorCommands.REFRESH_NAVIGATOR.id);
                await this.commandService.executeCommand(FileNavigatorCommands.REVEAL_IN_NAVIGATOR.id, new URI(created.folder));
                await this.editorManager.open(new URI(created.mainFile));
            } else {
                this.workspaceService.open(new URI(created.folder));
            }
        } catch (e) {
            this.messageService.error(`The project was not created: ${e instanceof Error ? e.message : e}`);
        }
    }
}
