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
 * build/compile_commands.json for clangd, the editor's C language server: completion,
 * go to definition and the compiler's errors while typing, for the application and for
 * the SDK's sources (kernel, HAL, port, modules).
 *
 * The commands are the build's own (make -n -B image: printed, nothing run), rewritten
 * for clang, which does not know the cross compilers' options and, of the targets, not
 * every one (Xtensa):
 * - kept: -I -D -U -include -std -W -pedantic, and the file;
 * - the target: the board's own for Arm, AVR and RISC-V; for Xtensa a 32 bit stand-in of
 *   the same sizes (i686), whose inline assembler is checked only in two of the SDK's
 *   port files;
 * - the cross compiler's view of C: its predefined macros (-undef, then a header of
 *   them, so the code sees __XTENSA__, __AVR_ATmega2560__ and the type sizes it would)
 *   and its own system headers (-nostdinc -isystem), after the build's own folders.
 ********************************************************************************/

import { execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';

interface Entry {
    directory: string;
    file: string;
    arguments: string[];
}

/** POSIX shell words: quotes and backslashes as sh reads them. */
export function shellWords(line: string): string[] {
    const words: string[] = [];
    let word = '';
    let inWord = false;
    let quote: '' | '"' | "'" = '';
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quote === "'") {
            if (c === "'") {
                quote = '';
            } else {
                word += c;
            }
        } else if (quote === '"') {
            if (c === '"') {
                quote = '';
            } else if (c === '\\' && i + 1 < line.length && '"\\$`'.includes(line[i + 1])) {
                word += line[++i];
            } else {
                word += c;
            }
        } else if (c === "'" || c === '"') {
            quote = c;
            inWord = true;
        } else if (c === '\\' && i + 1 < line.length) {
            word += line[++i];
            inWord = true;
        } else if (/\s/.test(c)) {
            if (inWord) {
                words.push(word);
                word = '';
                inWord = false;
            }
        } else {
            word += c;
            inWord = true;
        }
    }
    if (inWord) {
        words.push(word);
    }
    return words;
}

function run(cmd: string, args: string[], cwd: string, input?: string): Promise<{ stdout: string, stderr: string, ok: boolean }> {
    return new Promise(resolve => {
        const child = execFile(cmd, args, { cwd, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, MAKEFLAGS: '', MAKELEVEL: '' } },
            (error, stdout, stderr) => resolve({ stdout, stderr, ok: !error }));
        if (input !== undefined) {
            child.stdin?.end(input);
        }
    });
}

/** The options that pick the processor: they go to the compiler queries and, where clang
    has the target, to clang. */
const ARCH_OPTION = /^-m(cpu|thumb|arm|float-abi|fpu|mcu|arch|abi)\b/;
const KEEP_OPTION = /^-(I|D|U|std=|W(?!l,|a,|p,)|pedantic|include|isystem|iquote|idirafter)/;
/** The options above whose value can be the next word. */
const WITH_VALUE = new Set(['-I', '-D', '-U', '-include', '-isystem', '-iquote', '-idirafter']);

function targetFor(compiler: string, arch: string[]): string[] {
    const name = path.basename(compiler);
    if (/xtensa/.test(name)) {
        return ['--target=i686-unknown-elf'];
    }
    if (/^avr-/.test(name)) {
        return ['--target=avr', ...arch.filter(a => a.startsWith('-mmcu'))];
    }
    if (/^arm-none-eabi-/.test(name)) {
        return ['--target=arm-none-eabi', ...arch];
    }
    if (/^riscv/.test(name)) {
        return ['--target=riscv32-unknown-elf', ...arch];
    }
    return [];                                      // a host compiler (the SDK's host tests): as it is
}

export async function writeCompileDatabase(projectDir: string, coreDir: string): Promise<{ files: number, problem?: string }> {
    const dry = await run('make', ['-s', '-n', '-B', 'image'], projectDir);
    const lines = dry.stdout.split('\n').filter(l => / -c /.test(l) && /\.c\s*$/.test(l));
    if (lines.length === 0) {
        return { files: 0, problem: (dry.stderr || 'make -n printed no compiler command').trim().split('\n').slice(-2).join(' ') };
    }
    const outDir = path.join(projectDir, 'build', 'nornforge');
    await fs.ensureDir(outDir);
    const views = new Map<string, CompilerView>();      // per compiler and its options: what clang is given in its place
    const entries: Entry[] = [];
    for (const line of lines) {
        const words = shellWords(line.trim());
        const compiler = words[0];
        const file = path.resolve(coreDir, words[words.length - 1]);
        const keep: string[] = [];
        const arch: string[] = [];
        for (let i = 1; i < words.length - 1; i++) {
            const w = words[i];
            if (w === '-o' || w === '-MF' || w === '-MT' || w === '-MQ') {
                i++;
            } else if (KEEP_OPTION.test(w)) {
                keep.push(w);
                if (WITH_VALUE.has(w)) {
                    keep.push(words[++i]);
                }
            } else if (ARCH_OPTION.test(w)) {
                arch.push(w);
            }
        }
        const std = keep.filter(w => w.startsWith('-std='));
        const key = [compiler, ...std, ...arch].join(' ');
        let view = views.get(key);
        if (!view) {
            view = await compilerView(compiler, [...std, ...arch], coreDir, outDir, key);
            views.set(key, view);
        }
        // The build's own folders before the compiler's system headers, as gcc searches them
        // (a module's -isystem, nornWIFI's ESP-IDF headers, comes first there too).
        entries.push({ directory: coreDir, file, arguments: ['clang', ...view.flags, ...keep, ...view.system, '-c', file] });
    }
    await fs.writeFile(path.join(projectDir, 'build', 'compile_commands.json'), JSON.stringify(entries, undefined, 1) + '\n');
    return { files: entries.length };
}

interface CompilerView {
    flags: string[];
    /** The compiler's own system header folders, last. */
    system: string[];
}

async function compilerView(compiler: string, options: string[], cwd: string, outDir: string, key: string): Promise<CompilerView> {
    const target = targetFor(compiler, options.filter(o => !o.startsWith('-std=')));
    if (target.length === 0) {
        return { flags: [], system: [] };
    }
    const verbose = await run(compiler, [...options, '-xc', '-E', '-v', '-'], cwd, '');
    const list = /#include <\.\.\.> search starts here:\n([\s\S]*?)End of search list/.exec(verbose.stderr);
    const includes = list ? list[1].split('\n').map(s => s.trim()).filter(Boolean).map(d => path.normalize(d)) : [];
    const macros = await run(compiler, [...options, '-dM', '-E', '-xc', '/dev/null'], cwd);
    const header = path.join(outDir, `gcc-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 12)}.h`);
    await fs.writeFile(header, `/* The predefined macros of ${path.basename(compiler)} ${options.join(' ')}, for clangd (nornForge). */\n${macros.stdout}`);
    return {
        flags: [...target, '-ffreestanding', '-undef', '-Wno-builtin-macro-redefined', '-include', header],
        // The cross compiler's own headers and its C library's, never clang's or the host's.
        system: ['-nostdinc', ...includes.flatMap(d => ['-isystem', d])]
    };
}
