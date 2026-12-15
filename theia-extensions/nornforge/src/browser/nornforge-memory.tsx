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
 * nornForge: the memory report after a build. The status bar has RAM and flash in
 * per cent; the Memory panel has the regions, what takes them (per module, per task
 * stack) and the largest symbols.
 ********************************************************************************/

import { Command, CommandContribution, CommandRegistry } from '@theia/core';
import { ApplicationShell, FrontendApplicationContribution, StatusBar, StatusBarAlignment, WidgetManager } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { MemoryReport, MemoryRegion, bytes, percent } from '../common/memory';
import { boardInfo } from '../common/model';
import { NornForgeService, ProjectInfo } from '../common/protocol';
import { NornForgeRunner } from './nornforge-runner';

export namespace NornForgeMemoryCommands {
    export const SHOW: Command = { id: 'nornforge.memory', category: 'nornForge', label: 'Memory Report of the Last Build' };
}

@injectable()
export class NornForgeMemoryWidget extends ReactWidget {

    static readonly ID = 'nornforge-memory';

    protected report: MemoryReport | undefined;
    protected project: ProjectInfo | undefined;

    @postConstruct()
    protected init(): void {
        this.id = NornForgeMemoryWidget.ID;
        this.title.label = 'Memory';
        this.title.caption = 'What the last build takes of the board\'s memory';
        this.title.iconClass = 'codicon codicon-chip';
        this.title.closable = true;
        this.addClass('nornforge-memory');
        this.update();
    }

    setReport(project: ProjectInfo | undefined, report: MemoryReport | undefined): void {
        this.project = project;
        this.report = report;
        this.update();
    }

    protected bar(used: number, size: number): React.ReactNode {
        const p = percent(used, size);
        const level = p >= 90 ? ' full' : p >= 75 ? ' high' : '';
        return <div className={'nf-bar' + level} title={`${used} of ${size} bytes; ${bytes(Math.max(0, size - used))} free`}>
            <div style={{ width: `${Math.min(100, p)}%` }} />
        </div>;
    }

    protected region(r: MemoryRegion): React.ReactNode {
        return <tr key={r.name}>
            <td>{r.label} <code>{r.name}</code></td>
            <td className='nf-num'>{bytes(r.used)}</td>
            <td className='nf-num'>{bytes(r.size)}</td>
            <td className='nf-num'>{percent(r.used, r.size)} %</td>
            <td className='nf-barcell'>{this.bar(r.used, r.size)}</td>
        </tr>;
    }

