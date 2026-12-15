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
 * nornForge: nornRTOS on the board, live. For a project with nornSHELL: the serial
 * monitor asks nosh `ps`, `mem` and `uptime` every few seconds (between the user's
 * lines, the answers kept out of the terminal) and this view shows the tasks, the CPU
 * load, the stack margins and how the board last restarted.
 ********************************************************************************/

import { CommandContribution, CommandRegistry } from '@theia/core';
import { ApplicationShell, WidgetManager } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { Message } from '@theia/core/shared/@lumino/messaging';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { LIVE_REQUEST, LiveMem, LiveTask, LiveUptime, NoshReader, STATE_NAMES } from '../common/live';
import { NornForgeService } from '../common/protocol';
import { NornForgeRunCommands, NornForgeRunner } from './nornforge-runner';

const INTERVALS = [1000, 2000, 5000];
const HISTORY = 60;

interface TaskRow extends LiveTask {
    /** Share of the CPU since the last ps, in per cent. */
    cpu?: number;
    /** Overruns that came since the last ps. */
    newOverruns: number;
}

@injectable()
export class NornForgeLiveWidget extends ReactWidget {

    static readonly ID = 'nornforge-live';

    @inject(NornForgeService) protected readonly service: NornForgeService;
    @inject(NornForgeRunner) protected readonly runner: NornForgeRunner;

    protected port: string | undefined;
    protected offset = 0;
    protected tasks: TaskRow[] = [];
    protected previous = new Map<number, LiveTask>();
    protected mem: LiveMem | undefined;
    protected uptime: LiveUptime | undefined;
    protected load: number | undefined;
    protected loadHistory: number[] = [];
    protected restarts: string[] = [];
    protected lastAnswer = 0;
    protected asked = 0;
    protected interval = 2000;
    protected paused = false;
    protected readTimer: number | undefined;
    protected askTimer: number | undefined;
    protected reader = new NoshReader({
        ps: tasks => this.onPs(tasks),
        mem: mem => { this.mem = mem; this.answered(); },
        uptime: u => this.onUptime(u)
    });

    @postConstruct()
    protected init(): void {
        this.id = NornForgeLiveWidget.ID;
        this.title.label = 'nornRTOS Live';
        this.title.caption = 'The tasks, CPU load and stacks on the board (nosh: ps, mem, uptime)';
        this.title.iconClass = 'codicon codicon-pulse';
        this.title.closable = true;
        this.addClass('nornforge-live');
        this.update();
    }

    protected override onAfterAttach(msg: Message): void {
        super.onAfterAttach(msg);
        this.readTimer = window.setInterval(() => this.read(), 250);
        this.schedule();
    }

    protected override onBeforeDetach(msg: Message): void {
        window.clearInterval(this.readTimer);
        window.clearTimeout(this.askTimer);
        super.onBeforeDetach(msg);
    }

    protected schedule(): void {
        window.clearTimeout(this.askTimer);
        this.askTimer = window.setTimeout(async () => {
            await this.ask();
            this.schedule();
        }, this.asked === 0 ? 300 : this.interval);
    }

    protected async ask(): Promise<void> {
        const port = this.runner.monitorPort;
        if (!port || this.paused) {
            this.update();
            return;
        }
        if (await this.service.monitorSend(port, LIVE_REQUEST).catch(() => false)) {
            this.asked = Date.now();
        }
        this.update();
    }

    /** What the board sent: nosh's answers, the view's and the user's own. */
    protected async read(): Promise<void> {
        const port = this.runner.monitorPort;
        if (port !== this.port) {
            this.port = port;
            this.offset = 0;
            this.previous.clear();
        }
        if (!port) {
            return;
        }
        const got = await this.service.monitorLines(port, this.offset).catch(() => undefined);
        if (!got) {
            return;
        }
        this.offset = got.offset;
        for (const line of got.lines) {
            this.reader.line(line);
        }
    }

    protected answered(): void {
        this.lastAnswer = Date.now();
        this.update();
    }

