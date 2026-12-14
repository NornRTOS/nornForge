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
 * nornForge: a new project's files from the guide's answers. Pure functions from
 * ProjectOptions to text, so the same code runs in the IDE's backend and from the
 * command line (scripts/generate.ts), where the result is built against the SDK.
 ********************************************************************************/

import { FLAGS, FlagInfo, ProjectOptions, TaskSpec, boardInfo, flagValue, forcedFlags, has, numTasks, slotPlan, usesTimerTask } from './model';
import { pinLines } from './pin';
import { ModuleMakefiles, appMkModules, appTask, globals, includes, mainInit, mainTasks, moduleReadme, secrets, shellCommand } from './module-code';

export interface GeneratedFile {
    /** Relative to the project folder. */
    path: string;
    content: string;
}

const fn = (t: TaskSpec) => `task${t.name}`;
const sem = (t: TaskSpec) => `_wake${t.name}`;

/** rtos_config.h: the number of tasks, and every answer that is not the kernel's default. */
export function rtosConfig(o: ProjectOptions): string {
    const board = boardInfo(o.board);
    const lines: string[] = [];
    const line = (name: string, value: string | number, comment: string) =>
        lines.push(`/* ${comment} */\n#define ${name.padEnd(26)} ${value}\n`);

    lines.push(`#ifndef RTOS_CONFIG_INCLUDED
#define RTOS_CONFIG_INCLUDED
/**
 * @file rtos_config.h
 * The kernel's configuration for ${o.name}, written by nornForge's new project guide.
 *
 * The kernel is compiled from source together with the application, with exactly these
 * settings: what is switched off here is not in the image at all. Only
 * RTOS_CFG_NUM_TASKS is required. A setting that is not in this file has the kernel's
 * default; the whole list, each with its cost, is
 * modules/nornCore/config/rtos_config.template.h in the SDK.
 */
`);
    const what: { [kind: string]: string } = {
        app: 'taskApp, the modules\' example', shell: 'nornSHELL\'s shell', spare: 'spare',
        timer: 'the kernel\'s timer task', net: 'nornNET\'s net task', radio: 'nornWIFI\'s radio'
    };
    const slots = slotPlan(o).map(s => `   ${String(s.prio).padStart(2)}  ${s.kind === 'task' ? fn(s.task!) : what[s.kind]}`);
    line('RTOS_CFG_NUM_TASKS', numTasks(o),
        'The number of task slots, the idle task not counted. Every task has a priority of\n'
        + '   its own, 1..RTOS_CFG_NUM_TASKS, and a higher number is a higher priority. Here:\n'
        + slots.join('\n'));
    if (o.tickHz !== 1000) {
        line('RTOS_CFG_TICK_HZ', `${o.tickHz}ul`,
            'The tick: how often the kernel looks at its clock, in Hz. Every delay is a number\n   of ticks; RTOS_MS() and RTOS_S() convert.');
    }
    for (const f of FLAGS) {
        if (f.arch && !f.arch.includes(board.arch)) {
            continue;
        }
        const v = flagValue(o, f);
        const forced = forcedFlags(o)[f.id];
        if (forced && v !== f.kernelDefault) {
            line(f.id, v, `Needed by ${forced.why}.`);
        } else if (v !== f.kernelDefault) {
            line(f.id, v, flagComment(f, v));
        }
    }
    if (usesTimerTask(o)) {
        line('RTOS_CFG_TIMER_TASK_PRIO', 'RTOS_CFG_NUM_TASKS',
            'Software timer callbacks run in a kernel task of this priority (the top slot), so\n   they may use the whole API. 0 runs them in the tick interrupt instead.');
    }
    lines.push('#endif  /* RTOS_CONFIG_INCLUDED */\n');
    return lines.join('\n');
}

function flagComment(f: FlagInfo, v: number): string {
    if (f.kind === 'choice') {
        const c = f.choices?.find(x => x.value === v);
        return `${f.comment}.\n   Chosen: ${c ? c.label : v}. The kernel's default is ${f.kernelDefault}.`;
    }
    return `${v ? 'On' : 'Off'}: ${f.comment}. The kernel's default is ${f.kernelDefault}.`;
}

