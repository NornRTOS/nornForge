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
 * nornForge: what a build takes of the board's memory. The regions are the linker
 * script's (the link map's Memory Configuration), filled from the image's sections as
 * `size` counts them; what takes it comes from the link map's input sections (per
 * object file, so per module) and the image's symbols (the largest, the task stacks).
 ********************************************************************************/

export interface MemoryRegion {
    /** The linker script's name (iram, dram, flash, sram, text, data, ...). */
    name: string;
    /** For people: IRAM, Flash (code), RAM, ... */
    label: string;
    kind: 'flash' | 'ram';
    used: number;
    size: number;
}

/** What one part of the program takes: a module, the kernel, the C library, your code. */
export interface MemoryGroup {
    name: string;
    flash: number;
    ram: number;
}

export interface MemorySymbol {
    name: string;
    size: number;
    kind: 'flash' | 'ram';
    /** Code or data. */
    code: boolean;
}

export interface MemoryReport {
    /** The image the report is of (a path), and when it was linked (ms since 1970). */
    elf: string;
    linked: number;
    regions: MemoryRegion[];
    /** Flash and RAM, the regions of a kind added up. */
    flash: { used: number, size: number };
    ram: { used: number, size: number };
    groups: MemoryGroup[];
    /** The largest symbols, flash and RAM, largest first. */
    symbols: MemorySymbol[];
    /** The task stacks (RTOS_TASK's rtos_stack_<fn>, and the modules' own), largest first. */
    stacks: { name: string, size: number }[];
    /** Said about the figures: what the RAM that is left is used for, on this board. */
    notes: string[];
}

export function percent(used: number, size: number): number {
    return size > 0 ? Math.round(used * 1000 / size) / 10 : 0;
}

export function bytes(n: number): string {
    if (n >= 1024 * 1024) {
        return `${(n / 1024 / 1024).toFixed(2)} MB`;
    }
    return n >= 10 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;
}
