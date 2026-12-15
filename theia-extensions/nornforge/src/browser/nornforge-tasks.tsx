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
 * nornForge: the tasks of nornRTOS in the debugger. When a debug session stops, nornCore's
 * task table (rtos_tcbAry) is read through GDB, field by field (the debug adapter shows a
 * struct as "{...}"), and shown as a list: state, priority, what the task waits for, its
 * run time and its stack, the high water mark counted in the stack's fill pattern (0xA5)
 * with the adapter's memory reads. The kernel's own rules, as rtos_getTaskInfo has them.
 ********************************************************************************/

import { CommandContribution, CommandRegistry, Command } from '@theia/core';
import { ApplicationShell, FrontendApplicationContribution, WidgetManager } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { DebugSessionManager } from '@theia/debug/lib/browser/debug-session-manager';
import { DebugSession, DebugState } from '@theia/debug/lib/browser/debug-session';
import { KernelNames, NornForgeService } from '../common/protocol';

export namespace NornForgeTasksCommands {
    export const SHOW: Command = { id: 'nornforge.debugTasks', category: 'nornForge', label: 'nornRTOS Tasks (debugger)' };
}

interface DebugTask {
    id: number;
    name: string;
    state: 'running' | 'ready' | 'blocked' | 'suspended' | 'ended';
    prio: number;
    effPrio: number;
    wait: string;
    wakeAt?: number;
    timed: boolean;
    runTime?: number;
    overruns: number;
    stackSize?: number;
    stackFree?: number;
    stackAddress?: string;
    core?: number;
}

/** The number at the start of a value GDB prints ("12", "0x3ffb1234 <rtos_stack_x> ...", "1 '\\001'"). */
function num(v: string | undefined): number | undefined {
    const m = /^\s*(-?0x[0-9a-fA-F]+|-?\d+)/.exec(v ?? '');
    return m ? Number(m[1]) : undefined;
}

@injectable()
export class NornForgeTasksWidget extends ReactWidget {

    static readonly ID = 'nornforge-debug-tasks';

    @inject(DebugSessionManager) protected readonly debug: DebugSessionManager;
    @inject(NornForgeService) protected readonly service: NornForgeService;

    protected tasks: DebugTask[] = [];
    protected message = 'Start a debug session (the toolbar\'s Debug) and stop it at a breakpoint: the tasks are read then.';
    protected stale = false;
    protected reading: Promise<void> | undefined;
    protected again = false;
    protected names: KernelNames = { tasks: {}, waits: {}, suspended: 0x40, timed: 0x02, fill: 0xa5, terminated: 12 };
    protected namesFor: string | undefined;

    @postConstruct()
    protected init(): void {
        this.id = NornForgeTasksWidget.ID;
        this.title.label = 'nornRTOS Tasks';
        this.title.caption = 'The tasks of nornRTOS where the debugger stopped (nornCore\'s task table)';
        this.title.iconClass = 'codicon codicon-list-tree';
        this.title.closable = true;
        this.addClass('nornforge-debug-tasks');
        this.toDispose.push(this.debug.onDidChange(() => this.onDebugChange()));
        this.onDebugChange();
    }

    protected onDebugChange(): void {
        const session = this.debug.currentSession;
        if (!session || session.state === DebugState.Inactive) {
            this.stale = this.tasks.length > 0;
            this.message = this.tasks.length ? 'The debug session has ended: the list is from its last stop.' : this.message;
            this.update();
            return;
        }
        if (session.state === DebugState.Running) {
            this.stale = this.tasks.length > 0;
            this.update();
            return;
        }
        if (session.state === DebugState.Stopped) {
            this.refresh(session);
        }
    }

    /** One reading at a time; a stop during a reading reads again after it. */
    protected refresh(session: DebugSession): void {
        if (this.reading) {
            this.again = true;
            return;
        }
        this.reading = this.read(session).catch(e => {
            this.message = `The tasks could not be read: ${e instanceof Error ? e.message : e}`;
            this.tasks = [];
        }).finally(() => {
            this.reading = undefined;
            this.update();
            if (this.again) {
                this.again = false;
                this.onDebugChange();
            }
        });
    }

