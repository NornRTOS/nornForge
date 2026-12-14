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
 * nornForge: the tools a project's board needs. When a project is opened the IDE looks
 * whether they are there and offers to install what is not: the downloads itself, the
 * distribution's packages with sudo apt in a terminal (the password is the user's).
 *   nornForge: Install Tools   the same on demand, for the project or a board.
 ********************************************************************************/

import { Command, CommandContribution, CommandRegistry, MessageService } from '@theia/core';
import { QuickPickService } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { boardInfo } from '../common/model';
import { NornForgeService } from '../common/protocol';
import { ToolState } from '../common/tools';

export const INSTALL_TOOLS: Command = { id: 'nornforge.installTools', category: 'nornForge', label: 'Install Tools...' };

@injectable()
export class NornForgeTools implements CommandContribution {

    @inject(NornForgeService) protected readonly service: NornForgeService;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(QuickPickService) protected readonly quickPick: QuickPickService;
    @inject(TerminalService) protected readonly terminals: TerminalService;

    /** Boards already asked about in this window. */
    protected readonly asked = new Set<string>();

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(INSTALL_TOOLS, { execute: (board?: string) => this.installCommand(board) });
    }

    protected async installCommand(board?: string): Promise<void> {
        if (!board) {
            const sdk = await this.service.getSdkInfo();
            const pick = await this.quickPick.show(sdk.boards.map(b => ({ label: boardInfo(b.id, b.arch).label, description: b.id, id: b.id })),
                { placeholder: 'The board to install the tools for' });
            board = pick?.id;
        }
        if (board) {
            await this.ensure(board, true);
        }
    }

    /** Asks once per board and window, unless @p always. */
    async ensure(board: string, always = false): Promise<void> {
        if (!always && this.asked.has(board)) {
            return;
        }
        this.asked.add(board);
        const states = await this.service.toolsForBoard(board);
        const missing = states.filter(s => !s.found);
        const label = boardInfo(board).label;
        if (missing.length === 0) {
            if (always) {
                this.messages.info(`Every tool the ${label} needs is there.`);
            }
            return;
        }
        const downloads = missing.filter(s => s.kind !== 'system');
        const system = missing.filter(s => s.kind === 'system');
        if (downloads.length > 0) {
            const size = downloads.reduce((n, s) => n + (s.megabytes ?? 0), 0);
            const install = 'Install';
            const answer = await this.messages.info(
                `The ${label} needs ${downloads.map(s => s.label).join(', ')}${size ? ` (about ${size} MB to download)` : ''}. `
                + 'nornForge installs them in ~/.nornforge/tools.', install);
            if (answer === install) {
                await this.install(downloads);
            }
        }
        if (system.length > 0) {
            const packages = Array.from(new Set(system.flatMap(s => s.apt ?? [])));
            const open = 'Install with apt';
            const answer = await this.messages.info(
                `The ${label} also needs ${system.map(s => s.label).join(', ')} from the distribution: sudo apt install ${packages.join(' ')}`, open);
            if (answer === open) {
                await this.aptInTerminal(packages);
            }
        }
    }

    protected async install(tools: ToolState[]): Promise<void> {
        for (const t of tools) {
            const progress = await this.messages.showProgress({
                text: `Installing ${t.label} ${t.version}${t.megabytes ? `, ${t.megabytes} MB` : ''}...`
            });
            try {
                await this.service.installTool(t.id);
                this.messages.info(`${t.label} ${t.version} is installed.`);
            } catch (e) {
                this.messages.error(`${t.label} was not installed: ${e instanceof Error ? e.message : e}`);
                return;
            } finally {
                progress.cancel();
            }
        }
    }

    /** sudo wants a terminal of its own for the password; the user sees the command first. */
    protected async aptInTerminal(packages: string[]): Promise<void> {
        const terminal = await this.terminals.newTerminal({ title: 'Install with apt', destroyTermOnClose: true });
        await terminal.start();
        this.terminals.open(terminal, { mode: 'activate' });
        terminal.sendText(`sudo apt install ${packages.join(' ')}\r`);
    }
}
