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
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { NornForgeService } from '../common/protocol';
import { NewProjectDialog } from './new-project-dialog';
import { NornForgeRunner } from './nornforge-runner';

const LOCATION_KEY = 'nornforge.projectsLocation';

export namespace NornForgeCommands {
    export const NEW_PROJECT: Command = { id: 'nornforge.newProject', category: 'nornForge', label: 'New nornRTOS Project...' };
    export const UPDATE_SDK: Command = { id: 'nornforge.updateSdk', category: 'nornForge', label: 'Fetch the Newest nornRTOS Release' };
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
        const progress = await this.messageService.showProgress({ text: 'Looking for the newest nornRTOS release...' });
        try {
            const sdk = await this.service.updateSdk();
            if (sdk.problem) {
                this.messageService.warn(sdk.problem);
            } else {
                this.messageService.info(`nornRTOS ${sdk.version} is the newest release; new projects are made with it. Projects keep theirs until you change it.`);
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

        // Where: a folder of its own under the location (remembered), opened as the workspace.
        const location = await this.service.getUserState<string>(LOCATION_KEY, '') || await this.service.defaultProjectsDir();
        const answer = await new NewProjectDialog(sdk, location, {
            browse: current => this.browseFolder(current),
            check: (parent, name) => this.service.checkLocation(parent, name)
        }).open();
        if (!answer) {
            return;
        }
        await this.service.setUserState(LOCATION_KEY, answer.location);
        try {
            const created = await this.service.createProject(answer.location, answer.options);
            await this.runner.openAfterReload(created.mainFile);
            this.workspaceService.open(new URI(created.folder), { preserveWindow: true });
        } catch (e) {
            this.messageService.error(`The project was not created: ${e instanceof Error ? e.message : e}`);
        }
    }

    protected async browseFolder(current: string): Promise<string | undefined> {
        let start;
        try {
            start = await this.fileService.resolve(URI.fromFilePath(current));
        } catch {
            start = undefined;                      // not there yet: the dialog's own start
        }
        const chosen = await this.fileDialogService.showOpenDialog({
            title: 'The folder the project\'s folder is made in', canSelectFolders: true, canSelectFiles: false, openLabel: 'Select'
        }, start);
        return chosen ? chosen.path.fsPath() : undefined;
    }
}
