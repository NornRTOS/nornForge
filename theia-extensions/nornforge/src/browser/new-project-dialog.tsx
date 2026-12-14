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
 * nornForge: the new project guide. Four pages over one ProjectOptions: the project
 * and its board, the kernel's basic settings, the advanced ones, and the tasks.
 ********************************************************************************/

import { DialogError, DialogMode } from '@theia/core/lib/browser/dialogs';
import { ReactDialog } from '@theia/core/lib/browser/dialogs/react-dialog';
import * as React from '@theia/core/shared/react';
import {
    FLAGS, FlagInfo, ProjectOptions, SdkInfo, TaskSpec, boardInfo, defaultOptions, flagValue, numTasks, usesTimerTask, validate
} from '../common/model';

type Page = 'project' | 'kernel' | 'advanced' | 'tasks';
const PAGES: { id: Page; label: string }[] = [
    { id: 'project', label: 'Project' },
    { id: 'kernel', label: 'Kernel' },
    { id: 'advanced', label: 'Advanced' },
    { id: 'tasks', label: 'Tasks' }
];

/** What the guide answers: the project, and the folder its own folder is made in. */
export interface NewProject {
    options: ProjectOptions;
    location: string;
}

export interface NewProjectHelpers {
    /** A folder from the file dialog, or undefined. */
    browse(current: string): Promise<string | undefined>;
    check(parent: string, name: string): Promise<{ parentExists: boolean, taken: boolean }>;
}

export class NewProjectDialog extends ReactDialog<NewProject> {

    protected options: ProjectOptions;
    protected page: Page = 'project';

    constructor(protected readonly sdk: SdkInfo, protected location: string, protected readonly helpers: NewProjectHelpers) {
        super({ title: 'New nornRTOS Project', maxWidth: 760 });
        const first = sdk.boards.find(b => b.id === 'esp32') ?? sdk.boards[0];
        this.options = defaultOptions(first ? first.id : 'esp32');
        this.node.classList.add('nornforge-dialog');
        this.appendCloseButton('Cancel');
        this.appendAcceptButton('Create');
    }

    get value(): NewProject {
        return { options: this.options, location: this.location };
    }

    protected override async isValid(value: NewProject, mode: DialogMode): Promise<DialogError> {
        const errors = validate(value.options);
        if (errors.length > 0) {
            return errors[0];
        }
        if (!value.location.trim()) {
            return 'Say where the project goes.';
        }
        const where = await this.helpers.check(value.location, value.options.name);
        return where.taken ? `There is a folder ${value.options.name} in ${value.location} already.` : '';
    }

