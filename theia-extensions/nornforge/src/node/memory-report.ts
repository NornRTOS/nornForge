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
 * nornForge: the memory report of a build (common/memory.ts says what it is). The ELF
 * file is read here, without a toolchain: every board of nornRTOS builds 32-bit
 * little-endian images (Xtensa, Arm, AVR).
 ********************************************************************************/

import * as fs from 'fs-extra';
import * as path from 'path';
import { MemoryGroup, MemoryRegion, MemoryReport, MemorySymbol } from '../common/memory';

interface ElfSection { name: string; type: number; flags: number; addr: number; size: number; lma: number }
interface ElfSymbol { name: string; value: number; size: number; type: number; section: number }

const SHT_SYMTAB = 2;
const SHT_NOBITS = 8;
const SHF_ALLOC = 2;
const PT_LOAD = 1;

export function readElf(data: Buffer): { sections: ElfSection[], symbols: ElfSymbol[] } {
    if (data.readUInt32BE(0) !== 0x7f454c46 || data[4] !== 1 || data[5] !== 1) {
        throw new Error('not a 32-bit little-endian ELF file');
    }
    const phoff = data.readUInt32LE(0x1c);
    const shoff = data.readUInt32LE(0x20);
    const phentsize = data.readUInt16LE(0x2a);
    const phnum = data.readUInt16LE(0x2c);
    const shentsize = data.readUInt16LE(0x2e);
    const shnum = data.readUInt16LE(0x30);
    const shstrndx = data.readUInt16LE(0x32);
    const segments: { vaddr: number, paddr: number, memsz: number }[] = [];
    for (let i = 0; i < phnum; i++) {
        const o = phoff + i * phentsize;
        if (data.readUInt32LE(o) === PT_LOAD) {
            segments.push({ vaddr: data.readUInt32LE(o + 8), paddr: data.readUInt32LE(o + 12), memsz: data.readUInt32LE(o + 20) });
        }
    }
    const raw: { nameOff: number, type: number, flags: number, addr: number, offset: number, size: number, link: number }[] = [];
    for (let i = 0; i < shnum; i++) {
        const o = shoff + i * shentsize;
        raw.push({
            nameOff: data.readUInt32LE(o), type: data.readUInt32LE(o + 4), flags: data.readUInt32LE(o + 8),
            addr: data.readUInt32LE(o + 12), offset: data.readUInt32LE(o + 16), size: data.readUInt32LE(o + 20), link: data.readUInt32LE(o + 24)
        });
    }
    const cstr = (table: number, off: number) => {
        const start = raw[table].offset + off;
        const end = data.indexOf(0, start);
        return data.toString('latin1', start, end < 0 ? start : end);
    };
    const sections: ElfSection[] = raw.map(s => {
        // The load address: where the segment that holds the section is stored (.data in flash).
        const seg = segments.find(g => s.addr >= g.vaddr && s.addr < g.vaddr + Math.max(g.memsz, 1));
        return { name: cstr(shstrndx, s.nameOff), type: s.type, flags: s.flags, addr: s.addr, size: s.size, lma: seg ? seg.paddr + (s.addr - seg.vaddr) : s.addr };
    });
    const symbols: ElfSymbol[] = [];
    const symtab = raw.find(s => s.type === SHT_SYMTAB);
    if (symtab) {
        for (let o = symtab.offset; o + 16 <= symtab.offset + symtab.size; o += 16) {
            symbols.push({
                name: cstr(symtab.link, data.readUInt32LE(o)), value: data.readUInt32LE(o + 4), size: data.readUInt32LE(o + 8),
                type: data[o + 12] & 0xf, section: data.readUInt16LE(o + 14)
            });
        }
    }
    return { sections, symbols };
}

interface MapRegion { name: string; origin: number; length: number; attributes: string }
interface MapInput { output: string; addr: number; size: number; file: string }

export function readMap(text: string): { regions: MapRegion[], inputs: MapInput[] } {
    const regions: MapRegion[] = [];
    const inputs: MapInput[] = [];
    const lines = text.split('\n');
    let i = lines.findIndex(l => l.startsWith('Memory Configuration'));
    for (i = i < 0 ? lines.length : i + 1; i < lines.length && !lines[i].startsWith('Linker script and memory map'); i++) {
        const m = /^(\S+)\s+0x([0-9a-fA-F]+)\s+0x([0-9a-fA-F]+)\s*(.*)$/.exec(lines[i]);
        if (m && m[1] !== '*default*') {
            regions.push({ name: m[1], origin: parseInt(m[2], 16), length: parseInt(m[3], 16), attributes: m[4].trim() });
        }
    }
    let output = '';
    for (; i < lines.length; i++) {
        const line = lines[i];
        if (/^\S/.test(line)) {
            output = line.split(/\s+/)[0];                      // an output section (or LOAD, OUTPUT(...))
            continue;
        }
        // " .text.name 0xaddr 0xsize file", or the name on a line of its own and the rest below.
        const m = /^\s+(?:\S+\s+)?0x([0-9a-fA-F]+)\s+0x([0-9a-fA-F]+)\s+(\S.*?)\s*$/.exec(line);
        if (m && !/^\*fill\*/.test(line.trim())) {
            inputs.push({ output, addr: parseInt(m[1], 16), size: parseInt(m[2], 16), file: m[3] });
        }
    }
    return { regions, inputs };
}

