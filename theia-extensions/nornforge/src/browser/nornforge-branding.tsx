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
 * nornForge's face: the colour theme nornForge Dark (theme/nornforge-dark.ts), the
 * welcome page and the About dialog, with the logo of branding/.
 ********************************************************************************/

import { CommandService } from '@theia/core';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AboutDialog } from '@theia/core/lib/browser/about-dialog';
import * as React from '@theia/core/shared/react';
import { inject, injectable } from '@theia/core/shared/inversify';
import { GettingStartedWidget } from '@theia/getting-started/lib/browser/getting-started-widget';
import { MonacoThemingService } from '@theia/monaco/lib/browser/monaco-theming-service';
import { NornForgeService } from '../common/protocol';
import { NORNFORGE_DARK } from './theme/nornforge-dark';

import '../../src/browser/style/branding.css';

export const NORNFORGE_VERSION = '0.1.0';
export const NORNFORGE_THEME_ID = 'nornforge-dark';

const LINKS = [
    { label: 'nornRTOS', url: 'https://github.com/NornRTOS/nornRTOS', detail: 'the SDK: the kernel, the modules, the examples' },
    { label: 'nornDocs', url: 'https://github.com/NornRTOS/nornDocs', detail: 'the user guide, the kernel\'s design, the API reference' }
];

/** The theme, registered before the window takes its colours. */
@injectable()
export class NornForgeTheme implements FrontendApplicationContribution {

    @inject(MonacoThemingService) protected readonly theming: MonacoThemingService;

    initialize(): void {
        this.theming.registerParsedTheme({ id: NORNFORGE_THEME_ID, label: 'nornForge Dark', uiTheme: 'vs-dark', json: NORNFORGE_DARK });
    }
}

@injectable()
export class NornForgeWelcomeWidget extends GettingStartedWidget {

    @inject(CommandService) protected readonly commands: CommandService;
    @inject(NornForgeService) protected readonly nornForge: NornForgeService;

    protected release = '';

    protected override async doInit(): Promise<void> {
        await super.doInit();
        this.title.label = 'Welcome';
        this.nornForge.getSdkInfo().then(sdk => {
            this.release = sdk.custom ? `a tree of your own (${sdk.version})` : sdk.version;
            this.update();
        }).catch(() => undefined);
    }

    protected link(label: string, run: () => void, icon: string, detail?: string): React.ReactNode {
        return <div className='gs-action-container nf-action' key={label}>
            <a role='button' tabIndex={0} onClick={run} onKeyDown={e => { if (e.key === 'Enter') { run(); } }}>
                <i className={`codicon codicon-${icon}`} /> {label}
            </a>
            {detail && <span className='gs-action-details'>{detail}</span>}
        </div>;
    }

    protected override render(): React.ReactNode {
        return <div className='gs-container nf-welcome'>
            <div className='nf-hero'>
                <div className='nf-logo-wide' role='img' aria-label='nornForge' />
                <p className='nf-tagline'>The IDE of nornRTOS: a small real-time kernel and its modules, from the first blink to Wi-Fi.</p>
            </div>
            <div className='nf-columns'>
                <div className='nf-column'>
                    <h3 className='gs-section-header'><i className='codicon codicon-flame' /> Start</h3>
                    {this.link('New nornRTOS Project...', () => this.commands.executeCommand('nornforge.newProject'), 'new-folder',
                        'a board, the modules, the tasks; the example code explains every call')}
                    {this.link('Open an Example...', () => this.commands.executeCommand('nornforge.openExample'), 'book',
                        'one of nornRTOS\'s examples, copied to a project of its own')}
                    {this.link('Open a Project...', () => this.commands.executeCommand('workspace:openFolder'), 'folder-opened',
                        'a folder made by nornForge, or any nornRTOS application')}
                    {this.link('Install Tools...', () => this.commands.executeCommand('nornforge.installTools'), 'tools',
                        'the compilers and uploaders a board needs')}
                    <div className='nf-gap' />
                    {this.renderRecentWorkspaces()}
                </div>
                <div className='nf-column'>
                    <h3 className='gs-section-header'><i className='codicon codicon-tag' /> nornRTOS</h3>
                    <p className='nf-release'>{this.release ? <>New projects are made with <strong>{this.release}</strong>. A project keeps its
                        release until you change it (the status bar, or nornForge: Change nornRTOS Version).</> : 'Looking for the newest release...'}</p>
                    {this.link('Fetch the Newest Release', () => this.commands.executeCommand('nornforge.updateSdk'), 'cloud-download')}
                    <div className='nf-gap' />
                    <h3 className='gs-section-header'><i className='codicon codicon-book' /> Learn</h3>
                    {LINKS.map(l => this.link(l.label, () => this.windowService.openNewWindow(l.url, { external: true }), 'link-external', l.detail))}
                </div>
            </div>
            <div className='gs-preference-container'>
                {this.renderPreferences()}
            </div>
        </div>;
    }
}

@injectable()
export class NornForgeAboutDialog extends AboutDialog {

    protected override renderHeader(): React.ReactNode {
        // The application's own version is Blueprint's numbering; Theia's is @theia/core's.
        const theia = this.extensionsInfos.find(e => e.name === '@theia/core')?.version;
        return <div className='nf-about'>
            <div className='nf-logo-wide nf-about-logo' role='img' aria-label='nornForge' />
            <p><strong>nornForge {NORNFORGE_VERSION}</strong>, the IDE of nornRTOS, by Tenforward AB.</p>
            <p>Built on CDT Cloud Blueprint and Eclipse Theia{theia ? ` (${theia})` : ''}.</p>
            <p className='nf-licences'>
                nornForge's extension: Apache License 2.0. Inter, Cinzel and JetBrains Mono: SIL Open Font License 1.1.
                Eclipse Theia and CDT Cloud: EPL-2.0 or GPL-2.0 with the Classpath exception; their own licences for the rest.
            </p>
        </div>;
    }
}
