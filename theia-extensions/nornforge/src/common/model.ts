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
 * nornForge: what a new nornRTOS project is made of. Pure data and types, shared by
 * the guide (browser), the generator and the backend. Nothing here touches Theia.
 ********************************************************************************/

/** What nornForge knows about a board. The list of boards a project may pick comes from
    the installed SDK (nornCore's Makefile, ARCH_<board>); this catalogue only adds the
    words. A board the SDK has and the catalogue lacks is offered under its bare name. */
export interface BoardInfo {
    id: string;
    label: string;
    cpu: string;
    arch: 'avr' | 'xtensa' | 'arm' | string;
    /** Shown under the choice. */
    note: string;
    /** `make sim` has an emulator for it. */
    sim?: string;
    /** No room for a task of its own for the timer callbacks, and so on. */
    small?: boolean;
    /** Tick rates the board's timer can make. */
    tickHz: number[];
}

export const BOARD_CATALOGUE: BoardInfo[] = [
    {
        id: 'esp32', label: 'ESP32 (DevKit, WROOM-32)', cpu: 'Xtensa LX6, 2 cores, 240 MHz', arch: 'xtensa',
        note: 'Wi-Fi with nornWIFI, 520 KB RAM. Emulator: Espressif\'s QEMU.', sim: 'QEMU', tickHz: [1000, 500, 250, 100]
    },
    {
        id: 'esp32s3', label: 'ESP32-S3', cpu: 'Xtensa LX7, 2 cores, 240 MHz', arch: 'xtensa',
        note: 'Emulator: Espressif\'s QEMU.', sim: 'QEMU', tickHz: [1000, 500, 250, 100]
    },
    {
        id: 'mega2560', label: 'Arduino Mega 2560', cpu: 'ATmega2560, 8 bit, 16 MHz', arch: 'avr',
        note: '8 KB RAM, 256 KB flash. Emulator: simavr.', sim: 'simavr', tickHz: [1000, 500, 250]
    },
    {
        id: 'uno', label: 'Arduino UNO', cpu: 'ATmega328P, 8 bit, 16 MHz', arch: 'avr',
        note: '2 KB RAM: few tasks, small stacks. Emulator: simavr.', sim: 'simavr', small: true, tickHz: [1000, 500, 250]
    },
    {
        id: 'pico2w', label: 'Raspberry Pi Pico 2 W', cpu: 'RP2350, Cortex-M33, 2 cores, 150 MHz', arch: 'arm',
        note: 'Wi-Fi with nornWIFI, the console over USB.', tickHz: [1000, 500, 250, 100]
    },
    {
        id: 'blackpill_f401', label: 'WeAct Black Pill F401', cpu: 'STM32F401, Cortex-M4F, 84 MHz', arch: 'arm',
        note: '64 KB RAM, the console over USB, upload over DFU.', tickHz: [1000, 500, 250, 100]
    }
];

/** How a board is put in the state its upload needs, when the upload cannot do it itself:
    said after a failed upload and when no serial port is there. */
export const UPLOAD_HINTS: { [board: string]: string } = {
    blackpill_f401: 'The Black Pill takes its image over USB DFU. A board that runs a nornRTOS image is switched to DFU by the upload itself, '
        + 'through its USB console; one that does not (new, erased, or an image that stopped) has no serial port: hold BOOT0 while '
        + 'plugging it in (or hold BOOT0, press NRST), then upload again. Afterwards its console comes back as "nornRTOS nornOS console".',
    pico2w: 'The Pico 2 W takes its image over USB. A board that runs a nornRTOS image is restarted for it through its USB console; '
        + 'one that does not has no serial port: hold BOOTSEL while plugging it in, then upload again.',
    esp32: 'The ESP32 is uploaded over its USB serial bridge: if the automatic reset does not take, hold BOOT while the upload starts.',
    esp32s3: 'The ESP32-S3 is uploaded over USB: if the automatic reset does not take, hold BOOT while the upload starts.',
    mega2560: 'The Mega 2560 is uploaded through its bootloader on the serial port: is the right port chosen (the status bar)?',
    uno: 'The UNO is uploaded through its bootloader on the serial port: is the right port chosen (the status bar)?'
};

/** Boards without an emulator of their own, debugged in QEMU as the SDK's test bench of
    the same port: the kernel and the application's code run there; the board's USB
    console, Wi-Fi and PIO do not (debugging on the board is nornForge plan step 4b). */