    protected async read(session: DebugSession): Promise<void> {
        const frameId = session.currentFrame?.raw.id ?? (await this.firstFrame(session));
        const value = async (expression: string): Promise<string | undefined> => {
            try {
                const r = await session.sendRequest('evaluate', { expression, frameId, context: 'watch' });
                return r.body.result;
            } catch {
                return undefined;
            }
        };
        const count = num(await value('sizeof(rtos_tcbAry)/sizeof(rtos_tcbAry[0])'));
        if (!count) {
            this.message = 'No nornRTOS task table here (rtos_tcbAry): is this a nornRTOS image built for the debugger (make DEBUG=1)?';
            this.tasks = [];
            return;
        }
        const folder = session.configuration.cwd ? `file://${session.configuration.cwd}` : undefined;
        if (folder && folder !== this.namesFor) {
            this.names = await this.service.kernelNames(folder).catch(() => this.names);
            this.namesFor = folder;
        }
        // The running task: one core, or each core of an SMP kernel.
        const running = new Map<number, number>();
        const single = num(await value('rtos_pCurrent - rtos_tcbAry'));
        if (single !== undefined) {
            running.set(single, 0);
        } else {
            for (let core = 0; core < 8; core++) {
                const id = num(await value(`rtos_kernel_pCurrentOf[${core}] - rtos_tcbAry`));
                if (id === undefined) {
                    break;
                }
                running.set(id, core);
            }
        }
        // The ready mask: rtos_kernel_readyMask is a macro for rtos_kernel_sched.ready.
        const readyMask = num(await value('rtos_kernel_sched.ready')) ?? num(await value('rtos_kernel_readyMask'));
        const tasks: DebugTask[] = [];
        for (let id = 0; id < count; id++) {
            const field = (f: string) => value(`rtos_tcbAry[${id}].${f}`);
            const func = await field('taskFunc');
            if (id !== 0 && (num(func) ?? 0) === 0) {
                continue;                                   // a slot never used
            }
            const flags = num(await field('flags')) ?? 0;
            const waitKind = num(await field('waitKind')) ?? 0;
            const bit = num(await field('bit')) ?? 0;
            const rqNext = readyMask === undefined ? num(await field('pRqNext')) : undefined;
            const isReady = readyMask !== undefined ? (readyMask & bit) !== 0 : (rqNext ?? 0) !== 0;
            const state: DebugTask['state'] = waitKind === this.names.terminated ? 'ended'
                : flags & this.names.suspended ? 'suspended'
                : running.has(id) ? 'running' : isReady || id === 0 ? 'ready' : 'blocked';
            const named = /<([A-Za-z_]\w*)/.exec(func ?? '')?.[1];
            const stackSize = num(await field('stackSize'));
            const area = await field('pStackArea');
            const stackAddress = /^\s*(0x[0-9a-fA-F]+)/.exec(area ?? '')?.[1];
            tasks.push({
                id, state,
                name: this.names.tasks[id] ?? (id === 0 ? 'idle' : named?.replace(/^task(?=[A-Z])/, '') ?? `task ${id}`),
                prio: num(await field('prio')) ?? id,
                effPrio: num(await field('effPrio')) ?? id,
                wait: state === 'blocked' || state === 'suspended' ? (this.names.waits[waitKind] ?? `kind ${waitKind}`) : '',
                timed: (flags & this.names.timed) !== 0,
                wakeAt: num(await field('wakeAt')),
                runTime: num(await field('runTime')),
                overruns: num(await field('cntOverrun')) ?? 0,
                stackSize, stackAddress,
                stackFree: stackSize && stackAddress ? await this.untouched(session, stackAddress, stackSize) : undefined,
                core: running.get(id)
            });
        }
        this.tasks = tasks;
        this.stale = false;
        const tick = num(await value('rtos_tickCount'));
        this.message = `${tasks.length} tasks where the debugger stopped${tick !== undefined ? `, at tick ${tick}` : ''}.`;
    }

    protected async firstFrame(session: DebugSession): Promise<number | undefined> {
        const threads = await session.sendRequest('threads', {});
        const thread = threads.body.threads[0];
        if (!thread) {
            return undefined;
        }
        const frames = await session.sendRequest('stackTrace', { threadId: thread.id, startFrame: 0, levels: 1 });
        return frames.body.stackFrames[0]?.id;
    }

