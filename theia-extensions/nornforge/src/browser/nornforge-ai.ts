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
 * nornForge's AI: the @nornRTOS chat agent, which answers from the nornRTOS API of the
 * project's own release through nornForge's MCP server (node/mcp-server-script.ts),
 * and Add Mistral, Mistral's models as OpenAI-compatible ones. All of it only when the
 * AI is switched on (it is off by default).
 ********************************************************************************/

import { AbstractStreamParsingChatAgent } from '@theia/ai-chat/lib/common';
import { PromptVariantSet } from '@theia/ai-core/lib/common';
import { AIActivationService } from '@theia/ai-core/lib/browser';
import { Command, CommandContribution, CommandRegistry, MessageService } from '@theia/core';
import { FrontendApplicationContribution, QuickInputService } from '@theia/core/lib/browser';
import { PreferenceScope, PreferenceService } from '@theia/core/lib/common/preferences';
import { inject, injectable } from '@theia/core/shared/inversify';
import { NornForgeService } from '../common/protocol';

/** The IDE's MCP client. Its type declarations pull in the MCP SDK's, which this
    TypeScript cannot read: the service's symbol at run time, the few calls typed here. */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const MCPFrontendService: symbol = require('@theia/ai-mcp/lib/common/mcp-server-manager').MCPFrontendService;
interface McpClient {
    addOrUpdateServer(description: { name: string, command: string, args: string[], env: { [key: string]: string }, autostart: boolean }): Promise<void>;
    isServerStarted(name: string): Promise<boolean>;
    startServer(name: string): Promise<void>;
}

export const MCP_SERVER_NAME = 'nornforge';
const tool = (name: string) => `~{mcp_${MCP_SERVER_NAME}_${name}}`;

export const NORNRTOS_AGENT_PROMPT: PromptVariantSet = {
    id: 'nornrtos-system',
    defaultVariant: {
        id: 'nornrtos-system-default',
        template: `# You are @nornRTOS, the nornRTOS expert of the nornForge IDE

nornRTOS is a small real-time kernel (nornCore) with modules (nornSHELL, nornStore, nornNET,
nornWIFI, nornHTTP, ...), written in C for the ESP32, AVR and Cortex-M boards. The user's
project builds with one release of it, and the API differs between releases.

## How you answer
1. Call ${tool('project')} first: it says the project's board, its nornRTOS release and its modules.
2. Before you name, explain or write a call, macro, type or setting of nornRTOS, look it up with
   ${tool('lookup')} (an exact name) or ${tool('search')} (words), and read more with ${tool('read')}
   when a declaration points elsewhere. Do not answer about the API from memory: what you
   remember may be another release, or not nornRTOS at all.
3. Cite every fact of the API with the source the tools give, as \`file:line (nornRTOS vX)\`,
   for example \`modules/nornCore/kernel/rtos.h:777 (nornRTOS v0.98.1)\`.
4. If the tools say a name is not in the project's release, say so plainly, and offer what
   the release has instead. Never make one up.
5. Code you write is for the project's board and release, uses only what the tools showed,
   and is commented the way nornRTOS's examples are: what each call does and why.

The project's own files can be read with ~{getFileContent} and listed with ~{getWorkspaceFileList}
(src/ is the application, include/rtos_config.h the kernel's configuration, app.mk the board and
the modules).
`
    }
};

@injectable()
export class NornRtosChatAgent extends AbstractStreamParsingChatAgent {
    id = 'nornRTOS';
    name = 'nornRTOS';
    description = 'Answers questions about nornRTOS from the API of the release your project builds with, '
        + 'with the file and line of every fact (nornForge\'s MCP server).';
    languageModelRequirements = [{ purpose: 'chat', identifier: 'default/code' }];
    protected defaultLanguageModelPurpose = 'chat';
    prompts = [NORNRTOS_AGENT_PROMPT];
    protected systemPromptId = NORNRTOS_AGENT_PROMPT.id;
}

export namespace NornForgeAiCommands {
    export const ADD_MISTRAL: Command = { id: 'nornforge.addMistral', category: 'nornForge', label: 'Add Mistral (AI models)...' };
}

const CUSTOM_MODELS = 'ai-features.openAiCustom.customOpenAiModels';

@injectable()
export class NornForgeAi implements FrontendApplicationContribution, CommandContribution {

    @inject(NornForgeService) protected readonly service: NornForgeService;
    @inject(MCPFrontendService) protected readonly mcp: McpClient;
    @inject(AIActivationService) protected readonly activation: AIActivationService;
    @inject(PreferenceService) protected readonly preferences: PreferenceService;
    @inject(QuickInputService) protected readonly quickInput: QuickInputService;
    @inject(MessageService) protected readonly messages: MessageService;

    /** Not awaited: the application is ready only after every onStart has returned. */
    onStart(): void {
        this.startMcp().catch(e => console.error('nornForge: the MCP server did not start', e));
        this.activation.onDidChangeActiveStatus(active => {
            if (active) {
                this.startMcp().catch(e => console.error('nornForge: the MCP server did not start', e));
            }
        });
    }

    protected starting: Promise<void> | undefined;

    /** nornForge's MCP server, registered with the IDE's MCP client (not in the user's
        settings: the program's path is nornForge's) and started when the AI is on; once,
        however often it is asked for at the same time. */
    protected startMcp(): Promise<void> {
        if (!this.starting) {
            this.starting = this.doStartMcp().finally(() => this.starting = undefined);
        }
        return this.starting;
    }

    protected async doStartMcp(): Promise<void> {
        await this.preferences.ready;
        if (!this.activation.isActive) {
            return;
        }
        const launch = await this.service.mcpLaunch();
        await this.mcp.addOrUpdateServer({ name: MCP_SERVER_NAME, command: launch.command, args: launch.args, env: launch.env, autostart: true });
        if (!(await this.mcp.isServerStarted(MCP_SERVER_NAME))) {
            await this.mcp.startServer(MCP_SERVER_NAME);
        }
    }

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(NornForgeAiCommands.ADD_MISTRAL, { execute: () => this.addMistral() });
    }

    /** Mistral Large and Codestral, as OpenAI-compatible models with the user's key. */
    protected async addMistral(): Promise<void> {
        const key = await this.quickInput.input({
            title: 'Add Mistral',
            prompt: 'Your Mistral API key (console.mistral.ai, API Keys). It is kept in your nornForge settings, '
                + 'as the keys of the other AI providers are.',
            password: true,
            ignoreFocusLost: true,
            validateInput: async v => v.trim().length >= 16 ? undefined : 'A Mistral key is 32 characters.'
        });
        if (!key) {
            return;
        }
        const url = 'https://api.mistral.ai/v1';
        const ours = [
            { model: 'mistral-large-latest', id: 'mistral-large', url, apiKey: key.trim(), developerMessageSettings: 'system', supportsStructuredOutput: false },
            { model: 'codestral-latest', id: 'codestral', url, apiKey: key.trim(), developerMessageSettings: 'system', supportsStructuredOutput: false }
        ];
        const current = this.preferences.get<{ id?: string, model: string }[]>(CUSTOM_MODELS, []) ?? [];
        const kept = current.filter(m => !ours.some(o => o.id === (m.id ?? m.model)));
        await this.preferences.set(CUSTOM_MODELS, [...kept, ...ours], PreferenceScope.User);
        this.messages.info('Mistral Large (mistral-large) and Codestral (codestral) are added. Choose them for an agent in '
            + 'AI Configuration, or as the default model; the AI itself is switched on in the settings (AI Features).');
    }
}