/** The body of one task function, every call explained. */
function taskFunction(o: ProjectOptions, t: TaskSpec, prio: number): string {
    const out: string[] = [];
    const wakes = o.tasks.find(x => x.name === t.wakes);
    const ticks = `RTOS_MS(${t.periodMs})`;
    const what = t.kind === 'periodic' ? `every ${t.periodMs} ms, drift free`
        : t.kind === 'delay' ? `with ${t.periodMs} ms of pause between its rounds`
            : 'when another task wakes it';

    out.push(`/*
 * ${fn(t)}: priority ${prio}, runs ${what}.
 *
 * A task is an ordinary C function that never returns: it does its start up work once
 * and then loops for good. Each task has a stack of its own, so its local variables are
 * its own too. The argument is whatever RTOS_TASK() was given in main(); this task does
 * not use it.
 */
static void ${fn(t)}(void *arg)
{`);
    if (t.action === 'print') {
        out.push('    uint32_t rounds = 0;                /* on this task\'s own stack: no other task sees it */');
    }
    out.push('    (void)arg;                          /* says "unused on purpose" to the compiler */');
    if (t.action === 'led') {
        out.push(`
    /* The LED's pin as an output. Done here, once, before the loop. */
    gpio_output(&_led);`);
    }
    out.push(`
    for(;;)
    {`);
    if (t.kind === 'periodic') {
        out.push(`        /* Block until the next period boundary. The boundaries are ${t.periodMs} ms apart
           whatever time the work below takes, so the task does not drift. While it is
           blocked it uses no processor time: lower priorities and the idle task run.
           The return value is true when the boundary had already passed (an overrun);
           it is ignored here. ${ticks} is ${t.periodMs} ms as a number of ticks. */
        (void)rtos_waitPeriodic(${ticks});`);
    } else if (t.kind === 'delay') {
        out.push(`        /* Block for ${t.periodMs} ms from now. Unlike rtos_waitPeriodic() the time the work
           below takes is added to each round. While the task is blocked it uses no
           processor time. ${ticks} is ${t.periodMs} ms as a number of ticks. */
        rtos_delay(${ticks});`);
    } else {
        out.push(`        /* Block until a token is in the semaphore: another task puts one there with
           rtos_semGive(&${sem(t)}). RTOS_FOREVER means no timeout; with a number of ticks
           instead, false would come back when the time ran out. A semaphore counts, so
           two gives before this task gets to run are two rounds, none lost. */
        (void)rtos_semTake(&${sem(t)}, RTOS_FOREVER);`);
    }
    out.push('');
    if (t.action === 'led') {
        out.push(`        /* The work: the LED on when it was off, and off when it was on. */
        gpio_toggle(&_led);`);
    } else if (t.action === 'print') {
        out.push(`        /* The work: a line on the console. uart_puts() writes a string and
           uart_putU32() a number; there is no printf, to keep the image small. */
        uart_puts("${t.name}: round ");
        uart_putU32(++rounds);`);
        if (o.idleHook) {
            out.push(`        uart_puts(", idle loops ");
        uart_putU32(_idleLoops);`);
        }
        out.push('        uart_puts("\\r\\n");');
    } else {
        out.push('        /* The work goes here. */');
    }
    if (wakes) {
        out.push(`
        /* Wake ${fn(wakes)}: one token into its semaphore. ${o.tasks.indexOf(wakes) > o.tasks.indexOf(t)
        ? `It has the higher priority, so it
           runs at once, inside this call, and this task goes on when it blocks again.`
        : `It has the lower priority, so it
           runs when this task blocks, at the top of the loop.`} */
        rtos_semGive(&${sem(wakes)});`);
    }
    out.push(`    }
}
`);
    return out.join('\n');
}