export const EMULATOR_STAND_IN: { [board: string]: { board: string, label: string } } = {
    pico2w: { board: 'mps2-an505', label: 'an MPS2-AN505, a Cortex-M33 as the RP2350\'s' },
    blackpill_f401: { board: 'netduinoplus2', label: 'a Netduino Plus 2, an STM32F405 of the F401\'s family' }
};

/** Boards of the SDK that are test benches, not something to start a project on. */
export const HIDDEN_BOARDS = ['mps2-an505', 'netduinoplus2'];

export function boardInfo(id: string, arch?: string): BoardInfo {
    return BOARD_CATALOGUE.find(b => b.id === id)
        ?? { id, label: id, cpu: arch ?? '', arch: arch ?? '', note: 'A board of the installed SDK that nornForge has no notes on.', tickHz: [1000, 500, 250, 100] };
}

/** One switch of rtos_config.h as the guide shows it. `kernelDefault` is what the kernel
    takes when the line is absent, so only the lines that differ are written. */
export interface FlagInfo {
    id: string;
    label: string;
    help: string;
    kind: 'bool' | 'choice';
    choices?: { value: number; label: string }[];
    kernelDefault: number;
    /** What the guide starts with, when not the kernel's default. */
    guideDefault?: number;
    advanced: boolean;
    /** Only these architectures have it. */
    arch?: string[];
    /** The comment that goes next to the line in rtos_config.h. */
    comment: string;
}

