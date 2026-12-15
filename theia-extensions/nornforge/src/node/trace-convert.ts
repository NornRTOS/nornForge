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
 * nornForge: a dump of nornCore's trace recorder (the NTRACE format of hal/trace.h)
 * turned into ftrace text, which Trace Compass reads with its Linux kernel analyses:
 * Thread Status (a row per task: running, ready, blocked), Resources (what each core
 * runs), CPU usage, and the latency from wake-up to running.
 ********************************************************************************/

import * as fs from 'fs-extra';
import * as path from 'path';

export interface NtraceEvent { time: number; event: number; a: number; b: number; core: number }

export interface Ntrace {
    hz: number;
    now: number;
    events: number;
    kept: number;
    cores: number;
    list: NtraceEvent[];
    /** The END line's count and sum matched. */
    whole: boolean;
}

/** Every NTRACE dump in a text (a capture, a monitor log); colours, CRs and simavr's
    ".." line ends are left out. */
export function parseNtrace(text: string): Ntrace[] {
    const lines = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '').split('\n').map(l => l.replace(/\.\.$/, '').trim());
    const out: Ntrace[] = [];
    for (let i = 0; i < lines.length; i++) {
        const head = /^NTRACE 1 (.*)$/.exec(lines[i]);
        if (!head) {
            continue;
        }
        const field = (name: string) => Number((new RegExp(`\\b${name}=(\\d+)`).exec(head[1]) ?? [])[1] ?? 0);
        const t: Ntrace = { hz: field('hz'), now: field('now'), events: field('events'), kept: field('kept'), cores: field('cores') || 1, list: [], whole: false };
        let sum = 0;
        for (i++; i < lines.length; i++) {
            const m = /^T (\d+) (\d+) (\d+) (\d+) (\d+)$/.exec(lines[i]);
            if (!m) {
                break;
            }
            const e = { time: +m[1], event: +m[2], a: +m[3], b: +m[4], core: +m[5] };
            t.list.push(e);
            sum = (sum + e.time + e.event + e.a + e.b + e.core) % 0x100000000;
        }
        const end = /^NTRACE END (\d+) (\d+)$/.exec(lines[i] ?? '');
        t.whole = !!end && +end[1] === t.list.length && +end[2] === sum && t.list.length === t.kept;
        out.push(t);
    }
    return out;
}

/** The names of a project's tasks (RTOS_TASK(prio, fn, ...) and rtos_createTask(prio,
    fn, ...) in src/), the kernel's timer task, and the SDK's wait kinds and panic reasons. */