/** The application's one source file. */
export function mainSource(o: ProjectOptions): string {
    const board = boardInfo(o.board);
    const usesLed = o.tasks.some(t => t.action === 'led');
    const workers = o.tasks.filter(t => t.kind === 'worker');
    const out: string[] = [];

    out.push(`/**
 * @file main.c
 * ${o.name}: a nornRTOS application for the ${board.label}, started by nornForge's new
 * project guide. It creates ${o.tasks.length === 1 ? 'one task' : `${o.tasks.length} tasks`} and hands the processor to the kernel.
 *
 * How to read it: main() at the bottom runs first, creates the tasks and calls
 * rtos_start(), which never returns. From then on the kernel always runs the task with
 * the highest priority that is not blocked. A task blocks when it waits (for time, for a
 * semaphore), and that is how lower priorities get to run.
 *
 *     the toolbar              build, upload, build and upload, serial monitor, the port
 *     Terminal > Run Task...   the same as make targets, and the emulator (.norn/tasks.json)
 *     include/rtos_config.h    the kernel's configuration for this application
 *     src/                     the application's C files: every .c here is built
 *     README.md                the same from a terminal, and where the SDK is
 */

#include "rtos.h"       /* the kernel: tasks, time, semaphores, mutexes, queues */
#include "uart.h"       /* the console: uart_init, uart_puts, uart_putU32 */
#include "board.h"      /* the board: its pins (BOARD_PIN_LED) and the gpio_ functions */
${includes(o)}`);
    const moduleGlobals = globals(o);
    if (moduleGlobals) {
        out.push(moduleGlobals);
    }
    if (usesLed) {
        out.push(`/* The board's LED as a pin the gpio_ functions take. */
static const gpio_pin_t _led = BOARD_PIN_LED;
`);
    }
    if (workers.length > 0) {
        out.push(`/* One semaphore per worker task: the worker waits on it, and whoever has work for it
   gives it a token. They are set up in main(), before any task runs. */`);
        for (const w of workers) {
            out.push(`static rtos_sem_t ${sem(w)};`);
        }
        out.push('');
    }
    if (o.idleHook) {
        out.push(`/* Written by the idle hook and read by a task: volatile tells the compiler that the
   value changes behind its back. */
static volatile uint32_t _idleLoops;

/*
 * The idle hook: the kernel calls this function in every round of its idle task, which
 * runs when no task of yours has anything to do. It must return quickly and may never
 * block. Counting its rounds shows how much of the processor is left over.
 */
void rtos_idleHook(void)
{
    ++ _idleLoops;
}
`);
    }
    o.tasks.forEach((t, i) => out.push(taskFunction(o, t, i + 1)));
    for (const part of [appTask(o), shellCommand(o)]) {
        if (part) {
            out.push(part);
        }
    }

    out.push(`/*
 * main: runs once, after the reset. It sets the board and the kernel up, creates the
 * tasks and starts the kernel.
 */
int main(void)
{
    /* The console at the board's default rate, and a first line, so that a restart is
       seen in the monitor. Before rtos_start() nothing else runs: plain C. */
    uart_init(UART_BAUD_DEFAULT);
    uart_puts("\\r\\n${o.name} on nornRTOS\\r\\n");

    /* The kernel's own tables, and the idle task. Must come before any other rtos_
       call. Nothing is scheduled yet. */
    rtos_init();
`);
    const init = mainInit(o);
    if (init) {
        out.push(init);
    }
    if (workers.length > 0) {
        out.push('    /* The semaphores start empty (0 tokens): each worker blocks until its first give. */');
        for (const w of workers) {
            out.push(`    rtos_semInit(&${sem(w)}, 0);`);
        }
        out.push('');
    }
    out.push(`    /* The tasks: RTOS_TASK(priority, function, argument, stack size). The macro also
       makes the task's stack, a static array of that size, so nothing is allocated at
       run time. The priority is the task's slot and its identity: each one is used
       once, 1..RTOS_CFG_NUM_TASKS (rtos_config.h), and a higher number wins the
       processor. RTOS_STACK_DEFAULT is the size to start from; RTOS_STACK_LARGE is for
       tasks that print a lot, nest deeply or use floats. */`);
    const width = Math.max(...o.tasks.map(t => fn(t).length));
    o.tasks.forEach((t, i) => out.push(`    RTOS_TASK(${i + 1}, ${(fn(t) + ',').padEnd(width + 1)} NULL, ${t.stack});`));
    const moduleTasks = mainTasks(o);
    if (moduleTasks) {
        out.push('\n' + moduleTasks.replace(/\n$/, ''));
    }
    out.push(`
    /* Start the kernel: the tick begins, and the highest priority task runs. This call
       does not return; the return below is only there for the compiler. */
    rtos_start();
    return 0;
}
`);
    return out.join('\n');
}

export function appMk(o: ProjectOptions, mk: ModuleMakefiles = {}): string {
    return `# ${o.name}: the project's settings for the nornRTOS build, which reads this file before
# its own Makefile (as platformio.ini is to PlatformIO).

# The board. BOARD=... on the command line overrides it.
BOARD ?= ${o.board}

# The project's headers, rtos_config.h among them, are in include/.
MOD_INC += -I$(PROJECT_DIR)/include

${appMkModules(o, mk)}`;
}

/** The SDK a project is made with: a release, or a tree of one's own. */
export interface SdkPin {
    path: string;
    version: string;
    custom: boolean;
}