const REGION_LABELS: { [name: string]: string } = {
    iram: 'IRAM (code in RAM)', dram: 'DRAM (data)', irom: 'Flash (code)', drom: 'Flash (constants)', flash: 'Flash',
    rtc_slow: 'RTC slow RAM', text: 'Flash', data: 'RAM', sram: 'RAM', code: 'Flash', ram: 'RAM', eeprom: 'EEPROM',
    flash0: 'Flash (sector 0)', flash1: 'Flash (sectors 3-)', store: 'Flash (nornStore\'s sectors)', retain: 'RAM kept over a reset',
    isr_stack: 'RAM (interrupt stack)'
};
/** Regions that are not the program's memory. */
const SKIP_REGIONS = /^(fuse|lock|signature|user_signatures|eeprom)$/;

/** Flash or RAM: by the name where it says (code, text, flash, irom, ...), else by whether it is writable. */
function regionKind(r: MapRegion): 'flash' | 'ram' {
    if (/^(code|text|flash\d*|irom|drom|rom|store)$/i.test(r.name)) {
        return 'flash';
    }
    return /w/.test(r.attributes.replace(/!\S*/g, '')) ? 'ram' : 'flash';
}

/** The part of the program an object file belongs to, by its path. */
export function groupOf(file: string): string {
    const f = file.replace(/\\/g, '/');
    const module = /\/modules\/(norn\w+)\//.exec(f);
    if (module && module[1] !== 'nornCore') {
        return /\/lib\/[^/]+\/lib\w+\.a/.test(f) ? `${module[1]} (vendor libraries)` : module[1];
    }
    if (/\/mod\/libnw\w*\.a/.test(f)) {
        return 'nornWIFI';
    }
    if (/\/(app)\//.test(f)) {
        return 'your code (src/)';
    }
    if (/\/kernel\//.test(f)) {
        return 'nornCore: kernel';
    }
    if (/\/(hal)\//.test(f)) {
        return 'nornCore: HAL';
    }
    if (/\/port\//.test(f)) {
        return 'nornCore: port';
    }
    if (/lib(c|m|gcc|nosys|g)(_nano)?\.a|\/crt\w*\.o|libgcc/.test(f)) {
        return 'C library (libc, libgcc)';
    }
    if (/\/mod\//.test(f)) {
        return 'modules (other)';
    }
    return 'other';
}