export const FLAGS: FlagInfo[] = [
    {
        id: 'RTOS_CFG_HAL_HOOKS', label: 'Print panics and stack warnings on the console', kind: 'bool', kernelDefault: 0, guideDefault: 1, advanced: false,
        help: 'The HAL\'s hooks (hal/hooks.c) print a panic, a failed assertion and a stack warning. Off, the kernel is silent until you write hooks of your own.',
        comment: 'panics, failed assertions and stack warnings are printed on the console (hal/hooks.c)'
    },
    {
        id: 'RTOS_CFG_ASSERT', label: 'Kernel assertions', kind: 'bool', kernelDefault: 1, advanced: false,
        help: 'The kernel checks its arguments and its own state. Keep it on while you develop.',
        comment: 'the kernel\'s own checks are compiled out: smaller and faster, and a mistake goes unseen'
    },
    {
        id: 'RTOS_CFG_STACK_CHECK', label: 'Stack check', kind: 'choice', kernelDefault: 1, advanced: false,
        choices: [
            { value: 0, label: 'Off' },
            { value: 1, label: 'High water mark (rtos_getStackFree)' },
            { value: 2, label: 'High water mark and a canary: an overflow is a panic' }
        ],
        help: 'Stacks are filled with a pattern so the kernel can tell how much of each was ever used. The canary turns an overflow into a panic at the next switch.',
        comment: 'how closely the task stacks are watched (0 off, 1 high water mark, 2 plus a canary)'
    },
    {
        id: 'RTOS_CFG_SW_TIMERS', label: 'Software timers (rtos_timer*)', kind: 'bool', kernelDefault: 1, advanced: false,
        help: 'Callbacks after a time or at a period without a task of their own. Costs one list check per tick.',
        comment: 'no software timers: one list check less per tick'
    },
    {
        id: 'RTOS_CFG_RUNTIME_STATS', label: 'Run time per task and CPU load', kind: 'choice', kernelDefault: 1, advanced: false,
        choices: [
            { value: 0, label: 'Off' },
            { value: 1, label: 'Run time per task (rtos_getCpuLoad)' },
            { value: 2, label: 'Run time and switch counts' }
        ],
        help: 'Measured at every context switch: about 60 cycles per switch and 4 bytes per task.',
        comment: 'run time statistics (0 off, 1 run time per task, 2 plus switch counts)'
    },
    {
        id: 'RTOS_CFG_IDLE_SLEEP', label: 'Idle task sleeps between interrupts', kind: 'bool', kernelDefault: 1, advanced: false,
        help: 'The processor sleeps when no task has anything to do. Off, the idle task spins.',
        comment: 'the idle task spins instead of sleeping'
    },

    {
        id: 'RTOS_CFG_TICK_BITS', label: 'Width of the tick counter', kind: 'choice', kernelDefault: 32, advanced: true,
        choices: [{ value: 16, label: '16 bits' }, { value: 32, label: '32 bits' }],
        help: '16 bits is smaller on an 8 bit processor, and wraps after 65 seconds at 1000 Hz.',
        comment: 'the tick counter\'s width; 16 bits wrap after 65 s at 1000 Hz'
    },
    {
        id: 'RTOS_CFG_EVT_BITS', label: 'Event flags per task', kind: 'choice', kernelDefault: 16, advanced: true,
        choices: [{ value: 8, label: '8' }, { value: 16, label: '16' }, { value: 32, label: '32' }],
        help: 'How many event flags a task can wait for.',
        comment: 'the number of event flags per task'
    },
    {
        id: 'RTOS_CFG_STACK_WARN', label: 'Warn when a stack runs low', kind: 'bool', kernelDefault: 1, advanced: true,
        help: 'The idle task watches the high water marks and calls rtos_stackWarnHook once per task. Needs the stack check.',
        comment: 'no warning when a stack runs low'
    },
    {
        id: 'RTOS_CFG_EVGROUPS', label: 'Event groups (rtos_evgroup*)', kind: 'bool', kernelDefault: 1, advanced: true,
        help: 'Flags several tasks share and wait for.', comment: 'no event groups'
    },
    {
        id: 'RTOS_CFG_NOTIFY', label: 'Task notifications (rtos_notify*)', kind: 'bool', kernelDefault: 1, advanced: true,
        help: 'A value sent straight to a task. Off saves 2 bytes per task.', comment: 'no task notifications'
    },
    {
        id: 'RTOS_CFG_SUSPEND', label: 'Suspend and resume tasks', kind: 'bool', kernelDefault: 1, advanced: true,
        help: 'rtos_suspend and rtos_resume.', comment: 'no rtos_suspend / rtos_resume'
    },
    {
        id: 'RTOS_CFG_STREAMS', label: 'Stream buffers (rtos_stream*)', kind: 'bool', kernelDefault: 0, advanced: true,
        help: 'Bytes from one writer (a task or an interrupt) to one reader: a UART driver, a receive path.',
        comment: 'stream buffers: bytes from one writer to one reader'
    },
    {
        id: 'RTOS_CFG_DYNAMIC_TASKS', label: 'Tasks that end and start while the system runs', kind: 'bool', kernelDefault: 0, advanced: true,
        help: 'rtos_exit, rtos_reapTask, rtos_startTask. Off, every task is created before rtos_start and lives for good.',
        comment: 'tasks may end (rtos_exit) and their slots be filled again (rtos_startTask)'
    },
    {
        id: 'RTOS_CFG_HEAP', label: 'Heap (rtos_malloc / rtos_free)', kind: 'bool', kernelDefault: 0, advanced: true,
        help: 'A first fit heap with coalescing. The kernel itself never allocates.',
        comment: 'a heap: rtos_heapInit, rtos_malloc, rtos_free'
    },
    {
        id: 'RTOS_CFG_WATCHDOG', label: 'Hardware watchdog with per task check-ins', kind: 'bool', kernelDefault: 0, advanced: true,
        help: 'The idle task kicks the watchdog; tasks you name must check in, or the board resets.',
        comment: 'the hardware watchdog: rtos_wdtInit, rtos_wdtMonitor, rtos_wdtCheckIn'
    },
    {
        id: 'RTOS_CFG_PANIC_ACTION', label: 'On a panic', kind: 'choice', kernelDefault: 0, advanced: true,
        choices: [{ value: 0, label: 'Halt (development)' }, { value: 1, label: 'Reset the board (product)' }],
        help: 'After a reset the reason is read with rtos_getLastPanic.',
        comment: 'a panic resets the board; rtos_getLastPanic tells why after the restart'
    },
    {
        id: 'RTOS_CFG_TRACE', label: 'Trace hook', kind: 'bool', kernelDefault: 0, advanced: true,
        help: 'The kernel calls rtos_traceHook at switches, blocks, wake-ups, timers and panics. You provide the hook; hal/trace.h is a recorder for it.',
        comment: 'rtos_traceHook is called at every switch, block and wake-up (you provide it; see hal/trace.h)'
    },
    {
        id: 'RTOS_CFG_TICKLESS', label: 'Tickless idle', kind: 'bool', kernelDefault: 0, advanced: true, arch: ['xtensa', 'arm'],
        help: 'The idle task sleeps until the next deadline instead of waking at every tick.',
        comment: 'tickless idle: the processor sleeps until the next deadline'
    }
];

