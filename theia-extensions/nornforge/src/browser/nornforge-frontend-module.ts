/* eslint-disable @typescript-eslint/tslint/config */
/********************************************************************************
 * Copyright (C) 2026 Tenforward AB.
 *
 * Licensed under the Apache License, Version 2.0; see the LICENSE file of this
 * extension (theia-extensions/nornforge) or http://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 ********************************************************************************/

import { CommandContribution, MenuContribution } from '@theia/core';
import { FrontendApplicationContribution, WebSocketConnectionProvider } from '@theia/core/lib/browser';
import { ContainerModule } from '@theia/core/shared/inversify';
import { ToolbarDefaultsFactory } from '@theia/toolbar/lib/browser/toolbar-defaults';
import { ToolbarContribution } from '@theia/toolbar/lib/browser/toolbar-interfaces';
import { NornForgeFonts } from './nornforge-fonts';
import { NornForgeTools } from './nornforge-tools';
import { NornForgeRunner } from './nornforge-runner';
import { NornForgeRunContribution, NornForgeToolbarStatus, nornForgeToolbarDefaults } from './nornforge-toolbar';
import { NORNFORGE_SERVICE_PATH, NornForgeService } from '../common/protocol';
import { NornForgeContribution } from './nornforge-contribution';

import '../../src/browser/style/nornforge.css';

export default new ContainerModule((bind, _unbind, isBound, rebind) => {
    bind(NornForgeService).toDynamicValue(ctx =>
        ctx.container.get(WebSocketConnectionProvider).createProxy<NornForgeService>(NORNFORGE_SERVICE_PATH)
    ).inSingletonScope();
    bind(NornForgeContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(NornForgeContribution);
    bind(MenuContribution).toService(NornForgeContribution);

    bind(NornForgeTools).toSelf().inSingletonScope();
    bind(CommandContribution).toService(NornForgeTools);
    bind(NornForgeFonts).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(NornForgeFonts);

    bind(NornForgeRunner).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(NornForgeRunner);
    bind(NornForgeRunContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(NornForgeRunContribution);
    bind(FrontendApplicationContribution).toService(NornForgeRunContribution);
    bind(NornForgeToolbarStatus).toSelf().inSingletonScope();
    bind(ToolbarContribution).toService(NornForgeToolbarStatus);
    if (isBound(ToolbarDefaultsFactory)) {
        rebind(ToolbarDefaultsFactory).toConstantValue(nornForgeToolbarDefaults);
    } else {
        bind(ToolbarDefaultsFactory).toConstantValue(nornForgeToolbarDefaults);
    }
});
