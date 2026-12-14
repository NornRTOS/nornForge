/* eslint-disable @typescript-eslint/tslint/config */
/********************************************************************************
 * Copyright (C) 2026 Tenforward AB.
 *
 * Licensed under the Apache License, Version 2.0; see the LICENSE file of this
 * extension (theia-extensions/nornforge) or http://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 ********************************************************************************/

import { ConnectionHandler, JsonRpcConnectionHandler } from '@theia/core';
import { BackendApplicationContribution } from '@theia/core/lib/node';
import { ContainerModule } from '@theia/core/shared/inversify';
import { PreferenceConfigurations } from '@theia/core/lib/common/preferences/preference-configurations';
import { NornPreferenceConfigurations } from '../common/norn-configurations';
import { NORNFORGE_SERVICE_PATH, NornForgeService } from '../common/protocol';
import { NornForgeServiceImpl } from './nornforge-service';

export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
    rebind(PreferenceConfigurations).to(NornPreferenceConfigurations).inSingletonScope();

    bind(NornForgeServiceImpl).toSelf().inSingletonScope();
    bind(NornForgeService).toService(NornForgeServiceImpl);
    bind(BackendApplicationContribution).toService(NornForgeServiceImpl);
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new JsonRpcConnectionHandler(NORNFORGE_SERVICE_PATH, () => ctx.container.get<NornForgeService>(NornForgeService))
    ).inSingletonScope();
});