/** A module of nornRTOS beyond the kernel, as the guide offers it. The ones the installed
    SDK has are offered (modules/<id>/); the catalogue adds the words and the rules. */
export interface ModuleInfo {
    id: string;
    label: string;
    summary: string;
    /** Modules it cannot do without; choosing it chooses them too. */
    requires: string[];
    /** The boards it runs on, when not every one (nornWIFI: the radio). */
    boards?: string[];
    /** Its makefile fragment in modules/<id>/, the way app.mk names it. */
    mk: string;
    /** What the example does with it, after "In the example:". */
    example: string;
}

export const MODULE_CATALOGUE: ModuleInfo[] = [
    {
        id: 'nornSHELL', label: 'nornSHELL', mk: 'nosh.mk', requires: [],
        summary: 'nosh, a shell on the console: ps, mem, uptime, help, and commands of your own.',
        example: 'the shell on the console, with a hello command of the project\'s own and the other modules\' commands'
    },
    {
        id: 'nornStore', label: 'nornStore', mk: 'nornstore.mk', requires: [],
        summary: 'Settings kept in flash (EEPROM on the AVR) across restarts and uploads.',
        example: 'a count of the board\'s starts, kept across restarts'
    },
    {
        id: 'nornSerialize', label: 'nornSerialize', mk: 'nornserialize.mk', requires: [],
        summary: 'JSON and CBOR, written and read without a heap.',
        example: 'the board\'s state as JSON, every 5 seconds'
    },
    {
        id: 'nornNET', label: 'nornNET', mk: 'nornnet.mk', requires: ['nornWIFI'],
        summary: 'TCP/IP: DHCP, TCP, UDP, ICMP. On a board it runs over nornWIFI.',
        example: 'an address from the network\'s DHCP server'
    },
    {
        id: 'nornWIFI', label: 'nornWIFI', mk: 'nornwif.mk', requires: ['nornNET'], boards: ['esp32', 'pico2w'],
        summary: 'Wi-Fi station: joins an access point with WPA2.',
        example: 'joins the network named below'
    },
    {
        id: 'nornHTTP', label: 'nornHTTP', mk: 'nornhttp.mk', requires: ['nornNET'],
        summary: 'An HTTP/1.1 client over nornNET.',
        example: 'one GET request to the server named below, and its answer'
    }
];

export function moduleInfo(id: string): ModuleInfo | undefined {
    return MODULE_CATALOGUE.find(m => m.id === id);
}

/** The modules with everything they need, in the catalogue's order. */
export function withRequirements(ids: string[]): string[] {
    const all = new Set<string>();
    const add = (id: string) => {
        if (!all.has(id)) {
            all.add(id);
            (moduleInfo(id)?.requires ?? []).forEach(add);
        }
    };
    ids.forEach(add);
    return MODULE_CATALOGUE.map(m => m.id).filter(id => all.has(id));
}

/** The modules that need @p id, directly or not, among @p selected. */
export function dependentsOf(id: string, selected: string[]): string[] {
    return selected.filter(m => m !== id && withRequirements([m]).includes(id));
}

export const has = (o: ProjectOptions, id: string): boolean => o.modules.includes(id);

/** Kernel settings a module needs, whatever the guide's pages say. */
export function forcedFlags(o: ProjectOptions): { [id: string]: { value: number, why: string } } {
    const forced: { [id: string]: { value: number, why: string } } = {};
    if (has(o, 'nornWIFI')) {
        forced.RTOS_CFG_EVT_BITS = { value: 32, why: 'nornWIFI: the radio library waits for 32 bit event groups' };
        forced.RTOS_CFG_HEAP = { value: 1, why: 'nornWIFI: the radio library allocates its buffers' };
    }
    return forced;
}

/** The network the example joins and the server it asks; nw_secrets.h, which git ignores. */
export interface NetworkOptions {
    ssid: string;
    password: string;
    serverIp: string;
    serverPort: number;
    path: string;
}

export type TaskKind = 'periodic' | 'delay' | 'worker';
export type TaskAction = 'led' | 'print' | 'none';

export interface TaskSpec {
    /** A C identifier; the task function is task<Name>. */
    name: string;
    kind: TaskKind;
    /** Milliseconds: the period, or the pause between rounds. Not for a worker. */
    periodMs: number;
    action: TaskAction;
    stack: 'RTOS_STACK_DEFAULT' | 'RTOS_STACK_LARGE';
    /** Name of the worker task this one wakes each round, or ''. */
    wakes: string;
}