export function makefile(o: ProjectOptions, sdk: SdkPin): string {
    return `# ${o.name}: builds the application together with the kernel, from the SDK's sources.
#
#   make            the image, in build/
#   make sim        run it in the emulator, where the board has one
#   make upload     build what changed, then write the image to the board  (PORT=...)
#   make flash      write the image that is built, without building        (PORT=...)
#   make monitor    the board's console, where the SDK has a monitor for it
#   make DEBUG=1    the same in build/debug-<board>, for the debugger (-Og -g3)
#   make clean
#
# PORT is the board's serial port; without it the SDK's default for the board is used.
#
# The project: src/*.c (the application), include/ (its headers and rtos_config.h),
# app.mk (the board, the modules). nornCore's Makefile is given src/ as the application
# and reads app.mk first (MAKEFILES), so the SDK needs nothing of its own for this layout.
#
APP         = ${o.name}
${pinLines(sdk.version, sdk.custom ? sdk.path : undefined)}
PROJECT_DIR = $(CURDIR)
include app.mk

# The compilers and tools nornForge installed (~/.nornforge/tools), when it has; without
# the file the SDK finds them where its own makefiles say.
-include $(HOME)/.nornforge/tools.mk

# make DEBUG=1 ...: a build for the debugger, in build/debug-<board> of its own: -Og keeps the
# code in the order of the source for stepping, -g3 keeps the macros.
ifeq ($(DEBUG),1)
  BUILD_DIR    = $(CURDIR)/build/debug-$(BOARD)
  DEBUG_CFLAGS = -Og -g3
else
  BUILD_DIR    = $(CURDIR)/build
endif
CFLAGS_MORE = $(strip $(EXTRA_CFLAGS) $(DEBUG_CFLAGS))

CORE = $(NORN_RTOS)/modules/nornCore
PASS = APP=$(APP) APPDIR=$(CURDIR)/src PROJECT_DIR=$(CURDIR) BOARD=$(BOARD) NORN_RTOS=$(NORN_RTOS) \\
       BUILD=$(BUILD_DIR) \\
       $(if $(PORT),PORT=$(PORT)) $(if $(CFLAGS_MORE),EXTRA_CFLAGS="$(CFLAGS_MORE)") \\
       $(if $(SIM_SECONDS),SIM_SECONDS=$(SIM_SECONDS)) $(if $(CPU_MHZ),CPU_MHZ=$(CPU_MHZ))
CORE_MAKE = MAKEFILES=$(CURDIR)/app.mk $(MAKE) --no-print-directory -C $(CORE)

.PHONY: all image sim upload flash monitor clean sdk

all: image

# The + runs the line under make -n too: nornForge asks the build for its compiler
# commands that way (make -n -B image), for the editor.
image sim upload monitor: sdk
\t+$(CORE_MAKE) $@ $(PASS)

# The files upload writes are asked of nornCore's Makefile (the prerequisites of its
# upload rule) and handed back to it with -o: "do not remake these". Nothing is built;
# an image that is not there yet is a message.
flash: sdk
\t@images="$$($(CORE_MAKE) -s -p -n upload $(PASS) 2>/dev/null | sed -n 's/^upload: //p')"; \\
\t test -n "$$images" || { echo "make flash: the SDK did not say which files upload writes"; exit 1; }; \\
\t old=""; for f in $$images; do \\
\t     test -e "$$f" || { echo "make flash: $$f is not built yet: build first"; exit 1; }; \\
\t     old="$$old -o $$f"; \\
\t done; \\
\t $(CORE_MAKE) upload $(PASS) $$old

sdk:
\t@test -d "$(CORE)" || { echo "nornRTOS $(NORNRTOS_VERSION) is not at $(NORN_RTOS): open the project in nornForge, which fetches it"; exit 1; }

clean:
\trm -rf build
`;
}