    protected onPs(tasks: LiveTask[]): void {
        // The CPU: each task's run time since the last ps, over everyone's.
        let total = 0;
        const deltas = new Map<number, number>();
        for (const t of tasks) {
            const before = this.previous.get(t.id);
            if (t.cpuMs !== undefined && before?.cpuMs !== undefined && t.cpuMs >= before.cpuMs) {
                deltas.set(t.id, t.cpuMs - before.cpuMs);
                total += t.cpuMs - before.cpuMs;
            }
        }
        this.tasks = tasks.map(t => ({
            ...t,
            cpu: total > 0 && deltas.has(t.id) ? deltas.get(t.id)! * 100 / total : undefined,
            newOverruns: Math.max(0, t.overruns - (this.previous.get(t.id)?.overruns ?? t.overruns))
        }));
        const idle = this.tasks.find(t => t.id === 0);
        if (idle?.cpu !== undefined) {
            this.load = 100 - idle.cpu;
            this.loadHistory = [...this.loadHistory, this.load].slice(-HISTORY);
        }
        this.previous = new Map(tasks.map(t => [t.id, t]));
        this.answered();
    }

    protected onUptime(u: LiveUptime): void {
        if (this.uptime && u.ms < this.uptime.ms && !u.wraps) {
            this.restarts = [`${new Date().toLocaleTimeString()}: the board restarted (reset ${u.reset})`, ...this.restarts].slice(0, 5);
            this.previous.clear();
            this.loadHistory = [];
        }
        this.uptime = u;
        this.answered();
    }

    protected status(): string {
        if (!this.runner.monitorPort) {
            return 'Open the serial monitor: the view asks the board through it.';
        }
        if (this.paused) {
            return 'Paused.';
        }
        if (this.asked && Date.now() - this.lastAnswer > Math.max(6000, this.interval * 3)) {
            return 'No answer from nosh: does the project have nornSHELL (app.mk), and does the console run it? '
                + 'The questions wait while you type a line in the monitor.';
        }
        return this.lastAnswer ? `${this.runner.monitorPort}, ${new Date(this.lastAnswer).toLocaleTimeString()}` : 'Asking...';
    }

    protected spark(): React.ReactNode {
        const h = this.loadHistory;
        if (h.length < 2) {
            return undefined;
        }
        const w = 120;
        const points = h.map((v, i) => `${(i * w / (HISTORY - 1)).toFixed(1)},${(22 - v * 20 / 100).toFixed(1)}`).join(' ');
        return <svg className='nf-spark' width={w} height={24} viewBox={`0 0 ${w} 24`} role='img'
            aria-label={`CPU load, the last ${h.length} readings, ${Math.round(Math.min(...h))} to ${Math.round(Math.max(...h))} %`}>
            <polyline points={points} fill='none' strokeWidth={2} strokeLinejoin='round' />
        </svg>;
    }

    protected stack(t: TaskRow): React.ReactNode {
        if (t.stackSize === undefined || t.stackFree === undefined) {
            return <span className='nf-muted'>-</span>;
        }
        const used = t.stackSize - t.stackFree;
        const p = used * 100 / t.stackSize;
        const low = t.stackFree < 64 || t.stackFree < t.stackSize * 0.1;
        return <span className='nf-stack' title={`${used} of ${t.stackSize} bytes used at most; ${t.stackFree} never touched`}>
            <span className={'nf-bar' + (low ? ' full' : p >= 75 ? ' high' : '')}><span style={{ width: `${Math.min(100, p)}%` }} /></span>
            <span className={low ? 'nf-bad' : ''}>{t.stackFree} B free</span> <span className='nf-muted'>of {t.stackSize}</span>
        </span>;
    }