export interface ProjectOptions {
    name: string;
    board: string;
    tickHz: number;
    /** Values by flag id; a flag that is absent has its guide (or kernel) default. */
    flags: { [id: string]: number };
    /** Software timer callbacks in a kernel task (the top priority slot) instead of in the tick interrupt. */
    timerTask: boolean;
    /** Spare task slots beyond the tasks below. */
    spareSlots: number;
    /** Count the idle loops and print them, as examples/hello does. */
    idleHook: boolean;
    /** Lowest priority first: the first task gets priority 1. */
    tasks: TaskSpec[];
    /** The modules beyond the kernel, each with what it requires. */
    modules: string[];
    network: NetworkOptions;
}

/** What the backend found in the installed SDK. */
export interface SdkInfo {
    /** Where the nornRTOS tree is, or '' when there is none yet. */
    path: string;
    /** Its release (v0.2.1), or `git describe` of a tree of one's own. */
    version: string;
    /** A tree of one's own (NORNFORGE_SDK_DIR), not a release nornForge fetched. */
    custom: boolean;
    /** The releases the source has, newest first; the installed ones when it cannot be asked. */
    versions: string[];
    /** The source it was fetched from. */
    url: string;
    boards: { id: string; arch: string }[];
    /** The modules the SDK has, of the catalogue's: whether it has its own makefile fragment
        (nornHTTP before 2026-11 had none), and the boards a module runs on there. */
    modules: { id: string; mk: boolean; boards?: string[] }[];
    /** Modules the release names but nornForge could not fetch (no public repository yet). */
    missing?: string[];
    /** RTOS_CFG_* names the SDK's configuration template knows; empty when it could not be read. */
    knownFlags: string[];
    /** Set when the SDK is missing or could not be brought up to date. */
    problem?: string;
}

export function flagDefault(f: FlagInfo): number {
    return f.guideDefault ?? f.kernelDefault;
}

/** One task slot of the plan, by priority. */
export interface Slot {
    prio: number;
    kind: 'task' | 'app' | 'shell' | 'spare' | 'timer' | 'net' | 'radio';
    task?: TaskSpec;
    /** For nosh's ps, and for the comments. */
    name: string;
}

/** The example's own task: the modules that do their work once, after the start. */
export function needsAppTask(o: ProjectOptions): boolean {
    return has(o, 'nornStore') || has(o, 'nornSerialize') || has(o, 'nornNET');
}

/** Every priority, from 1: the guide's tasks, the example's task, the shell, the spare
    slots, the kernel's timer task, and at the top nornNET's task and nornWIFI's two (the
    order nornNET's NN_CFG_TASK_PRIO assumes). */
export function slotPlan(o: ProjectOptions): Slot[] {
    const plan: Slot[] = [];
    const add = (kind: Slot['kind'], name: string, task?: TaskSpec) => plan.push({ prio: plan.length + 1, kind, name, task });
    o.tasks.forEach(t => add('task', t.name.toLowerCase(), t));
    if (needsAppTask(o)) {
        add('app', 'app');
    }
    if (has(o, 'nornSHELL')) {
        add('shell', 'nosh');
    }
    for (let i = 0; i < Math.max(0, o.spareSlots); i++) {
        add('spare', '');
    }
    if (usesTimerTask(o)) {
        add('timer', 'timers');
    }
    if (has(o, 'nornWIFI')) {
        add('net', 'net');
        add('radio', 'wifi-svc');
        add('radio', 'wifi');
    }
    return plan;
}

export function defaultOptions(board: string): ProjectOptions {
    const small = boardInfo(board).small === true;
    return {
        name: 'myapp',
        board,
        tickHz: 1000,
        flags: {},
        timerTask: !small,
        spareSlots: 0,
        idleHook: false,
        modules: [],
        network: { ssid: '', password: '', serverIp: '192.168.1.10', serverPort: 80, path: '/' },
        tasks: [
            { name: 'Blink', kind: 'periodic', periodMs: 500, action: 'led', stack: 'RTOS_STACK_DEFAULT', wakes: '' }
        ]
    };
}

export function flagValue(o: ProjectOptions, f: FlagInfo): number {
    const forced = forcedFlags(o)[f.id];
    if (forced) {
        return forced.value;
    }
    const v = o.flags[f.id];
    return v === undefined ? flagDefault(f) : v;
}