    protected render(): React.ReactNode {
        const r = this.report;
        if (!this.project) {
            return <div className='nf-memory-empty'>No nornRTOS project in the workspace.</div>;
        }
        if (!r) {
            return <div className='nf-memory-empty'>{this.project.name} is not built yet: build it (the toolbar's ✓) and its memory shows here.</div>;
        }
        const ram = r.symbols.filter(s => s.kind === 'ram');
        const flash = r.symbols.filter(s => s.kind === 'flash');
        return <div className='nf-memory'>
            <div className='nf-memory-head'>
                <strong>{this.project.name}</strong> for the {boardInfo(this.project.board).label}, linked {new Date(r.linked).toLocaleString()}:
                {' '}RAM <strong>{bytes(r.ram.used)}</strong> of {bytes(r.ram.size)} ({percent(r.ram.used, r.ram.size)} %),
                {' '}flash <strong>{bytes(r.flash.used)}</strong> of {bytes(r.flash.size)} ({percent(r.flash.used, r.flash.size)} %).
            </div>
            <div className='nf-memory-grid'>
                <section>
                    <h4>Regions (the linker script's)</h4>
                    <table><tbody>{r.regions.map(x => this.region(x))}</tbody></table>
                    {r.notes.map(n => <p key={n} className='nf-note'>{n}</p>)}
                    <h4>Task stacks</h4>
                    {r.stacks.length === 0 ? <p className='nf-note'>None with a name of a stack.</p>
                        : <table><tbody>{r.stacks.map(s => <tr key={s.name}><td><code>{s.name}</code></td><td className='nf-num'>{bytes(s.size)}</td></tr>)}</tbody></table>}
                </section>
                <section>
                    <h4>Per part of the program</h4>
                    <table>
                        <thead><tr><th></th><th className='nf-num'>Flash</th><th className='nf-num'>RAM</th></tr></thead>
                        <tbody>{r.groups.map(g => <tr key={g.name}><td>{g.name}</td>
                            <td className='nf-num'>{g.flash ? bytes(g.flash) : ''}</td><td className='nf-num'>{g.ram ? bytes(g.ram) : ''}</td></tr>)}</tbody>
                    </table>
                    <p className='nf-note'>From the link map, object file by object file. Data with a starting value is in both: in
                        flash, and copied to RAM at the start.</p>
                </section>
                <section>
                    <h4>The largest in RAM</h4>
                    <table><tbody>{ram.map(s => <tr key={'r' + s.name}><td><code>{s.name}</code></td><td className='nf-num'>{bytes(s.size)}</td></tr>)}</tbody></table>
                    <h4>The largest in flash</h4>
                    <table><tbody>{flash.map(s => <tr key={'f' + s.name}>
                        <td><code>{s.name}</code>{s.code ? '()' : ''}</td><td className='nf-num'>{bytes(s.size)}</td>
                    </tr>)}</tbody></table>
                </section>
            </div>
        </div>;
    }
}

@injectable()
export class NornForgeMemory implements FrontendApplicationContribution, CommandContribution {

    @inject(NornForgeService) protected readonly service: NornForgeService;
    @inject(NornForgeRunner) protected readonly runner: NornForgeRunner;
    @inject(StatusBar) protected readonly statusBar: StatusBar;
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    protected report: MemoryReport | undefined;
    protected shownFor: string | undefined;

    onStart(): void {
        this.runner.onDidBuild(() => this.refresh(true));
        this.runner.onDidChange(() => {
            if (this.runner.project?.folder !== this.shownFor) {
                this.refresh(false);
            }
        });
    }

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(NornForgeMemoryCommands.SHOW, { execute: () => this.open() });
    }

    /** The report of the project the buttons act on, from its last build. */
    async refresh(afterBuild: boolean): Promise<void> {
        const p = this.runner.project;
        this.shownFor = p?.folder;
        this.report = p ? await this.service.memoryReport(p.folder).catch(() => undefined) : undefined;
        if (this.report) {
            const r = this.report;
            const worst = Math.max(...r.regions.filter(x => x.used > 0).map(x => percent(x.used, x.size)));
            this.statusBar.setElement('nornforge-memory', {
                text: `$(chip) RAM ${percent(r.ram.used, r.ram.size)} % · flash ${percent(r.flash.used, r.flash.size)} %`,
                tooltip: `${p!.name}, the last build: RAM ${bytes(r.ram.used)} of ${bytes(r.ram.size)}, flash ${bytes(r.flash.used)} of ${bytes(r.flash.size)}`
                    + `${worst >= 90 ? ` (a region is ${worst} % full)` : ''}. Click for what takes it.`,
                alignment: StatusBarAlignment.LEFT,
                priority: 17,
                className: worst >= 90 ? 'nf-memory-full' : undefined,
                command: NornForgeMemoryCommands.SHOW.id
            });
        } else {
            this.statusBar.removeElement('nornforge-memory');
        }
        const widget = this.widgets.tryGetWidget<NornForgeMemoryWidget>(NornForgeMemoryWidget.ID);
        widget?.setReport(p, this.report);
    }

    async open(): Promise<void> {
        await this.refresh(false);
        const widget = await this.widgets.getOrCreateWidget<NornForgeMemoryWidget>(NornForgeMemoryWidget.ID);
        widget.setReport(this.runner.project, this.report);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'bottom' });
        }
        await this.shell.activateWidget(widget.id);
    }
}
