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
 * nornForge: the tools a board needs, as the SDK is tested with them (2026-12-14), and
 * where they come from. The SDK's makefiles find the cross compilers through variables
 * (nornCore port/<arch>/arch.mk: XTENSA_ROOT, ARM_ROOT, ESP_PYTHON, QEMU_ESP, by default
 * under ~/dev/tools) and the rest through PATH. nornForge installs the downloadable ones
 * under ~/.nornforge/tools and names them in ~/.nornforge/tools.mk, which a project's
 * Makefile reads; the distribution's packages it names for apt.
 ********************************************************************************/

export interface ToolSpec {
    id: string;
    label: string;
    version: string;
    /** download: an archive from its maker, checked by sha256; venv: a Python venv; system: a package of the distribution. */
    kind: 'download' | 'venv' | 'system';
    /** The architectures (nornCore's port) that need it. */
    archs: string[];
    /** Only for these boards, when not every board of the architectures. */
    boards?: string[];
    /** Only for `make sim`. */
    sim?: boolean;
    /** Only for the debugger (nornForge: Debug in the Emulator). */
    debug?: boolean;
    /** download: the archive (Linux x86_64), its sha256, and its size for the progress. A
        tool whose maker publishes only a "latest" archive has no sha256: it is fetched over
        https from the maker and not checked. */
    url?: string;
    sha256?: string;
    megabytes?: number;
    /** The file that is there when the tool is: relative to its folder (download, venv) or a program on PATH (system). */
    check: string;
    /** The SDK's own default place, ~ for the home folder: a tool found there is used as it is. */
    sdkDefault?: string;
    /** tools.mk: the variable and what it is set to, relative to the tool's folder. */
    makeVar?: { name: string; value: string };
    /** venv: what pip installs. */
    pip?: string[];
    /** system: the Debian/Ubuntu packages. */
    apt?: string[];
}

export const TOOLS: ToolSpec[] = [
    {
        id: 'xtensa-esp-elf', label: 'Xtensa GCC (ESP32)', version: '16.1.0_20260609', kind: 'download', archs: ['xtensa'],
        url: 'https://github.com/espressif/crosstool-NG/releases/download/esp-16.1.0_20260609/xtensa-esp-elf-16.1.0_20260609-x86_64-linux-gnu.tar.xz',
        sha256: 'f708752ebb35cab21f184b2574114ed1187619db0edb8a4ba913c06ca2fa675e', megabytes: 89,
        check: 'bin/xtensa-esp32-elf-gcc', sdkDefault: '~/dev/tools/xtensa-esp-elf-16.1.0',
        makeVar: { name: 'XTENSA_ROOT', value: '' }
    },
    {
        id: 'arm-gnu', label: 'Arm GNU Toolchain (Cortex-M)', version: '14.3.rel1', kind: 'download', archs: ['arm'],
        url: 'https://developer.arm.com/-/media/Files/downloads/gnu/14.3.rel1/binrel/arm-gnu-toolchain-14.3.rel1-x86_64-arm-none-eabi.tar.xz',
        sha256: '8f6903f8ceb084d9227b9ef991490413014d991874a1e34074443c2a72b14dbd', megabytes: 145,
        check: 'bin/arm-none-eabi-gcc', sdkDefault: '~/dev/tools/arm-gnu-14.3',
        makeVar: { name: 'ARM_ROOT', value: '' }
    },
    {
        id: 'qemu-esp', label: 'QEMU for the ESP32 (make sim)', version: '9.2.2_20260417', kind: 'download', archs: ['xtensa'], sim: true,
        url: 'https://github.com/espressif/qemu/releases/download/esp-develop-9.2.2-20260417/qemu-xtensa-softmmu-esp_develop_9.2.2_20260417-x86_64-linux-gnu.tar.xz',
        sha256: '0eecb2a34a5586c0e59110f77b9343b7b336e82fdb0e1a30e1dc1bab8a547e35', megabytes: 30,
        check: 'bin/qemu-system-xtensa', sdkDefault: '~/dev/tools/qemu-esp',
        makeVar: { name: 'QEMU_ESP', value: '' }
    },
    {
        id: 'esp-venv', label: 'esptool and pyserial (Python)', version: 'esptool 5.6.0', kind: 'venv', archs: ['xtensa', 'arm'],
        pip: ['esptool==5.6.0', 'pyserial'],
        check: 'bin/python', sdkDefault: '~/dev/tools/esp-venv',
        makeVar: { name: 'ESP_PYTHON', value: 'bin/python' }
    },
    {
        id: 'xtensa-gdb', label: 'GDB for the ESP32 (debugging)', version: '17.1_20260402', kind: 'download', archs: ['xtensa'], debug: true,
        url: 'https://github.com/espressif/binutils-gdb/releases/download/esp-gdb-v17.1_20260402/xtensa-esp-elf-gdb-17.1_20260402-x86_64-linux-gnu.tar.gz',
        sha256: '73bc6c4e50b06dceb60e94b53aded61b7769be3cf563572269d9c8d643db8e95', megabytes: 41,
        check: 'bin/xtensa-esp32-elf-gdb'
    },
    {
        // Trace Compass's server for the Trace Viewer (nornForge: traces of hal/trace.c).
        // Eclipse publishes only its latest build; it brings its own Java (JustJ).
        id: 'trace-server', label: 'Trace Compass server (traces)', version: 'latest', kind: 'download', archs: [],
        url: 'https://download.eclipse.org/tracecompass.incubator/trace-server/rcp/trace-compass-server-latest-linux.gtk.x86_64.tar.gz',
        megabytes: 104, check: 'tracecompass-server'
    },
    {
        id: 'avr-gcc', label: 'AVR GCC and avr-libc', version: 'the distribution\'s', kind: 'system', archs: ['avr'],
        check: 'avr-gcc', apt: ['gcc-avr', 'avr-libc', 'binutils-avr']
    },
    {
        id: 'avrdude', label: 'avrdude (upload to the AVR)', version: 'the distribution\'s', kind: 'system', archs: ['avr'],
        check: 'avrdude', apt: ['avrdude']
    },
    {
        id: 'simavr', label: 'simavr (make sim on the AVR)', version: 'the distribution\'s', kind: 'system', archs: ['avr'], sim: true,
        check: 'simavr', apt: ['simavr']
    },
    {
        id: 'avr-gdb', label: 'GDB for the AVR (debugging)', version: 'the distribution\'s', kind: 'system', archs: ['avr'], debug: true,
        check: 'avr-gdb', apt: ['gdb-avr']
    },
    {
        id: 'qemu-system-arm', label: 'QEMU for Cortex-M (debugging)', version: 'the distribution\'s', kind: 'system', archs: ['arm'], debug: true,
        check: 'qemu-system-arm', apt: ['qemu-system-arm']
    },
    {
        id: 'dfu-util', label: 'dfu-util (upload to the Black Pill)', version: 'the distribution\'s', kind: 'system', archs: ['arm'],
        boards: ['blackpill_f401'], check: 'dfu-util', apt: ['dfu-util']
    }
];

/** The tools a board needs, by its architecture (nornCore's Makefile, ARCH_<board>). */
export function toolsFor(board: string, arch: string): ToolSpec[] {
    return TOOLS.filter(t => t.archs.includes(arch) && (!t.boards || t.boards.includes(board)));
}

export interface ToolState {
    id: string;
    label: string;
    version: string;
    kind: ToolSpec['kind'];
    /** Where it was found: nornForge's folder, the SDK's default place, or PATH; '' when not there. */
    found: string;
    /** system: the apt packages to install. */
    apt?: string[];
    megabytes?: number;
}