    /** Enter in a field is not "Create": the guide has four pages to look at first. */
    protected override handleEnter(event: KeyboardEvent): boolean | void {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
            return false;
        }
        return super.handleEnter(event);
    }

    protected change(patch: Partial<ProjectOptions>): void {
        this.options = { ...this.options, ...patch };
        this.update();
        this.validate();
    }

    protected changeTask(index: number, patch: Partial<TaskSpec>): void {
        const old = this.options.tasks[index];
        let tasks = this.options.tasks.map((t, i) => i === index ? { ...t, ...patch } : t);
        if (patch.name !== undefined && patch.name !== old.name) {
            tasks = tasks.map(t => t.wakes === old.name ? { ...t, wakes: patch.name! } : t);     // the wakers follow a rename
        }
        if (patch.kind !== undefined && patch.kind !== 'worker') {
            tasks = tasks.map(t => t.wakes === tasks[index].name ? { ...t, wakes: '' } : t);
        }
        this.change({ tasks });
    }

    protected setBoard(id: string): void {
        const board = this.boardOf(id);
        const patch: Partial<ProjectOptions> = { board: id };
        if (!board.tickHz.includes(this.options.tickHz)) {
            patch.tickHz = board.tickHz[0];
        }
        if (board.small) {
            patch.timerTask = false;
        }
        this.change(patch);
    }

    protected boardOf(id: string) {
        return boardInfo(id, this.sdk.boards.find(b => b.id === id)?.arch);
    }

    protected render(): React.ReactNode {
        return <div className='nornforge-guide'>
            <div className='nornforge-tabs' role='tablist'>
                {PAGES.map(p => <button key={p.id} role='tab' aria-selected={this.page === p.id}
                    className={'nornforge-tab' + (this.page === p.id ? ' active' : '')}
                    onClick={() => { this.page = p.id; this.update(); }}>{p.label}</button>)}
            </div>
            <div className='nornforge-page'>
                {this.page === 'project' && this.renderProject()}
                {this.page === 'kernel' && this.renderFlags(false)}
                {this.page === 'advanced' && this.renderFlags(true)}
                {this.page === 'tasks' && this.renderTasks()}
            </div>
            <div className='nornforge-summary'>
                {this.options.name}.c for the {this.boardOf(this.options.board).label}: {this.options.tasks.length} task{this.options.tasks.length === 1 ? '' : 's'},
                {' '}RTOS_CFG_NUM_TASKS {numTasks(this.options)}, tick {this.options.tickHz} Hz. SDK: nornRTOS {this.sdk.version || '?'}.
            </div>
        </div>;
    }

    protected renderProject(): React.ReactNode {
        const o = this.options;
        return <>
            {this.sdk.problem && <div className='nornforge-warning'>{this.sdk.problem}</div>}
            <label className='nornforge-field'>
                <span>Project name</span>
                <input className='theia-input' type='text' value={o.name} spellCheck={false} autoFocus
                    onChange={e => this.change({ name: e.target.value })} />
                <small>The project's folder and its image are called this.</small>
            </label>
            <div className='nornforge-field'>
                <span>Location</span>
                <div className='nornforge-location'>
                    <input className='theia-input' type='text' value={this.location} spellCheck={false} aria-label='Location'
                        onChange={e => { this.location = e.target.value; this.update(); this.validate(); }} />
                    <button className='theia-button secondary' onClick={async () => {
                        const chosen = await this.helpers.browse(this.location);
                        if (chosen) {
                            this.location = chosen;
                            this.update();
                            this.validate();
                        }
                    }}>Browse...</button>
                </div>
                <small>The project is made in {joinPath(this.location, o.name || 'name')} (src/, include/, app.mk) and
                    opened as the workspace, one project per window as in PlatformIO.</small>
            </div>
            <div className='nornforge-field'>
                <span>Board</span>
                <div className='nornforge-boards'>
                    {this.sdk.boards.map(b => {
                        const info = this.boardOf(b.id);
                        return <label key={b.id} className={'nornforge-board' + (o.board === b.id ? ' selected' : '')}>
                            <input type='radio' name='nornforge-board' checked={o.board === b.id} onChange={() => this.setBoard(b.id)} />
                            <div>
                                <strong>{info.label}</strong>
                                <div>{info.cpu}</div>
                                <small>{info.note}</small>
                            </div>
                        </label>;
                    })}
                </div>
                <small>The boards of the installed SDK ({this.sdk.path}). New boards appear here when a public release has them.</small>
            </div>
        </>;
    }

    protected flagShown(f: FlagInfo): boolean {
        const board = this.boardOf(this.options.board);
        if (f.arch && !f.arch.includes(board.arch)) {
            return false;
        }
        // A switch the installed SDK does not know yet is left out, not written blindly.
        return this.sdk.knownFlags.length === 0 || this.sdk.knownFlags.includes(f.id);
    }

    protected renderFlag(f: FlagInfo): React.ReactNode {
        const o = this.options;
        const v = flagValue(o, f);
        const set = (value: number) => this.change({ flags: { ...o.flags, [f.id]: value } });
        return <div key={f.id} className='nornforge-flag'>
            {f.kind === 'bool'
                ? <label className='nornforge-check'>
                    <input type='checkbox' checked={v === 1} onChange={e => set(e.target.checked ? 1 : 0)} />
                    <span>{f.label}</span>
                </label>
                : <label className='nornforge-choice'>
                    <span>{f.label}</span>
                    <select className='theia-select' value={v} onChange={e => set(Number(e.target.value))}>
                        {f.choices!.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                </label>}
            <small>{f.help} <code>{f.id}</code></small>
        </div>;
    }

    protected renderFlags(advanced: boolean): React.ReactNode {
        const o = this.options;
        const board = this.boardOf(o.board);
        const timers = (o.flags.RTOS_CFG_SW_TIMERS ?? 1) === 1;
        return <>
            {!advanced && <div className='nornforge-flag'>
                <label className='nornforge-choice'>
                    <span>Tick rate</span>
                    <select className='theia-select' value={o.tickHz} onChange={e => this.change({ tickHz: Number(e.target.value) })}>
                        {board.tickHz.map(hz => <option key={hz} value={hz}>{hz} Hz ({1000 / hz} ms per tick)</option>)}
                    </select>
                </label>
                <small>How often the kernel looks at its clock. Every delay and period is a whole number of ticks. <code>RTOS_CFG_TICK_HZ</code></small>
            </div>}
            {advanced && <p className='nornforge-intro'>What most projects leave alone. Only the settings that differ from the kernel's
                defaults are written to rtos_config.h; the SDK's rtos_config.template.h has every one of them.</p>}
            {FLAGS.filter(f => f.advanced === advanced && this.flagShown(f)).map(f => this.renderFlag(f))}
            {advanced && <>
                <div className='nornforge-flag'>
                    <label className='nornforge-check'>
                        <input type='checkbox' checked={usesTimerTask(o)} disabled={!timers || board.small === true}
                            onChange={e => this.change({ timerTask: e.target.checked })} />
                        <span>Software timer callbacks run in a kernel task</span>
                    </label>
                    <small>{board.small ? `Not on the ${board.label}: no room for the task's stack. ` : ''}
                        The task takes the top priority slot and the callbacks may use the whole API.
                        Off, they run in the tick interrupt and add to the interrupt latency. <code>RTOS_CFG_TIMER_TASK_PRIO</code></small>
                </div>
                <div className='nornforge-flag'>
                    <label className='nornforge-choice'>
                        <span>Spare task slots</span>
                        <input className='theia-input nornforge-number' type='number' min={0} max={20} value={o.spareSlots}
                            onChange={e => this.change({ spareSlots: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
                    </label>
                    <small>Slots beyond the guide's tasks, for tasks you add later. Each costs one control block. <code>RTOS_CFG_NUM_TASKS</code></small>
                </div>
            </>}
        </>;
    }

    protected renderTasks(): React.ReactNode {
        const o = this.options;
        const workers = o.tasks.filter(t => t.kind === 'worker');
        const move = (i: number, d: number) => {
            const tasks = [...o.tasks];
            [tasks[i], tasks[i + d]] = [tasks[i + d], tasks[i]];
            this.change({ tasks });
        };
        const add = () => {
            let n = o.tasks.length + 1;
            while (o.tasks.some(t => t.name === `Task${n}`)) {
                n++;
            }
            this.change({ tasks: [...o.tasks, { name: `Task${n}`, kind: 'periodic', periodMs: 1000, action: 'none', stack: 'RTOS_STACK_DEFAULT', wakes: '' }] });
        };
        const remove = (i: number) => {
            const name = o.tasks[i].name;
            this.change({ tasks: o.tasks.filter((_, k) => k !== i).map(t => t.wakes === name ? { ...t, wakes: '' } : t) });
        };
        return <>
            <p className='nornforge-intro'>The tasks the project starts with, lowest priority first. Each gets a function with
                its loop written out and explained, and a line in main() that creates it.</p>
            <table className='nornforge-tasks'>
                <thead><tr><th>Prio</th><th>Name</th><th>Runs</th><th>Time (ms)</th><th>Does</th><th>Wakes</th><th>Stack</th><th></th></tr></thead>
                <tbody>
                    {o.tasks.map((t, i) => <tr key={i}>
                        <td>{i + 1}</td>
                        <td><input className='theia-input' type='text' value={t.name} spellCheck={false} aria-label='Task name'
                            onChange={e => this.changeTask(i, { name: e.target.value })} /></td>
                        <td><select className='theia-select' value={t.kind} aria-label='How the task runs'
                            onChange={e => this.changeTask(i, { kind: e.target.value as TaskSpec['kind'] })}>
                            <option value='periodic'>At a period</option>
                            <option value='delay'>With a pause</option>
                            <option value='worker'>When woken</option>
                        </select></td>
                        <td>{t.kind === 'worker' ? '' : <input className='theia-input nornforge-number' type='number' min={1} value={t.periodMs} aria-label='Milliseconds'
                            onChange={e => this.changeTask(i, { periodMs: Math.floor(Number(e.target.value) || 0) })} />}</td>
                        <td><select className='theia-select' value={t.action} aria-label='What the task does'
                            onChange={e => this.changeTask(i, { action: e.target.value as TaskSpec['action'] })}>
                            <option value='led'>Toggle the LED</option>
                            <option value='print'>Print a line</option>
                            <option value='none'>Nothing yet</option>
                        </select></td>
                        <td><select className='theia-select' value={t.wakes} aria-label='Worker task to wake'
                            onChange={e => this.changeTask(i, { wakes: e.target.value })}>
                            <option value=''>-</option>
                            {workers.filter(w => w.name !== t.name).map(w => <option key={w.name} value={w.name}>{w.name}</option>)}
                        </select></td>
                        <td><select className='theia-select' value={t.stack} aria-label='Stack size'
                            onChange={e => this.changeTask(i, { stack: e.target.value as TaskSpec['stack'] })}>
                            <option value='RTOS_STACK_DEFAULT'>Default</option>
                            <option value='RTOS_STACK_LARGE'>Large</option>
                        </select></td>
                        <td className='nornforge-row-actions'>
                            <button className='theia-button secondary' title='Higher priority' disabled={i === o.tasks.length - 1} onClick={() => move(i, 1)}>↓</button>
                            <button className='theia-button secondary' title='Lower priority' disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                            <button className='theia-button secondary' title='Remove the task' disabled={o.tasks.length === 1} onClick={() => remove(i)}>✕</button>
                        </td>
                    </tr>)}
                </tbody>
            </table>
            <button className='theia-button secondary' onClick={add}>Add a task</button>
            <div className='nornforge-flag'>
                <label className='nornforge-check'>
                    <input type='checkbox' checked={o.idleHook} onChange={e => this.change({ idleHook: e.target.checked })} />
                    <span>An idle hook that counts the idle loops</span>
                </label>
                <small>The kernel calls rtos_idleHook when no task has anything to do; the printing tasks show the count.</small>
            </div>
            <small>A task "at a period" does not drift (rtos_waitPeriodic); "with a pause" waits from when its work is done (rtos_delay);
                "when woken" waits on a semaphore that the task named under Wakes gives.</small>
        </>;
    }
}

function joinPath(dir: string, name: string): string {
    return dir.endsWith('/') ? dir + name : `${dir}/${name}`;
}
