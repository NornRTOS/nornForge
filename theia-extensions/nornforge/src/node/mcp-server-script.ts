/* eslint-disable @typescript-eslint/tslint/config */
/********************************************************************************
 * Copyright (C) 2026 Tenforward AB.
 *
 * Licensed under the Apache License, Version 2.0; see the LICENSE file of this
 * extension (theia-extensions/nornforge) or http://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 ********************************************************************************/
/**
 * nornForge's MCP server: the nornRTOS API of a project's own release, for an AI. A plain
 * Node program with no modules of its own, written to ~/.nornforge/nornforge-mcp.js and
 * run over stdio (MCP's newline-delimited JSON-RPC):
 *     node nornforge-mcp.js [PROJECT]
 * The project is the one named in the call, else the one nornForge has chosen
 * (~/.nornforge/nornforge-state.json, nornforge.currentProject), else PROJECT, else the
 * working folder. Its Makefile names the SDK (NORN_RTOS, NORNRTOS_VERSION); everything
 * the tools answer comes from that tree, with the file and line it is on.
 *
 * Tools: project (the release, the board, the modules), lookup (a function, macro or
 * type: its declaration and documentation), search (words in the API, the READMEs, the
 * configuration template, the examples), read (lines of a file of the SDK).
 */
export const MCP_SERVER_SCRIPT = String.raw`'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = os.homedir();
const STATE = path.join(HOME, '.nornforge', 'nornforge-state.json');
const fallbackProject = process.argv[2] || process.cwd();

/** The project: the call's, nornForge's current one, the command line's, the working folder. */
function projectDir(given) {
    if (given) {
        return path.resolve(given.replace(/^~(?=\/|$)/, HOME));
    }
    try {
        const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
        if (state['nornforge.currentProject']) {
            return state['nornforge.currentProject'];
        }
    } catch (e) { /* none chosen */ }
    return fallbackProject;
}

function readText(file) {
    try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; }
}

/** The project's SDK, release and board, from its Makefile and app.mk. */
function projectInfo(dir) {
    const makefile = readText(path.join(dir, 'Makefile'));
    const appMk = readText(path.join(dir, 'app.mk'));
    if (!makefile) {
        throw new Error('no nornRTOS project at ' + dir + ' (no Makefile): open one in nornForge, or name it');
    }
    const version = (/^NORNRTOS_VERSION\s*:?=\s*(\S+)/m.exec(makefile) || [])[1] || '';
    const raw = (/^NORN_RTOS\s*\??:?=\s*(\S+)/m.exec(makefile) || [])[1] || '';
    const sdk = raw.replace(/\$\(HOME\)/g, HOME).replace(/\$\(NORNRTOS_VERSION\)/g, version).replace(/^~(?=\/)/, HOME);
    if (!sdk || !fs.existsSync(path.join(sdk, 'modules', 'nornCore'))) {
        throw new Error('the SDK of ' + dir + ' is not there (' + (sdk || 'no NORN_RTOS') + '): open the project in nornForge, which fetches it');
    }
    const modules = [];
    for (const line of appMk.split('\n')) {
        if (line.trim().startsWith('#')) {
            continue;
        }
        const re = /modules\/(norn\w+)/g;
        let m;
        while ((m = re.exec(line))) {
            if (!modules.includes(m[1])) {
                modules.push(m[1]);
            }
        }
    }
    return {
        dir, name: (/^APP\s*:?=\s*(\S+)/m.exec(makefile) || [])[1] || path.basename(dir),
        board: (/^BOARD\s*\??=\s*(\S+)/m.exec(appMk) || [])[1] || '', version: version || 'a tree of its own', sdk, modules
    };
}

/** Vendor code and the SDK's own tests are not nornRTOS's API. */
const NOT_API = /\/(supplicant|cyw43|stubs|esp_private|esp_supplicant|test|tests|apps|build|third_party|vendor)\//;

function walk(dir, out, depth) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
        if (e.name.startsWith('.')) {
            continue;
        }
        const p = path.join(dir, e.name);
        if (e.isDirectory() && depth < 8) {
            walk(p, out, depth + 1);
        } else if (e.isFile()) {
            out.push(p);
        }
    }
}

const indexes = new Map();

/** The SDK's API (declarations with their documentation) and its text (READMEs, the
    configuration template, the examples), read once per tree. */
function indexOf(sdk) {
    if (indexes.has(sdk)) {
        return indexes.get(sdk);
    }
    const files = [];
    walk(sdk, files, 0);
    const rel = f => path.relative(sdk, f).split(path.sep).join('/');
    const decls = [];
    const texts = [];
    for (const f of files) {
        const r = '/' + rel(f);
        if (NOT_API.test(r)) {
            continue;
        }
        if (f.endsWith('.h') && /^\/modules\//.test(r)) {
            declarations(readText(f), rel(f), decls);
            texts.push({ file: rel(f), kind: 'header' });
        } else if (/README\.md$/.test(f) || /rtos_config\.template\.h$/.test(f)) {
            texts.push({ file: rel(f), kind: 'doc' });
        } else if (/^\/examples\/[^/]+\/[^/]+\.(c|h|mk)$/.test(r)) {
            texts.push({ file: rel(f), kind: 'example' });
        }
    }
    const index = { decls, texts };
    indexes.set(sdk, index);
    return index;
}

/** The declarations of a header: functions, macros, types, each with the comment before it. */
function declarations(text, file, out) {
    const lines = text.split('\n');
    let comment = [];
    let inComment = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const t = line.trim();
        if (inComment) {
            comment.push(line);
            if (t.includes('*/')) {
                inComment = false;
            }
            continue;
        }
        if (t.startsWith('/*')) {
            comment = [line];
            inComment = !t.includes('*/', 2);
            continue;
        }
        if (t === '' ) {
            if (lines[i + 1] !== undefined && lines[i + 1].trim() === '') {
                comment = [];
            }
            continue;
        }
        let name = '';
        let kind = '';
        let decl = line;
        let m;
        if ((m = /^#\s*define\s+([A-Za-z_]\w*)(\([^)]*\))?/.exec(t))) {
            name = m[1];
            kind = m[2] ? 'macro' : 'constant';
            let j = i;
            while (lines[j].trimEnd().endsWith('\\') && j < i + 12) {
                j++;
            }
            decl = lines.slice(i, j + 1).join('\n');
        } else if ((m = /^typedef\b[\s\S]*?\b([A-Za-z_]\w*)\s*;\s*$/.exec(t)) && !t.includes('{')) {
            name = m[1];
            kind = 'type';
        } else if ((m = /^(typedef\s+)?(struct|enum|union)\s+([A-Za-z_]\w*)?\s*\{?\s*$/.exec(t))) {
            // A struct or enum: its body up to the closing brace, the typedef name after it.
            let j = i;
            let depth = 0;
            let seen = false;
            for (; j < lines.length && j < i + 80; j++) {
                for (const c of lines[j]) {
                    if (c === '{') { depth++; seen = true; }
                    if (c === '}') { depth--; }
                }
                if (seen && depth === 0) {
                    break;
                }
            }
            const close = (/}\s*([A-Za-z_]\w*)\s*;/.exec(lines[j] || '') || [])[1];
            name = close || m[3] || '';
            kind = m[2];
            decl = lines.slice(i, j + 1).join('\n');
            i = j;
        } else if (/^[A-Za-z_][\w\s\*]*\b([A-Za-z_]\w*)\s*\(/.test(t) && !/^(if|while|for|return|switch)\b/.test(t)) {
            // A function: its prototype up to the ; (or the { of an inline one).
            m = /\b([A-Za-z_]\w*)\s*\(/.exec(t);
            name = m[1];
            kind = 'function';
            let j = i;
            while (j < lines.length && j < i + 10 && !/[;{]\s*(\/\/.*|\/\*.*)?$/.test(lines[j].trim())) {
                j++;
            }
            decl = lines.slice(i, j + 1).join('\n').replace(/\{[\s\S]*$/, '{ ... }');
        }
        if (name && !/^_*(INCLUDED|H)$/.test(name) && !/_H_?$|_INCLUDED$/.test(name)) {
            const doc = comment.join('\n')
                .replace(/^\s*\/\*\*?<?/, '').replace(/\*\/\s*$/, '')
                .split('\n').map(l => l.replace(/^\s*\*\s?/, '')).join('\n').trim();
            out.push({ name, kind, decl: decl.trim(), doc, file, line: i + 1 });
        }
        comment = [];
    }
}

function where(info, file, line) {
    return file + (line ? ':' + line : '') + ' (nornRTOS ' + info.version + ')';
}

function lookup(args) {
    const info = projectInfo(projectDir(args.project));
    const { decls } = indexOf(info.sdk);
    const name = String(args.name || '').trim().replace(/\(\)$/, '');
    let found = decls.filter(d => d.name === name);
    let note = '';
    if (found.length === 0) {
        const lower = name.toLowerCase();
        found = decls.filter(d => d.name.toLowerCase().includes(lower)).slice(0, 12);
        note = found.length > 0
            ? name + ' is not declared in nornRTOS ' + info.version + '. Names like it:\n\n'
            : name + ' is not in nornRTOS ' + info.version + ' (the release this project builds with), nor anything named like it.';
    }
    return note + found.slice(0, 12).map(d => '### ' + d.name + ' (' + d.kind + ')\nSource: ' + where(info, d.file, d.line)
        + '\n\n` + '```c' + String.raw`\n' + d.decl + '\n` + '```' + String.raw`\n' + (d.doc ? '\n' + d.doc + '\n' : '')).join('\n');
}

function search(args) {
    const info = projectInfo(projectDir(args.project));
    const { decls, texts } = indexOf(info.sdk);
    const words = String(args.query || '').toLowerCase().split(/[^a-z0-9_]+/).filter(w => w.length > 1);
    if (words.length === 0) {
        return 'Give words to search for.';
    }
    const limit = Math.min(Number(args.limit) || 12, 40);
    const score = text => {
        const t = text.toLowerCase();
        let s = 0;
        for (const w of words) {
            if (t.includes(w)) {
                s++;
            }
        }
        return s;
    };
    const hits = [];
    for (const d of decls) {
        const s = score(d.name) * 3 + score(d.doc);
        if (s >= Math.min(words.length, 2) || score(d.name) > 0) {
            hits.push({ s: s + 2, text: '- ' + d.kind + ' **' + d.name + '** ' + where(info, d.file, d.line) + (d.doc ? ': ' + d.doc.split('\n')[0].slice(0, 160) : '') });
        }
    }
    for (const t of texts) {
        if (t.kind === 'header') {
            continue;
        }
        const lines = readText(path.join(info.sdk, t.file)).split('\n');
        for (let i = 0; i < lines.length; i++) {
            const window = lines.slice(i, i + 2).join(' ');
            const s = score(window);
            if (s >= Math.min(words.length, 2)) {
                hits.push({ s: s + (t.kind === 'doc' ? 1 : 0), text: '- ' + t.kind + ' ' + where(info, t.file, i + 1) + ': ' + lines[i].trim().slice(0, 160) });
                i += 2;
            }
        }
    }
    hits.sort((a, b) => b.s - a.s);
    if (hits.length === 0) {
        return 'Nothing in nornRTOS ' + info.version + ' matches "' + args.query + '".';
    }
    return 'nornRTOS ' + info.version + ', ' + hits.length + ' matches, the best ' + Math.min(limit, hits.length) + ':\n'
        + hits.slice(0, limit).map(h => h.text).join('\n')
        + '\n\nlookup gives a declaration with its documentation; read gives the lines of a file.';
}

function read(args) {
    const info = projectInfo(projectDir(args.project));
    const file = path.resolve(info.sdk, String(args.path || ''));
    if (!file.startsWith(path.resolve(info.sdk) + path.sep)) {
        throw new Error('read takes a path inside the SDK (' + info.sdk + '), relative to it');
    }
    const lines = readText(file).split('\n');
    if (lines.length <= 1 && !fs.existsSync(file)) {
        throw new Error(args.path + ' is not in nornRTOS ' + info.version);
    }
    const from = Math.max(1, Number(args.startLine) || 1);
    const to = Math.min(lines.length, Number(args.endLine) || from + 199, from + 399);
    return where(info, path.relative(info.sdk, file), from + '-' + to) + '\n\n'
        + lines.slice(from - 1, to).map((l, i) => String(from + i).padStart(5) + '  ' + l).join('\n');
}

function project(args) {
    const info = projectInfo(projectDir(args.project));
    const all = fs.readdirSync(path.join(info.sdk, 'modules')).filter(m => /^norn/.test(m));
    return 'Project ' + info.name + ' (' + info.dir + ')\n'
        + 'Board: ' + (info.board || 'the SDK\'s default') + '\n'
        + 'nornRTOS release: ' + info.version + ' (' + info.sdk + ')\n'
        + 'Modules in its build (app.mk): nornCore' + (info.modules.length ? ', ' + info.modules.join(', ') : '') + '\n'
        + 'Modules of the release: ' + all.join(', ') + '\n'
        + 'The kernel\'s configuration is include/rtos_config.h of the project; every setting, with its cost, is in '
        + 'modules/nornCore/config/rtos_config.template.h of the SDK.';
}

const PROJECT_ARG = { type: 'string', description: 'The project\'s folder; leave out for the project chosen in nornForge.' };
const TOOLS = [
    {
        name: 'project', handler: project,
        description: 'The nornRTOS project in nornForge: its board, the nornRTOS release it builds with, and its modules. '
            + 'Call it first: the API differs between releases.',
        inputSchema: { type: 'object', properties: { project: PROJECT_ARG } }
    },
    {
        name: 'lookup', handler: lookup,
        description: 'A function, macro, constant or type of the nornRTOS API, in the release the project builds with: '
            + 'its declaration, its documentation, and the file and line. Says so when the name is not in that release.',
        inputSchema: {
            type: 'object', required: ['name'],
            properties: { name: { type: 'string', description: 'The exact name, e.g. rtos_waitPeriodic or RTOS_TASK' }, project: PROJECT_ARG }
        }
    },
    {
        name: 'search', handler: search,
        description: 'Search the nornRTOS API, the modules\' READMEs, the kernel\'s configuration template and the SDK\'s examples '
            + 'of the project\'s release for words. Each match has its file and line.',
        inputSchema: {
            type: 'object', required: ['query'],
            properties: { query: { type: 'string', description: 'Words, e.g. "periodic task" or "mutex timeout"' }, limit: { type: 'number' }, project: PROJECT_ARG }
        }
    },
    {
        name: 'read', handler: read,
        description: 'Lines of a file of the project\'s nornRTOS release (a header, a README, an example), with line numbers. '
            + 'The path is relative to the SDK, as the other tools give it.',
        inputSchema: {
            type: 'object', required: ['path'],
            properties: { path: { type: 'string' }, startLine: { type: 'number' }, endLine: { type: 'number' }, project: PROJECT_ARG }
        }
    }
];

function reply(id, result, error) {
    process.stdout.write(JSON.stringify(error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result }) + '\n');
}

function handle(msg) {
    if (msg.id === undefined || msg.id === null) {
        return;                                     // a notification: initialized, cancelled
    }
    if (msg.method === 'initialize') {
        const asked = msg.params && msg.params.protocolVersion;
        reply(msg.id, {
            protocolVersion: asked || '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'nornforge', version: '1.0.0' },
            instructions: 'The nornRTOS API of the project open in nornForge, from the release it builds with. Cite the file and line the tools give.'
        });
    } else if (msg.method === 'ping') {
        reply(msg.id, {});
    } else if (msg.method === 'tools/list') {
        reply(msg.id, { tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
    } else if (msg.method === 'tools/call') {
        const tool = TOOLS.find(t => t.name === (msg.params && msg.params.name));
        if (!tool) {
            reply(msg.id, undefined, { code: -32602, message: 'no tool ' + (msg.params && msg.params.name) });
            return;
        }
        try {
            reply(msg.id, { content: [{ type: 'text', text: tool.handler((msg.params && msg.params.arguments) || {}) }] });
        } catch (e) {
            reply(msg.id, { content: [{ type: 'text', text: String(e && e.message || e) }], isError: true });
        }
    } else {
        reply(msg.id, undefined, { code: -32601, message: 'no method ' + msg.method });
    }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) {
            continue;
        }
        let msg;
        try {
            msg = JSON.parse(line);
        } catch (e) {
            reply(null, undefined, { code: -32700, message: 'not JSON' });
            continue;
        }
        handle(msg);
    }
});
process.stdin.on('end', () => process.exit(0));
`;
