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
 * nornForge: traces of nornCore's recorder (hal/trace.h) in Trace Compass. A dump the
 * serial monitor saves (traces/*.ntrace in the project), or a file the user opens, is
 * turned into ftrace text beside it and opened in the Trace Viewer, with the
 * Trace Compass server installed as a nornForge tool and started when needed.
 ********************************************************************************/

import { Command, CommandContribution, CommandRegistry, CommandService, MessageService } from '@theia/core';
import { ApplicationShell, FrontendApplicationContribution } from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { FileDialogService } from '@theia/filesystem/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { FileChangeType } from '@theia/filesystem/lib/common/files';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { PluginViewRegistry } from '@theia/plugin-ext/lib/main/browser/view/plugin-view-registry';
import { NornForgeService } from '../common/protocol';

export namespace NornForgeTraceCommands {
    export const OPEN: Command = { id: 'nornforge.openTrace', category: 'nornForge', label: 'Open a nornRTOS Trace...' };
}

@injectable()
export class NornForgeTrace implements FrontendApplicationContribution, CommandContribution {

    @inject(NornForgeService) protected readonly service: NornForgeService;
    @inject(FileService) protected readonly files: FileService;
    @inject(FileDialogService) protected readonly fileDialog: FileDialogService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(CommandService) protected readonly commands: CommandService;
    @inject(PluginViewRegistry) protected readonly views: PluginViewRegistry;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    onStart(): void {
        // A dump the monitor has just saved.
        this.files.onDidFilesChange(e => {
            for (const change of e.changes) {
                if (change.type === FileChangeType.ADDED && change.resource.path.ext === '.ntrace') {
                    this.offer(change.resource).catch(err => console.error('nornForge: trace', err));
                }
            }
        });
    }

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(NornForgeTraceCommands.OPEN, { execute: () => this.openFile() });
    }

    protected async openFile(): Promise<void> {
        const root = this.workspace.tryGetRoots()[0];
        const chosen = await this.fileDialog.showOpenDialog({
            title: 'A trace of nornRTOS (a .ntrace the monitor saved, or a log with a dump of hal/trace.c in it)',
            canSelectFiles: true, canSelectFolders: false, filters: { 'nornRTOS traces': ['ntrace', 'log', 'txt', 'ftrace'], 'All files': ['*'] }
        }, root ? await this.files.resolve(root.resource.resolve('traces')).catch(() => root) : undefined);
        if (chosen) {
            await this.open(chosen);
        }
    }

    /** A question about a dump that is not answered yet: the next dumps are converted
        but not asked about again (an application may dump every few seconds). */
    protected asking = false;

    /** A new dump: said, and opened if the user wants. */
    protected async offer(file: URI): Promise<void> {
        const conversion = await this.service.convertTrace(file.toString());
        if (this.asking) {
            return;
        }
        this.asking = true;
        const open = 'Open in Trace Viewer';
        const answer = await this.messages.info(`A trace from the board: ${conversion.kept} events over ${conversion.spanMs.toFixed(1)} ms`
            + `${conversion.events > conversion.kept ? ` (the ${conversion.events - conversion.kept} before them were overwritten)` : ''}`
            + `${conversion.whole ? '' : '; it did not arrive whole'}. Saved as traces/${file.path.base}.`, open)
            .finally(() => this.asking = false);
        if (answer === open) {
            await this.show(new URI(conversion.ftrace));
        }
    }

    protected async open(file: URI): Promise<void> {
        try {
            const conversion = file.path.ext === '.ftrace' ? undefined : await this.service.convertTrace(file.toString());
            if (conversion && conversion.dumps > 1) {
                this.messages.info(`${file.path.base} has ${conversion.dumps} dumps: the last whole one is opened.`);
            }
            await this.show(conversion ? new URI(conversion.ftrace) : file);
        } catch (e) {
            this.messages.error(`The trace was not opened: ${e instanceof Error ? e.message : e}`);
        }
    }

    /** The Trace Compass server (installed and started if need be), then the Trace Viewer. */
    protected async show(trace: URI): Promise<void> {
        let server = await this.service.traceServer();
        if (!server.installed) {
            const install = 'Install';
            const answer = await this.messages.info('Traces are shown by the Trace Compass server (Eclipse\'s, with its own Java; about 104 MB). '
                + 'nornForge installs it in ~/.nornforge/tools.', install);
            if (answer !== install) {
                return;
            }
            const progress = await this.messages.showProgress({ text: 'Installing the Trace Compass server...' });
            try {
                await this.service.installTool('trace-server');
            } catch (e) {
                this.messages.error(`The Trace Compass server was not installed: ${e instanceof Error ? e.message : e}`);
                return;
            } finally {
                progress.cancel();
            }
            server = await this.service.traceServer();
        }
        try {
            await this.commands.executeCommand('traceServer.start');
        } catch (e) {
            this.messages.error(`The Trace Compass server did not start (${server.path}): ${e instanceof Error ? e.message : e}`);
            return;
        }
        // The Trace Viewer's command takes a file URI and uses its fsPath.
        const path = trace.path.fsPath();
        await this.commands.executeCommand('traces.openTraceFile', { scheme: 'file', path, fsPath: path, authority: '', query: '', fragment: '' });
        // The views are chosen in the Trace Viewer's side bar; the tasks are in the flame chart.
        const explorer = await this.views.openViewContainer('workbench.view.extension.trace-explorer').catch(() => undefined);
        if (explorer) {
            await this.shell.revealWidget(explorer.id);
        }
        this.messages.info('The trace is open. In the Trace Viewer\'s Views: "Thread Status" has a row per task (running, ready, '
            + 'blocked), "Resources Status" what each core runs, "Scheduler Wakeup to Scheduler Switch Latency" how long a task waited '
            + 'to run once ready, "Events Table" every event with the kinds of the blocks.');
    }
}