    /** The bytes at the stack's bottom still holding the fill pattern: never used. */
    protected async untouched(session: DebugSession, address: string, size: number): Promise<number | undefined> {
        try {
            const r = await session.sendRequest('readMemory', { memoryReference: address, count: size });
            const data = atob(r.body?.data ?? '');
            let n = 0;
            while (n < data.length && data.charCodeAt(n) === this.names.fill) {
                n++;
            }
            return n;
        } catch {
            return undefined;
        }
    }

    protected render(): React.ReactNode {
        return <div className='nf-live'>
            <div className='nf-live-bar'>
                <span className='nf-live-state'>{this.message}{this.stale ? ' The target runs: the list is from the last stop.' : ''}</span>
            </div>
            {this.tasks.length > 0 && <table className={'nf-live-tasks' + (this.stale ? ' nf-stale' : '')}>
                <thead><tr><th>id</th><th>task</th><th>state</th><th>prio</th><th>waits for</th><th className='nf-num'>wakes at tick</th>
                    <th className='nf-num'>run time</th><th>stack</th><th className='nf-num'>overruns</th></tr></thead>
                <tbody>{this.tasks.map(t => <tr key={t.id} className={t.state === 'running' ? 'nf-running' : ''}>
                    <td className='nf-num'>{t.id}</td>
                    <td>{t.name}</td>
                    <td>{t.state}{t.core !== undefined && this.tasks.some(x => (x.core ?? 0) > 0) ? ` (core ${t.core})` : ''}</td>
                    <td>{t.prio}{t.effPrio !== t.prio ? ` → ${t.effPrio}` : ''}</td>
                    <td>{t.wait}</td>
                    <td className='nf-num'>{t.timed && t.wakeAt !== undefined ? t.wakeAt : ''}</td>
                    <td className='nf-num'>{t.runTime ?? ''}</td>
                    <td>{this.stack(t)}</td>
                    <td className='nf-num'>{t.overruns}</td>
                </tr>)}</tbody>
            </table>}
            {this.tasks.length > 0 && <div className='nf-muted'>Run time in counts of the run time counter (RTOS_RUNTIME_HZ); the stack's
                free bytes are those that still hold the fill pattern, as the kernel's own high water mark counts them.</div>}
        </div>;
    }

    protected stack(t: DebugTask): React.ReactNode {
        if (!t.stackSize) {
            return <span className='nf-muted'>-</span>;
        }
        if (t.stackFree === undefined) {
            return <span className='nf-muted'>{t.stackSize} B</span>;
        }
        const used = t.stackSize - t.stackFree;
        const p = used * 100 / t.stackSize;
        const low = t.stackFree < 64 || t.stackFree < t.stackSize * 0.1;
        return <span className='nf-stack' title={`${used} of ${t.stackSize} bytes used at most, at ${t.stackAddress}`}>
            <span className={'nf-bar' + (low ? ' full' : p >= 75 ? ' high' : '')}><span style={{ width: `${Math.min(100, p)}%` }} /></span>
            <span className={low ? 'nf-bad' : ''}>{t.stackFree} B free</span> <span className='nf-muted'>of {t.stackSize}</span>
        </span>;
    }
}

@injectable()
export class NornForgeTasks implements CommandContribution, FrontendApplicationContribution {

    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(DebugSessionManager) protected readonly debug: DebugSessionManager;

    protected shownFor = new Set<string>();

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(NornForgeTasksCommands.SHOW, { execute: () => this.open(true) });
    }

    /** The first stop of a nornForge debug session opens the list beside the debug console. */
    onStart(): void {
        this.debug.onDidChange(() => {
            const s = this.debug.currentSession;
            if (s && s.state === DebugState.Stopped && s.configuration.type === 'gdbtarget' && !this.shownFor.has(s.id)) {
                this.shownFor.add(s.id);
                this.open(false).catch(() => undefined);
            }
        });
    }

    async open(activate: boolean): Promise<void> {
        const widget = await this.widgets.getOrCreateWidget<NornForgeTasksWidget>(NornForgeTasksWidget.ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'bottom' });
        }
        if (activate) {
            await this.shell.activateWidget(widget.id);
        } else {
            await this.shell.revealWidget(widget.id);
        }
    }
}
