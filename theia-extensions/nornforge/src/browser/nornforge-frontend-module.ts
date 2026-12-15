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
import { FrontendApplicationContribution, WebSocketConnectionProvider, WidgetFactory } from '@theia/core/lib/browser';
import { ContainerModule } from '@theia/core/shared/inversify';
import { PreferenceConfigurations } from '@theia/core/lib/common/preferences/preference-configurations';
import { NornPreferenceConfigurations } from '../common/norn-configurations';
import { ToolbarDefaultsFactory } from '@theia/toolbar/lib/browser/toolbar-defaults';
import { ToolbarContribution } from '@theia/toolbar/lib/browser/toolbar-interfaces';
import { NornForgeFonts } from './nornforge-fonts';
import { NornForgeAboutDialog, NornForgeTheme, NornForgeWelcomeWidget } from './nornforge-branding';
import { AboutDialog } from '@theia/core/lib/browser/about-dialog';
import { GettingStartedWidget } from '@theia/getting-started/lib/browser/getting-started-widget';
import { NornForgeTools } from './nornforge-tools';
import { NornForgeRunner } from './nornforge-runner';
import { NornForgeMemory, NornForgeMemoryWidget } from './nornforge-memory';
import { NornForgeTrace } from './nornforge-trace';
import { NornForgeTasks, NornForgeTasksWidget } from './nornforge-tasks';
import { NornForgeAi, NornRtosChatAgent } from './nornforge-ai';
import { Agent } from '@theia/ai-core/lib/common';
import { ChatAgent } from '@theia/ai-chat/lib/common';
import { NornForgePlotter, NornForgePlotterWidget } from './nornforge-plotter';
import { NornForgeLive, NornForgeLiveWidget } from './nornforge-live';
import { PreferenceContribution } from '@theia/core/lib/common/preferences';
import { MonitorPreferenceSchema } from '../common/monitor';
import { NornForgeRunContribution, NornForgeToolbarStatus, nornForgeToolbarDefaults } from './nornforge-toolbar';
import { NORNFORGE_SERVICE_PATH, NornForgeService } from '../common/protocol';
import { NornForgeContribution } from './nornforge-contribution';

import '../../src/browser/style/nornforge.css';

export default new ContainerModule((bind, _unbind, isBound, rebind) => {
    rebind(PreferenceConfigurations).to(NornPreferenceConfigurations).inSingletonScope();

    bind(NornForgeService).toDynamicValue(ctx =>
        ctx.container.get(WebSocketConnectionProvider).createProxy<NornForgeService>(NORNFORGE_SERVICE_PATH)
    ).inSingletonScope();
    bind(NornForgeContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(NornForgeContribution);
    bind(MenuContribution).toService(NornForgeContribution);

    bind(NornForgeTheme).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(NornForgeTheme);
    bind(NornForgeWelcomeWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: GettingStartedWidget.ID,
        createWidget: () => ctx.container.get<NornForgeWelcomeWidget>(NornForgeWelcomeWidget)
    })).inSingletonScope();
    if (isBound(AboutDialog)) {
        rebind(AboutDialog).to(NornForgeAboutDialog).inSingletonScope();
    } else {
        bind(AboutDialog).to(NornForgeAboutDialog).inSingletonScope();
    }

    bind(NornForgeTools).toSelf().inSingletonScope();
    bind(CommandContribution).toService(NornForgeTools);
    bind(NornForgeFonts).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(NornForgeFonts);

    bind(NornForgeRunner).toSelf().inSingletonScope();
    bind(NornForgeMemoryWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: NornForgeMemoryWidget.ID,
        createWidget: () => ctx.container.get<NornForgeMemoryWidget>(NornForgeMemoryWidget)
    })).inSingletonScope();
    bind(PreferenceContribution).toConstantValue({ schema: MonitorPreferenceSchema });
    bind(NornForgePlotterWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: NornForgePlotterWidget.ID,
        createWidget: () => ctx.container.get<NornForgePlotterWidget>(NornForgePlotterWidget)
    })).inSingletonScope();
    bind(NornForgeLiveWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: NornForgeLiveWidget.ID,
        createWidget: () => ctx.container.get<NornForgeLiveWidget>(NornForgeLiveWidget)
    })).inSingletonScope();
    bind(NornForgeLive).toSelf().inSingletonScope();
    bind(CommandContribution).toService(NornForgeLive);
    bind(NornForgePlotter).toSelf().inSingletonScope();
    bind(CommandContribution).toService(NornForgePlotter);
    bind(NornRtosChatAgent).toSelf().inSingletonScope();
    bind(Agent).toService(NornRtosChatAgent);
    bind(ChatAgent).toService(NornRtosChatAgent);
    bind(NornForgeAi).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(NornForgeAi);
    bind(CommandContribution).toService(NornForgeAi);
    bind(NornForgeTasksWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: NornForgeTasksWidget.ID,
        createWidget: () => ctx.container.get<NornForgeTasksWidget>(NornForgeTasksWidget)
    })).inSingletonScope();
    bind(NornForgeTasks).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(NornForgeTasks);
    bind(CommandContribution).toService(NornForgeTasks);
    bind(NornForgeTrace).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(NornForgeTrace);
    bind(CommandContribution).toService(NornForgeTrace);
    bind(NornForgeMemory).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(NornForgeMemory);
    bind(CommandContribution).toService(NornForgeMemory);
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