export async function traceNames(projectDir: string, sdk: string | undefined): Promise<{
    tasks: Map<number, string>, waits: Map<number, string>, panics: Map<number, string>
}> {
    const tasks = new Map<number, string>([[0, 'idle']]);
    const src = path.join(projectDir, 'src');
    for (const f of (await fs.readdir(src).catch(() => [] as string[])).filter(x => x.endsWith('.c'))) {
        const text = await fs.readFile(path.join(src, f), 'utf8');
        for (const m of text.matchAll(/\b(?:RTOS_TASK|rtos_createTask)\s*\(\s*(\d+)\s*,\s*([A-Za-z_]\w*)/g)) {
            tasks.set(+m[1], m[2].replace(/^task(?=[A-Z])/, ''));
        }
    }
    const config = await fs.readFile(path.join(projectDir, 'include', 'rtos_config.h'), 'utf8').catch(() => '');
    const num = Number((/^#define\s+RTOS_CFG_NUM_TASKS\s+(\d+)/m.exec(config) ?? [])[1] ?? 0);
    if (num && /^#define\s+RTOS_CFG_TIMER_TASK_PRIO\s+RTOS_CFG_NUM_TASKS/m.test(config) && !tasks.has(num)) {
        tasks.set(num, 'timers');
    }
    const waits = new Map<number, string>();
    const panics = new Map<number, string>();
    const rtos = sdk ? await fs.readFile(path.join(sdk, 'modules', 'nornCore', 'kernel', 'rtos.h'), 'utf8').catch(() => '') : '';
    // The wait kinds' group (RTOS_WAIT_ANY and _ALL before it are options, not kinds).
    const kinds = /@name Wait kinds[\s\S]*?@\}/.exec(rtos)?.[0] ?? '';
    for (const m of kinds.matchAll(/^#define\s+RTOS_WAIT_(\w+)\s+(\d+)u?\b/gm)) {
        waits.set(+m[2], m[1].toLowerCase());
    }
    // The panic reasons: an enum counted from 0, a value where one is given.
    const reasons = /enum\s+rtos_panicReason\s*\{([\s\S]*?)\}/.exec(rtos)?.[1] ?? '';
    let next = 0;
    for (const m of reasons.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/RTOS_PANIC_(\w+)\s*(?:=\s*(\d+))?/g)) {
        next = m[2] !== undefined ? +m[2] : next;
        panics.set(next++, m[1]);
    }
    return { tasks, waits, panics };
}

/** A task's name as ftrace's comm: no spaces, at most 15 characters. */
function comm(name: string): string {
    return name.replace(/\s+/g, '_').slice(0, 15) || '?';
}

/** The ftrace text of one dump (as Linux's `trace` file has it), which Trace Compass reads
    with its Linux kernel analyses: a switch is sched_switch (prev_state S when the task
    blocked, R when it was preempted, X when its function returned), a wake-up
    sched_wakeup; the task id is the pid, its priority the prio, the core the CPU. The
    kinds of the blocks, the timer callbacks and the panics are tracing_mark_write lines.
    Times are seconds from the first event, in nanoseconds. */
export function toFtrace(t: Ntrace, names: Awaited<ReturnType<typeof traceNames>>, title: string): string {
    const name = (id: number) => comm(names.tasks.get(id) ?? `task${id}`);
    const wait = (k: number) => names.waits.get(k) ?? `wait ${k}`;
    const out = [
        '# tracer: nop',
        `# ${title}: nornRTOS trace (hal/trace.c, NTRACE 1), ${t.kept} of ${t.events} events, clock ${t.hz} Hz${t.whole ? '' : ', NOT WHOLE'}`,
        '#',
        '#           TASK-PID     CPU#  ||||  TIMESTAMP  FUNCTION',
        '#              | |         |   ||||     |         |'
    ];
    // Ten lines about the trace before its events: the Trace Compass server's ftrace reader
    // (the build of December 2026) leaves the first ten events of a file out.
    const about = [
        `nornRTOS trace of ${title}`, `clock ${t.hz} Hz, times from the first event`, `${t.kept} events kept of ${t.events} recorded`,
        `${t.events - t.kept} overwritten before them`, t.whole ? 'the dump arrived whole' : 'the dump did NOT arrive whole',
        `${t.cores} core${t.cores > 1 ? 's' : ''}`, 'task id = pid, priority = prio', 'S: blocked, R: preempted, X: ended',
        'blocks, timers, panics: tracing_mark_write', 'made by nornForge from hal/trace.c\'s NTRACE dump'
    ];
    const firstTask = t.list.length && t.list[0].event === 1 ? t.list[0].a : 0;
    for (const a of about) {
        out.push(`${name(firstTask).padStart(16)}-${String(firstTask).padEnd(5)} [000] ..... ${'0.000000000'.padStart(16)}: tracing_mark_write: ${a}`);
    }
    let last = t.list.length ? t.list[0].time : 0;
    let counts = 0;                                         // since the first event, as a 53 bit number
    const running = new Map<number, number>();              // core -> task
    const blocked = new Map<number, string>();              // task -> how it left: S or X
    for (const e of t.list) {
        counts += (e.time - last + 0x100000000) % 0x100000000;
        last = e.time;
        const ns = Math.round(counts * 1e9 / (t.hz || 1));
        const stamp = `${Math.floor(ns / 1e9)}.${String(ns % 1e9).padStart(9, '0')}`;
        const cur = running.get(e.core) ?? (e.event === 1 ? e.a : 0);
        const line = (what: string) => out.push(`${name(cur).padStart(16)}-${String(cur).padEnd(5)} [${String(e.core).padStart(3, '0')}] ..... ${stamp.padStart(16)}: ${what}`);
        switch (e.event) {
            case 1:                                         // SWITCH a -> b
                line(`sched_switch: prev_comm=${name(e.a)} prev_pid=${e.a} prev_prio=${e.a} prev_state=${blocked.get(e.a) ?? 'R'} `
                    + `==> next_comm=${name(e.b)} next_pid=${e.b} next_prio=${e.b}`);
                blocked.delete(e.a);
                running.set(e.core, e.b);
                break;
            case 2:                                         // BLOCK a on b
                blocked.set(e.a, wait(e.b) === 'terminated' ? 'X' : 'S');
                line(`tracing_mark_write: ${name(e.a)} blocks: ${wait(e.b)}`);
                break;
            case 3:                                         // READY a, was b
                line(`sched_wakeup: comm=${name(e.a)} pid=${e.a} prio=${e.a} target_cpu=${String(e.core).padStart(3, '0')}`);
                break;
            case 4:                                         // TIMER a, b: 0 ISR, 1 task
                line(`tracing_mark_write: timer 0x${e.a.toString(16)} (callback in ${e.b ? 'the timer task' : 'the tick interrupt'})`);
                break;
            case 5:                                         // PANIC a, b
                line(`tracing_mark_write: PANIC ${names.panics.get(e.a) ?? e.a} arg ${e.b}`);
                break;
            default:
                line(`tracing_mark_write: event ${e.event} ${e.a} ${e.b}`);
        }
    }
    return out.join('\n') + '\n';
}

/** How long the dump spans, in milliseconds. */
export function spanMs(t: Ntrace): number {
    let total = 0;
    for (let i = 1; i < t.list.length; i++) {
        total += (t.list[i].time - t.list[i - 1].time + 0x100000000) % 0x100000000;
    }
    return total * 1000 / (t.hz || 1);
}
