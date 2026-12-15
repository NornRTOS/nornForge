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
 * nornForge: Open Example. The SDK's examples, each with the boards it is made for;
 * the one chosen is copied to a project of its own.
 ********************************************************************************/

import { DialogError, DialogMode } from '@theia/core/lib/browser/dialogs';
import { ReactDialog } from '@theia/core/lib/browser/dialogs/react-dialog';
import * as React from '@theia/core/shared/react';
import { ExampleInfo, ExampleProject } from '../common/examples';
import { SdkInfo, boardInfo } from '../common/model';
import { NewProjectHelpers } from './new-project-dialog';

export class ExampleDialog extends ReactDialog<ExampleProject> {

    protected chosen: ExampleInfo | undefined;
    protected board = '';
    protected name = '';

    constructor(protected readonly sdk: SdkInfo, protected readonly examples: ExampleInfo[], protected location: string,
        protected readonly helpers: NewProjectHelpers) {
        super({ title: `nornRTOS Examples (nornRTOS ${sdk.version})`, maxWidth: 820 });
        this.node.classList.add('nornforge-dialog');
        this.appendCloseButton('Cancel');
        this.appendAcceptButton('Create Project');
        const first = examples.find(e => e.id === 'hello') ?? examples.find(e => this.why(e) === '');
        if (first) {
            this.choose(first);
        }
    }

    get value(): ExampleProject {
        return { example: this.chosen?.id ?? '', name: this.name, board: this.board, location: this.location };
    }

    /** The boards of this SDK the example is made for. */
    protected boardsOf(e: ExampleInfo): string[] {
        const all = this.sdk.boards.map(b => b.id);
        return e.boards ? e.boards.filter(b => all.includes(b)) : all;
    }

    /** Why an example cannot be made into a project here, or ''. */
    protected why(e: ExampleInfo): string {
        if (e.missing.length > 0) {
            return `Needs ${e.missing.join(', ')}, which nornRTOS ${this.sdk.version} names but has not published yet.`;
        }
        return this.boardsOf(e).length === 0 ? 'Made for boards this SDK does not have.' : '';
    }

    protected choose(e: ExampleInfo): void {
        this.chosen = e;
        const boards = this.boardsOf(e);
        if (!boards.includes(this.board)) {
            this.board = boards.includes(e.defaultBoard) ? e.defaultBoard : boards[0] ?? '';
        }
        this.name = e.id;
        this.update();
        this.validate();
    }

    protected override async isValid(value: ExampleProject, mode: DialogMode): Promise<DialogError> {
        if (!this.chosen || this.why(this.chosen)) {
            return 'Choose an example.';
        }
        if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(value.name)) {
            return 'The project name starts with a letter and has only letters, digits, - and _.';
        }
        if (!value.location.trim()) {
            return 'Say where the project goes.';
        }
        const where = await this.helpers.check(value.location, value.name);
        return where.taken ? `There is a folder ${value.name} in ${value.location} already.` : '';
    }

    protected override handleEnter(event: KeyboardEvent): boolean | void {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
            return false;
        }
        return super.handleEnter(event);
    }

    protected render(): React.ReactNode {
        const e = this.chosen;
        return <div className='nornforge-guide'>
            <p className='nornforge-intro'>The examples of the nornRTOS release, each copied to a project of its own: its sources
                to src/, its headers to include/, its app.mk as it is with the board chosen. Your copy is yours to change; the
                SDK's stays as it is.</p>
            <div className='nornforge-modules nornforge-examples'>
                {this.examples.map(x => {
                    const why = this.why(x);
                    return <label key={x.id} className={'nornforge-module' + (e?.id === x.id ? ' selected' : '') + (why ? ' disabled' : '')}>
                        <input type='radio' name='nornforge-example' checked={e?.id === x.id} disabled={!!why} onChange={() => this.choose(x)} />
                        <div>
                            <strong>{x.id}</strong>
                            <div>{x.summary}</div>
                            <small>{why || <>
                                {x.modules.length > 0 ? `nornCore, ${x.modules.join(', ')}` : 'nornCore only'}
                                {x.boards ? `; for ${x.boards.map(b => boardInfo(b).label).join(', ')}` : '; every board'}
                                {x.boardOnly ? '; on the board only (no emulator)' : ''}.
                            </>}</small>
                        </div>
                    </label>;
                })}
            </div>
            {e && <>
                <div className='nornforge-pair'>
                    <label className='nornforge-field'>
                        <span>Board</span>
                        <select className='theia-select' value={this.board} onChange={ev => { this.board = ev.target.value; this.update(); }}>
                            {this.boardsOf(e).map(b => <option key={b} value={b}>{boardInfo(b).label}</option>)}
                        </select>
                    </label>
                    <label className='nornforge-field'>
                        <span>Project name</span>
                        <input className='theia-input' type='text' value={this.name} spellCheck={false}
                            onChange={ev => { this.name = ev.target.value; this.update(); this.validate(); }} />
                    </label>
                </div>
                <div className='nornforge-field'>
                    <span>Location</span>
                    <div className='nornforge-location'>
                        <input className='theia-input' type='text' value={this.location} spellCheck={false} aria-label='Location'
                            onChange={ev => { this.location = ev.target.value; this.update(); this.validate(); }} />
                        <button className='theia-button secondary' onClick={async () => {
                            const chosen = await this.helpers.browse(this.location);
                            if (chosen) {
                                this.location = chosen;
                                this.update();
                                this.validate();
                            }
                        }}>Browse...</button>
                    </div>
                    <small>The project is made in {this.location.replace(/\/$/, '')}/{this.name || 'name'}.
                        {e.secrets ? ' The network\'s name and password go in include/nw_secrets.h (placeholders until then; not in git).' : ''}</small>
                </div>
            </>}
        </div>;
    }
}