export function readme(o: ProjectOptions, sdk: SdkPin): string {
    const modules = moduleReadme(o);
    const board = boardInfo(o.board);
    const rows = o.tasks.map((t, i) => {
        const when = t.kind === 'periodic' ? `every ${t.periodMs} ms` : t.kind === 'delay' ? `${t.periodMs} ms between rounds` : 'when woken';
        const does = t.action === 'led' ? 'toggles the LED' : t.action === 'print' ? 'prints a line' : 'nothing yet';
        return `| ${i + 1} | \`${fn(t)}\` | ${when} | ${does}${t.wakes ? `, wakes \`task${t.wakes}\`` : ''} |`;
    });
    return `# ${o.name}

A nornRTOS application for the ${board.label} (${board.cpu}), started by nornForge's new
project guide against nornRTOS ${sdk.custom ? `of the tree ${sdk.path}` : sdk.version}.

| Priority | Task | Runs | Does |
|---|---|---|---|
${rows.join('\n')}

${modules}
## Files

    src/main.c              the application; every call has a comment that says what it does
    src/                    more .c files of the application go here: every one is built
    include/rtos_config.h   the kernel's configuration: only what differs from its defaults
    include/                the application's own headers
    app.mk                  the board, and the modules beyond the kernel
    Makefile                builds the application and the kernel from the SDK's sources
    build/                  what the build makes, and compile_commands.json for the editor
    .norn/                  the IDE's tasks and settings for this project

## Building

In the IDE, the toolbar at the top: Build, Upload (the image that is built), Build and
Upload, the serial monitor, and the board's serial port. The status bar shows the project
and the port too. From a terminal:

    make                ${''}the image, in build/
${board.sim ? `    make sim            run it in ${board.sim}\n` : ''}    make upload         build what changed and write the image to the board (PORT=...)
    make flash          write the image that is built, without building

${sdk.custom
    ? `The SDK is the nornRTOS tree at \`${sdk.path}\` (\`NORN_RTOS\` in the Makefile).`
    : `The project builds with nornRTOS ${sdk.version} (\`NORNRTOS_VERSION\` in the Makefile),
which nornForge fetches from the public sources to ~/.nornforge/sdk/versions. "nornForge:
Change nornRTOS Version" moves it to another release; \`NORN_RTOS\` can name a tree of
your own instead.`} The compilers are the ones nornForge installed (~/.nornforge/tools.mk), or where
the SDK's own Makefiles say (modules/nornCore/port/*/arch.mk).

## The editor

Completion, go to definition and the compiler's errors while typing come from clangd,
which nornForge feeds with build/compile_commands.json: written when the project is
made, at every Build and when the IDE starts. clangd itself is a program of its own
(Debian, Ubuntu: \`sudo apt install clangd\`).

## Where to go next

- The SDK's \`examples/\`: semaphore, basics, timing, shell, store, net, wifi.
- The API reference and the kernel's design: https://github.com/NornRTOS/nornDocs
- \`modules/nornCore/config/rtos_config.template.h\`: every setting and what it costs.
`;
}

/** The compiler's messages as problems in the editor: the SDK's builds name files by their
    absolute paths, "file:line:column: error: text". */
export const GCC_PROBLEM_MATCHER = {
    label: 'nornRTOS build (gcc)',
    owner: 'nornforge',
    source: 'gcc',
    fileLocation: 'absolute' as const,
    pattern: {
        regexp: '^(.+?):(\\d+):(\\d+):\\s+(?:fatal\\s+)?(warning|error|note):\\s+(.*)$',
        file: 1, line: 2, column: 3, severity: 4, message: 5
    }
};

/** The project's .norn/tasks.json: make's targets as tasks, for Terminal > Run Task. */
export function tasksJson(o: ProjectOptions): object {
    const board = boardInfo(o.board);
    const task = (label: string, target: string, isDefault = false) => ({
        label,
        type: 'shell',
        command: `make ${target}`.trim(),
        options: { cwd: '${workspaceFolder}' },
        group: isDefault ? { kind: 'build', isDefault: true } : 'build',
        problemMatcher: [GCC_PROBLEM_MATCHER]
    });
    const tasks = [task('build', '', true)];
    if (board.sim) {
        tasks.push(task(`run in ${board.sim}`, 'sim'));
    }
    tasks.push(task('upload', 'upload'), task('flash without building', 'flash'), task('clean', 'clean'));
    return { version: '2.0.0', tasks };
}

/** The project's .norn/settings.json: clangd reads the build's compile_commands.json,
    also for the SDK's sources that are not below the project. */
export function settingsJson(): object {
    return {
        'clangd.arguments': ['--compile-commands-dir=${workspaceFolder}/build', '--header-insertion=never'],
        'files.associations': { 'app.mk': 'makefile' }
    };
}

export function generateProject(o: ProjectOptions, sdk: SdkPin, mk: ModuleMakefiles = {}): GeneratedFile[] {
    const files: GeneratedFile[] = [];
    if (has(o, 'nornWIFI')) {
        files.push({ path: 'include/nw_secrets.h', content: secrets(o, false) }, { path: 'include/nw_secrets.example.h', content: secrets(o, true) });
    }
    return [
        ...files,
        { path: 'src/main.c', content: mainSource(o) },
        { path: 'include/rtos_config.h', content: rtosConfig(o) },
        { path: 'app.mk', content: appMk(o, mk) },
        { path: 'Makefile', content: makefile(o, sdk) },
        { path: 'README.md', content: readme(o, sdk) },
        { path: '.norn/tasks.json', content: JSON.stringify(tasksJson(o), undefined, 2) + '\n' },
        { path: '.norn/settings.json', content: JSON.stringify(settingsJson(), undefined, 2) + '\n' },
        { path: '.gitignore', content: has(o, 'nornWIFI') ? 'build/\n# the network\'s password\ninclude/nw_secrets.h\n' : 'build/\n' }
    ];
}
