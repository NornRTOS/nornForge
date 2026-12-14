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
 * nornForge's typefaces (style/fonts.css). The code editor measures its characters
 * once; when JetBrains Mono arrives after that, the cursor and the selection sit off the
 * letters. So: the fonts loaded, then the editor measures again.
 ********************************************************************************/

import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { injectable } from '@theia/core/shared/inversify';
import * as monaco from '@theia/monaco-editor-core';

import '../../src/browser/style/fonts.css';

@injectable()
export class NornForgeFonts implements FrontendApplicationContribution {

    onStart(): void {
        const faces = ['400 13px Inter', 'italic 400 13px Inter', '700 13px Cinzel', '400 13px "JetBrains Mono"', 'italic 400 13px "JetBrains Mono"'];
        Promise.all(faces.map(f => document.fonts.load(f)))
            .then(() => monaco.editor.remeasureFonts())
            .catch(e => console.error('nornForge: the fonts did not load', e));
    }
}
