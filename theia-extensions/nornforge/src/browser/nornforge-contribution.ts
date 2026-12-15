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
import { CommonMenus, ConfirmDialog, OpenerService, open } from '@theia/core/lib/browser';
import { DiffUris } from '@theia/core/lib/browser/diff-uris';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { EditorManager } from '@theia/editor/lib/browser';
import { FileDialogService } from '@theia/filesystem/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { NornForgeService } from '../common/protocol';
import { ExampleDialog } from './example-dialog';
import { NewProjectDialog } from './new-project-dialog';
import { NornForgeRunner } from './nornforge-runner';

const LOCATION_KEY = 'nornforge.projectsLocation';

export namespace NornForgeCommands {
    export const NEW_PROJECT: Command = { id: 'nornforge.newProject', category: 'nornForge', label: 'New nornRTOS Project...' };
    export const OPEN_EXAMPLE: Command = { id: 'nornforge.openExample', category: 'nornForge', label: 'Open an Example as a Project...' };
    export const PROJECT_SETTINGS: Command = { id: 'nornforge.projectSettings', category: 'nornForge', label: 'Project Settings...' };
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
    @inject(OpenerService) protected readonly openerService: OpenerService;

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(NornForgeCommands.NEW_PROJECT, { execute: () => this.newProject() });
        commands.registerCommand(NornForgeCommands.UPDATE_SDK, { execute: () => this.updateSdk() });
        commands.registerCommand(NornForgeCommands.OPEN_EXAMPLE, { execute: () => this.openExample() });
        commands.registerCommand(NornForgeCommands.PROJECT_SETTINGS, { execute: () => this.projectSettings(), isEnabled: () => this.runner.hasProjects });
    }

    registerMenus(menus: MenuModelRegistry): void {
        menus.registerMenuAction(CommonMenus.FILE_NEW, { commandId: NornForgeCommands.NEW_PROJECT.id, label: 'New nornRTOS Project...', order: 'a00' });
        menus.registerMenuAction(CommonMenus.FILE_NEW, { commandId: NornForgeCommands.OPEN_EXAMPLE.id, label: 'nornRTOS Example...', order: 'a01' });
        menus.registerMenuAction(CommonMenus.FILE_SETTINGS_SUBMENU_OPEN, { commandId: NornForgeCommands.PROJECT_SETTINGS.id, label: 'nornRTOS Project Settings...', order: 'a00' });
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

    /** Open Example: an SDK example copied to a project of its own, opened as the workspace. */
    protected async openExample(): Promise<void> {
        const progress = await this.messageService.showProgress({ text: 'Looking at the nornRTOS SDK\'s examples...' });
        let list;
        try {
            list = await this.service.listExamples();
        } finally {
            progress.cancel();
        }
        if (!list.sdk.path || list.examples.length === 0) {
            this.messageService.error(list.sdk.problem ?? `nornRTOS ${list.sdk.version} has no examples.`);
            return;
        }
        const location = await this.service.getUserState<string>(LOCATION_KEY, '') || await this.service.defaultProjectsDir();
        const answer = await new ExampleDialog(list.sdk, list.examples, location, {
            browse: current => this.browseFolder(current),
            check: (parent, name) => this.service.checkLocation(parent, name)
        }).open();
        if (!answer) {
            return;
        }
        await this.service.setUserState(LOCATION_KEY, answer.location);
        try {
            const created = await this.service.createFromExample(answer);
            await this.runner.openAfterReload(created.mainFile);
            this.workspaceService.open(new URI(created.folder), { preserveWindow: true });
        } catch (e) {
            this.messageService.error(`The project was not created: ${e instanceof Error ? e.message : e}`);
        }
    }

    /** Project Settings: the guide again on the project, its files written again where that is safe. */
    protected async projectSettings(): Promise<void> {
        const p = await this.runner.needProject();
        if (!p) {
            return;
        }
        let current;
        const progress = await this.messageService.showProgress({ text: `Reading the settings of ${p.name}...` });
        try {
            current = await this.service.projectSettings(p.folder);
        } catch (e) {
            this.messageService.error(`The settings of ${p.name} could not be read: ${e instanceof Error ? e.message : e}`);
            return;
        } finally {
            progress.cancel();
        }
        const answer = await new NewProjectDialog(current.sdk, '', {
            browse: async () => undefined, check: async () => ({ parentExists: true, taken: false })
        }, { options: current.options, recorded: current.recorded, example: current.example, folder: new URI(p.folder).path.fsPath() }).open();
        if (!answer) {
            return;
        }
        if (JSON.stringify(answer.options) === JSON.stringify(current.options) && (current.example || current.recorded)) {
            this.messageService.info(`${p.name}: no setting was changed${current.example ? '; the example\'s files stay as they are' : ''}.`);
            return;
        }
        try {
            const plan = await this.service.planProjectSettings(p.folder, answer.options);
            if (plan.changes.length === 0 && !plan.suggestion && current.recorded) {
                this.messageService.info(`${p.name}: nothing changes.`);
                return;
            }
            // A file of the guide's that was changed by hand: the difference, and a choice.
            const keep: string[] = [];
            for (const c of plan.changes.filter(x => x.status === 'edited')) {
                await open(this.openerService, DiffUris.encode(new URI(c.current), new URI(c.proposed), `${c.path}: yours ↔ the new settings`));
                const overwrite = await new ConfirmDialog({
                    title: `${c.path} was changed by hand`,
                    msg: `${c.path} is not as nornForge wrote it. The difference is open in the editor: yours on the left, the new settings on the right. `
                        + 'Write the new one (yours is gone), or keep yours (the new settings are then not in it)?',
                    ok: 'Write the New One', cancel: 'Keep Mine'
                }).open();
                if (!overwrite) {
                    keep.push(c.path);
                }
            }
            await this.service.applyProjectSettings(p.folder, answer.options, keep);
            const written = plan.changes.filter(c => !keep.includes(c.path)).map(c => c.path);
            this.messageService.info(`${p.name}: ${written.length > 0 ? written.join(', ') + ' written' : 'no file written'}`
                + `${keep.length > 0 ? `; kept as you have them: ${keep.join(', ')}` : ''}.`);
            if (plan.fewerSlots) {
                this.messageService.warn(`${p.name} has ${plan.fewerSlots.after} task slots now, ${plan.fewerSlots.before} before: `
                    + `a task that src/main.c starts at a priority above ${plan.fewerSlots.after} does not start (rtos_createTask fails).`);
            }
            if (plan.suggestion) {
                const main = new URI(p.folder).resolve('src/main.c');
                await open(this.openerService, DiffUris.encode(main, new URI(plan.suggestion), 'src/main.c ↔ the example for the new settings'));
                this.messageService.info("src/main.c is as it was. The guide's example for the new settings is in .norn/suggested/main.c, "
                    + 'open beside yours: take from it what you want.');
            }
            await this.runner.refreshProjects();
        } catch (e) {
            await this.service.discardProjectSettings(p.folder).catch(() => undefined);
            this.messageService.error(`The settings of ${p.name} were not written: ${e instanceof Error ? e.message : e}`);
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