/** The mistakes the guide refuses to generate from, in words for the user. */
export function validate(o: ProjectOptions): string[] {
    const errors: string[] = [];
    const ident = /^[A-Za-z][A-Za-z0-9]*$/;
    const board = boardInfo(o.board);
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(o.name)) {
        errors.push('The project name starts with a letter and has only letters, digits, - and _.');
    }
    if (o.tasks.length === 0) {
        errors.push('A project needs at least one task.');
    }
    const seen = new Set<string>();
    for (const t of o.tasks) {
        if (!ident.test(t.name)) {
            errors.push(`Task name "${t.name}": a letter, then letters and digits.`);
        }
        if (seen.has(t.name.toLowerCase())) {
            errors.push(`Two tasks are called "${t.name}".`);
        }
        seen.add(t.name.toLowerCase());
        if (t.kind !== 'worker' && !(t.periodMs >= 1 && t.periodMs <= 3600000)) {
            errors.push(`Task ${t.name}: the time is 1 to 3600000 ms.`);
        }
        if (t.kind !== 'worker' && Math.floor(t.periodMs * o.tickHz / 1000) < 1) {
            errors.push(`Task ${t.name}: ${t.periodMs} ms is less than one tick at ${o.tickHz} Hz.`);
        }
        if (t.wakes) {
            const target = o.tasks.find(x => x.name === t.wakes);
            if (!target || target.kind !== 'worker') {
                errors.push(`Task ${t.name} wakes "${t.wakes}", which is not a worker task.`);
            }
        }
        if (t.kind === 'worker' && !o.tasks.some(x => x.wakes === t.name)) {
            errors.push(`Worker task ${t.name} is never woken: let another task wake it.`);
        }
    }
    const slots = numTasks(o);
    if (slots > 31) {
        errors.push(`${slots} task slots: the kernel has 31 at most.`);
    }
    if (board.small && slots > 4) {
        errors.push(`${slots} task slots is more than the ${board.label}'s 2 KB of RAM holds with default stacks; 4 at most.`);
    }
    const stackCheck = o.flags.RTOS_CFG_STACK_CHECK ?? 1;
    const stackWarn = o.flags.RTOS_CFG_STACK_WARN ?? 1;
    if (stackCheck === 0 && stackWarn === 1) {
        errors.push('The stack warning needs the stack check: switch the warning off too (Advanced).');
    }
    for (const id of o.modules) {
        const m = moduleInfo(id);
        if (!m) {
            errors.push(`${id} is not a module nornForge knows.`);
        } else if (m.boards && !m.boards.includes(o.board)) {
            errors.push(`${m.label} does not run on the ${board.label}.`);
        }
        for (const need of m?.requires ?? []) {
            if (!o.modules.includes(need)) {
                errors.push(`${id} needs ${need}.`);
            }
        }
    }
    if (has(o, 'nornHTTP')) {
        if (!/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(o.network.serverIp) || o.network.serverIp.split('.').some(x => Number(x) > 255)) {
            errors.push('The HTTP server is an IPv4 address, such as 192.168.1.10.');
        }
        if (!(o.network.serverPort >= 1 && o.network.serverPort <= 65535)) {
            errors.push('The HTTP server\'s port is 1 to 65535.');
        }
        if (!o.network.path.startsWith('/') || /[\s"\\]/.test(o.network.path)) {
            errors.push('The HTTP path starts with / and has no spaces, quotes or backslashes.');
        }
    }
    if (has(o, 'nornWIFI') && /["\\]/.test(o.network.ssid + o.network.password)) {
        errors.push('The network\'s name and password cannot have " or \\ in them here; edit include/nw_secrets.h afterwards.');
    }
    if (!board.tickHz.includes(o.tickHz)) {
        errors.push(`${o.tickHz} Hz is not a tick rate of the ${board.label}.`);
    }
    return errors;
}

/** The timer task takes the top slot, which nornWIFI's radio has. */
export function usesTimerTask(o: ProjectOptions): boolean {
    return o.timerTask && (o.flags.RTOS_CFG_SW_TIMERS ?? 1) === 1 && !boardInfo(o.board).small && !has(o, 'nornWIFI');
}

/** RTOS_CFG_NUM_TASKS: every slot of the plan. */
export function numTasks(o: ProjectOptions): number {
    return slotPlan(o).length;
}