    protected render(): React.ReactNode {
        const u = this.uptime;
        const m = this.mem;
        const badReset = u && /watchdog|brown-out/.test(u.reset);
        const days = u ? Math.floor(u.ms / 86400000) : 0;
        const clock = u ? new Date(u.ms).toISOString().slice(11, 19) : '';
        return <div className='nf-live'>
            <div className='nf-live-bar'>
                <button className='theia-button secondary' onClick={() => { this.paused = !this.paused; this.update(); }}>
                    <i className={`codicon codicon-${this.paused ? 'debug-continue' : 'debug-pause'}`} /> {this.paused ? 'Go On' : 'Pause'}
                </button>
                <select className='theia-select' value={this.interval} aria-label='How often'
                    onChange={e => { this.interval = Number(e.target.value); this.schedule(); }}>
                    {INTERVALS.map(i => <option key={i} value={i}>every {i / 1000} s</option>)}
                </select>
                <span className='nf-live-state'>{this.status()}</span>
            </div>
            <div className='nf-live-head'>
                <div><span className='nf-muted'>CPU load</span>
                    <strong>{this.load !== undefined ? `${this.load.toFixed(1)} %` : '-'}</strong>{this.spark()}
                    {this.load === undefined && this.tasks.length > 0 && this.tasks.every(t => t.cpuMs === undefined)
                        && <span className='nf-muted'> (needs RTOS_CFG_RUNTIME_STATS)</span>}</div>
                <div><span className='nf-muted'>Up</span> <strong>{u ? `${days ? days + 'd ' : ''}${clock}` : '-'}</strong>
                    {u && <span className='nf-muted'> tick {u.tick} at {u.hz} Hz</span>}</div>
                <div><span className='nf-muted'>Last reset</span>
                    <strong className={badReset ? 'nf-bad' : ''}>{badReset && <i className='codicon codicon-warning' />} {u ? u.reset : '-'}</strong></div>
                <div><span className='nf-muted'>Least stack margin</span>
                    <strong>{m?.stacks?.leastMargin !== undefined ? `${m.stacks.leastMargin} B` : '-'}</strong>
                    {m?.stacks?.leastName && <span className='nf-muted'> in {m.stacks.leastName}</span>}</div>
                {m?.heap && <div><span className='nf-muted'>Heap</span>
                    <strong>{m.heap.free} B free</strong>
                    <span className='nf-muted'> of {m.heap.total}, least {m.heap.min}{m.heap.failed ? `, ${m.heap.failed} failed` : ''}</span></div>}
            </div>
            {this.restarts.map(r => <div key={r} className='nf-live-restart'><i className='codicon codicon-debug-restart' /> {r}</div>)}
            <table className='nf-live-tasks'>
                <thead><tr><th>id</th><th>task</th><th>state</th><th>prio</th><th>waits for</th><th className='nf-num'>CPU</th>
                    <th>stack</th><th className='nf-num'>overruns</th></tr></thead>
                <tbody>{this.tasks.map(t => <tr key={t.id} className={t.state === 'R' ? 'nf-running' : ''}>
                    <td className='nf-num'>{t.id}</td>
                    <td>{t.name}</td>
                    <td>{STATE_NAMES[t.state] ?? t.state}{t.core !== undefined ? ` (core ${t.core})` : ''}</td>
                    <td>{t.prio}{t.effPrio !== t.prio ? ` → ${t.effPrio}` : ''}</td>
                    <td>{t.wait === '-' ? '' : t.wait}{t.left !== undefined ? <span className='nf-muted'> {t.left} ticks</span> : ''}</td>
                    <td className='nf-num'>{t.cpu !== undefined ? `${t.cpu.toFixed(1)} %` : ''}</td>
                    <td>{this.stack(t)}</td>
                    <td className={'nf-num' + (t.newOverruns > 0 ? ' nf-bad' : '')}>{t.overruns}{t.newOverruns > 0 ? ` (+${t.newOverruns})` : ''}</td>
                </tr>)}</tbody>
            </table>
            {m?.notes.map(n => <div key={n} className='nf-muted'>{n}</div>)}
        </div>;
    }
}

@injectable()
export class NornForgeLive implements CommandContribution {

    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(NornForgeRunner) protected readonly runner: NornForgeRunner;

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(NornForgeRunCommands.LIVE, { execute: () => this.open() });
    }

    async open(): Promise<void> {
        if (!this.runner.monitorPort) {
            await this.runner.toggleMonitor();          // the view asks the board through the monitor
        }
        const widget = await this.widgets.getOrCreateWidget<NornForgeLiveWidget>(NornForgeLiveWidget.ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'bottom', mode: 'split-right' });
        }
        await this.shell.activateWidget(widget.id);
    }
}
