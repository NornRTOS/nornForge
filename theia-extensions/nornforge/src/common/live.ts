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
 * nornForge: nornRTOS on the board, live. nosh's `ps`, `mem` and `uptime` (nornSHELL,
 * src/nosh_cmd_*.c), read from what the board sends; CPU load is the change of the
 * tasks' run time between two `ps`.
 ********************************************************************************/

export const NOSH_PROMPT = 'nosh> ';
/** What the live view asks, every time: three commands, three prompts back. */
export const LIVE_REQUEST = { send: 'ps\r\nmem\r\nuptime\r\n', prompt: NOSH_PROMPT, count: 3 };

export interface LiveTask {
    id: number;
    name: string;
    /** R running, r ready, B blocked, S suspended, T terminated. */
    state: string;
    prio: number;
    /** Raised by a mutex ceiling, else the same as prio. */
    effPrio: number;
    wait: string;
    /** Ticks left of the wait's timeout, undefined when it waits for good. */
    left?: number;
    /** Without RTOS_CFG_STACK_CHECK: undefined. */
    stackSize?: number;
    stackFree?: number;
    /** Run time in ms; undefined without RTOS_CFG_RUNTIME_STATS. */
    cpuMs?: number;
    overruns: number;
    core?: number;
}

export interface LiveMem {
    stacks?: { tasks: number, total: number, untouched: number, leastMargin?: number, leastId?: number, leastName?: string };
    heap?: { total: number, free: number, min: number, largest: number, allocs: number, frees: number, failed: number };
    /** "RTOS_CFG_HEAP 0" and the like: why a line has no figures. */
    notes: string[];
}

export interface LiveUptime {
    ms: number;
    tick: number;
    hz: number;
    reset: string;
    wraps: boolean;
}

/** Reads nosh's answers line by line; each complete one is handed on. */
export class NoshReader {
    protected tasks: LiveTask[] | undefined;
    protected hasCore = false;

    constructor(protected readonly on: {
        ps(tasks: LiveTask[]): void;
        mem(mem: LiveMem): void;
        uptime(u: LiveUptime): void;
    }) { }

    protected mem: LiveMem | undefined;

    line(raw: string): void {
        const line = raw.replace(/\r/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
        const text = line.startsWith(NOSH_PROMPT) ? line.slice(NOSH_PROMPT.length) : line;
        if (/^\s*id\s+name\s+st\s+prio\b/.test(text)) {
            this.endPs();
            this.tasks = [];
            this.hasCore = /\bcore\s*$/.test(text);
            return;
        }
        if (this.tasks) {
            const t = parseTask(text);
            if (t) {
                this.tasks.push(t);
                return;
            }
            this.endPs();
        }
        let m;
        if ((m = /^stacks\s+(.*)$/.exec(text))) {
            this.mem = { notes: [] };
            const s = /(\d+) tasks (\d+) B, (\d+) untouched(?:, least margin (\d+) B in (\d+)(?: \(([^)]*)\))?)?/.exec(m[1]);
            if (s) {
                this.mem.stacks = {
                    tasks: +s[1], total: +s[2], untouched: +s[3],
                    leastMargin: s[4] !== undefined ? +s[4] : undefined, leastId: s[5] !== undefined ? +s[5] : undefined, leastName: s[6]
                };
            } else {
                this.mem.notes.push('Stacks: ' + m[1].trim().replace(/^-\s*/, ''));
            }
            return;
        }
        if ((m = /^heap\s+(.*)$/.exec(text)) && this.mem) {
            const h = /total (\d+) free (\d+) min (\d+) largest (\d+) allocs (\d+) frees (\d+) failed (\d+)/.exec(m[1]);
            if (h) {
                this.mem.heap = { total: +h[1], free: +h[2], min: +h[3], largest: +h[4], allocs: +h[5], frees: +h[6], failed: +h[7] };
            } else {
                this.mem.notes.push('Heap: ' + m[1].trim().replace(/^-\s*/, ''));
            }
            this.on.mem(this.mem);
            this.mem = undefined;
            return;
        }
        if ((m = /^up (\d+)d (\d\d):(\d\d):(\d\d)\.(\d{3})\s+tick (\d+) at (\d+) Hz(.*?)\s+reset (.+)$/.exec(text))) {
            const ms = (((+m[1] * 24 + +m[2]) * 60 + +m[3]) * 60 + +m[4]) * 1000 + +m[5];
            this.on.uptime({ ms, tick: +m[6], hz: +m[7], wraps: /wraps/.test(m[8]), reset: m[9].trim() });
        }
    }

    protected endPs(): void {
        if (this.tasks && this.tasks.length > 0) {
            this.on.ps(this.tasks);
        }
        this.tasks = undefined;
    }
}

/** One line of `ps`, or undefined. */
export function parseTask(text: string): LiveTask | undefined {
    const m = /^\s*(\d+)\s+(\S+)\s+([RrBST?])\s+(\d+)(?:>(\d+))?\s+(\S+)\s+(\d+|-)\s+(?:(\d+)\/\s*(\d+)|-)\s+(\d+|-)\s+(\d+)(?:\s+(\d+|-))?\s*$/.exec(text);
    if (!m) {
        return undefined;
    }
    const num = (s: string | undefined) => s === undefined || s === '-' ? undefined : Number(s);
    return {
        id: +m[1], name: m[2], state: m[3], prio: +m[4], effPrio: m[5] !== undefined ? +m[5] : +m[4], wait: m[6], left: num(m[7]),
        stackSize: num(m[8]), stackFree: num(m[9]), cpuMs: num(m[10]), overruns: +m[11], core: num(m[12])
    };
}

export const STATE_NAMES: { [s: string]: string } = { R: 'running', r: 'ready', B: 'blocked', S: 'suspended', T: 'ended', '?': '?' };
