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
import { WebSocketConnectionProvider } from '@theia/core/lib/browser';
import { ContainerModule } from '@theia/core/shared/inversify';
import { NORNFORGE_SERVICE_PATH, NornForgeService } from '../common/protocol';
import { NornForgeContribution } from './nornforge-contribution';

import '../../src/browser/style/nornforge.css';

export default new ContainerModule(bind => {
    bind(NornForgeService).toDynamicValue(ctx =>
        ctx.container.get(WebSocketConnectionProvider).createProxy<NornForgeService>(NORNFORGE_SERVICE_PATH)
    ).inSingletonScope();
    bind(NornForgeContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(NornForgeContribution);
    bind(MenuContribution).toService(NornForgeContribution);
});