/** The report of a project's last build: build/<image>.elf and its .map. */
export async function memoryReport(projectDir: string, buildDir = path.join(projectDir, 'build')): Promise<MemoryReport | undefined> {
    const makefile = await fs.readFile(path.join(projectDir, 'Makefile'), 'utf8').catch(() => '');
    const app = /^APP\s*:?=\s*(\S+)/m.exec(makefile)?.[1];
    if (!app) {
        return undefined;
    }
    const elf = path.join(buildDir, `nornos_${app}.elf`);
    const map = path.join(buildDir, `nornos_${app}.map`);
    if (!(await fs.pathExists(elf)) || !(await fs.pathExists(map))) {
        return undefined;
    }
    const { sections, symbols } = readElf(await fs.readFile(elf));
    const { regions: mapRegions, inputs } = readMap(await fs.readFile(map, 'utf8'));
    const regions: MemoryRegion[] = mapRegions.filter(r => !SKIP_REGIONS.test(r.name))
        .map(r => ({ name: r.name, label: REGION_LABELS[r.name] ?? r.name, kind: regionKind(r), used: 0, size: r.length }));
    const regionAt = (addr: number) => {
        const r = mapRegions.find(x => addr >= x.origin && addr < x.origin + x.length);
        return r ? regions.find(x => x.name === r.name) : undefined;
    };
    // The regions, as size counts: every allocated section where it runs, and a section
    // with contents that is stored elsewhere (.data) also where it is stored.
    const byName = new Map<string, ElfSection>();
    for (const s of sections) {
        byName.set(s.name, s);
        if (!(s.flags & SHF_ALLOC) || s.size === 0) {
            continue;
        }
        const run = regionAt(s.addr);
        if (run) {
            run.used += s.size;
        }
        if (s.type !== SHT_NOBITS && s.lma !== s.addr) {
            const stored = regionAt(s.lma);
            if (stored && stored !== run) {
                stored.used += s.size;
            }
        }
    }
    // The ESP32: irom and drom are windows of the cache onto the image in flash, which the
    // flash region counts; the image also holds what the boot loader copies to IRAM and DRAM.
    const image = regions.find(r => r.name === 'flash');
    const windows = regions.filter(r => r.name === 'irom' || r.name === 'drom');
    if (image && windows.length > 0) {
        for (const s of sections) {
            const run = regionAt(s.addr);
            if ((s.flags & SHF_ALLOC) && s.type !== SHT_NOBITS && s.size > 0 && run && run.kind === 'ram' && s.lma === s.addr) {
                image.used += s.size;
            }
        }
        image.label = 'Flash (the image)';
        for (const w of windows) {
            w.kind = 'flash';
        }
    }
    // What takes it: the input sections of the link map, by object file.
    const groups = new Map<string, MemoryGroup>();
    const add = (name: string, kind: 'flash' | 'ram', n: number) => {
        const g = groups.get(name) ?? { name, flash: 0, ram: 0 };
        g[kind] += n;
        groups.set(name, g);
    };
    for (const input of inputs) {
        const out = byName.get(input.output);
        if (!out || !(out.flags & SHF_ALLOC) || input.size === 0) {
            continue;
        }
        const run = regionAt(input.addr);
        if (!run) {
            continue;
        }
        const name = groupOf(input.file);
        add(name, run.kind, input.size);
        // What runs in RAM and has contents is stored in flash too: .data, and on the
        // ESP32 everything the boot loader copies from the image.
        if (out.type !== SHT_NOBITS && run.kind === 'ram') {
            const stored = out.lma !== out.addr ? regionAt(out.lma + (input.addr - out.addr)) : (image && windows.length > 0 ? image : undefined);
            if (stored && stored.kind === 'flash') {
                add(name, 'flash', input.size);
            }
        }
    }
    const used = regions;
    // The totals: each region once; the ESP32's cache windows are in the image already.
    const counted = (r: MemoryRegion) => !(image && windows.includes(r));
    const total = (kind: 'flash' | 'ram') => ({
        used: used.filter(r => r.kind === kind && counted(r)).reduce((a, r) => a + r.used, 0),
        size: used.filter(r => r.kind === kind && counted(r)).reduce((a, r) => a + r.size, 0)
    });
    const flash = total('flash');
    const ram = total('ram');
    // Alignment and what the linker script adds itself: the difference to the regions.
    const grouped = { flash: 0, ram: 0 };
    for (const g of groups.values()) {
        grouped.flash += g.flash;
        grouped.ram += g.ram;
    }
    if (flash.used > grouped.flash || ram.used > grouped.ram) {
        add('alignment and linker', 'flash', Math.max(0, flash.used - grouped.flash));
        add('alignment and linker', 'ram', Math.max(0, ram.used - grouped.ram));
    }
    // The symbols: functions and objects with a size, in a region.
    const syms: MemorySymbol[] = [];
    for (const s of symbols) {
        if ((s.type !== 1 && s.type !== 2) || s.size === 0 || !s.name) {
            continue;
        }
        const region = regionAt(s.type === 2 ? s.value & ~1 : s.value);
        if (region) {
            syms.push({ name: s.name.replace(/[.$]\d+$/, ''), size: s.size, kind: region.kind, code: s.type === 2 });
        }
    }
    syms.sort((a, b) => b.size - a.size);
    const stacks = syms.filter(s => !s.code && s.kind === 'ram' && s.size >= 64 && /stack|stk/i.test(s.name))
        .map(s => ({ name: s.name, size: s.size }));
    const notes: string[] = [];
    const avr = mapRegions.some(r => r.name === 'data' && r.origin >= 0x800000);
    if (avr) {
        notes.push('The RAM that is left is the stack main() and the interrupts run on before and beside the kernel; '
            + 'the tasks\' stacks are in the RAM counted here.');
    }
    return {
        elf, linked: (await fs.stat(elf)).mtimeMs, regions: used, flash, ram,
        groups: [...groups.values()].filter(g => g.flash + g.ram > 0).sort((a, b) => (b.flash + b.ram) - (a.flash + a.ram)),
        symbols: [...syms.filter(s => s.kind === 'ram').slice(0, 15), ...syms.filter(s => s.kind === 'flash').slice(0, 15)],
        stacks, notes
    };
}
