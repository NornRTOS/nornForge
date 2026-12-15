# nornForge

nornForge is the IDE for nornRTOS. It is built on CDT Cloud Blueprint (Eclipse Theia), and
this repository is a clone of it with one extension added, `theia-extensions/nornforge`.
The upstream repository is the git remote `upstream`; everything else in the tree is
Blueprint's. README.md's last part, Developing nornForge, describes how to build and package it.

## What the extension adds

- **nornRTOS releases from the public sources, one per project.** Each release of
  https://github.com/NornRTOS/nornRTOS (its `v1.2.3` tags) is fetched with its submodules
  (the kernel and the modules) to `~/.nornforge/sdk/versions/<tag>`, the newest one at
  start-up. A project names its release in its Makefile (`NORNRTOS_VERSION = v0.2.1`)
  and keeps it until "nornForge: Change nornRTOS Version" moves it; the status bar shows
  it, and when a newer one is out. A project opened on a machine without its release
  gets it fetched; a project of before the releases (on the one shared SDK of then) is
  pinned to the release that SDK had.
- **Internal work on a development tree**, not guided: `NORNFORGE_SDK_URL` takes the
  releases from another source, `NORNFORGE_SDK_DIR` makes a tree of one's own the IDE's
  SDK (new projects then name its path), and a project's `NORN_RTOS = <tree>` builds that
  one project against any tree.
- **File > New > New nornRTOS Project...**, a guide of four pages:
  - Project: the name and the board. The boards are read from the installed SDK
    (nornCore's Makefile), so a board appears when a public release has it.
  - Kernel: the tick rate and the basic switches of rtos_config.h.
  - Advanced: the switches most projects leave alone, the timer task, spare task slots.
  - Tasks: the tasks the project starts with (at a period, with a pause, or woken by
    another task through a semaphore), what each does, its stack, and an idle hook.
- **The project it writes**, in a folder of its own that is opened as the workspace (one
  project per window, as PlatformIO does), under a location the guide asks for
  (default ~/Documents/nornForge):

      <name>/
        src/main.c              the application, every call explained in a comment
        include/rtos_config.h   only the settings that differ from the kernel's defaults
        app.mk                  the board and the modules (PlatformIO's platformio.ini)
        Makefile                builds against the SDK; src/ is the application, app.mk is
                                read first (MAKEFILES), so the SDK needs no change for it
        .norn/                  tasks.json (make's targets), settings.json (clangd)
        build/                  the build, and compile_commands.json for the editor

- **Modules**, the guide's second page: nornSHELL, nornStore, nornSerialize, nornNET,
  nornWIFI and nornHTTP, as far as the installed SDK has them (the others are shown as
  not there yet). What a module needs is chosen with it and goes with it (nornHTTP needs
  nornNET; nornNET and nornWIFI go together on a board), a module that does not run on
  the board cannot be chosen (nornWIFI: esp32, and pico2w where the SDK has the CYW43
  driver), and the kernel settings a module needs are set and locked (nornWIFI: 32 event
  bits, the heap). The task slots follow nornNET's order: the guide's tasks from 1, the
  example's task, the shell, spare slots, the timer task (not with nornWIFI), then the
  net task and the radio's two at the top.
- **The example follows the modules**: with none it is Blink. With modules, taskApp does
  each one's part (a start count in nornStore, joining the network and an address, one
  HTTP GET, then the state as JSON every 5 s) and the shell gets a command of the
  project's own (hello) and the modules' commands (config, net, wifi). The network's
  name and password and the HTTP server go to include/nw_secrets.h, which the project's
  .gitignore keeps out of git.
- **The editor's C support** is clangd (Blueprint's vscode-clangd), which needs the
  clangd program (`sudo apt install clangd`); the IDE says so when it is missing.
  nornForge writes `build/compile_commands.json` from the build's own commands (make -n)
  when a project is made, at every Build and when the IDE starts, rewritten for clang:
  the cross compiler's predefined macros and system headers, and a target clang has
  (Xtensa has none: a 32 bit stand-in). clang reads the application and every SDK source
  of esp32, mega2560, pico2w and blackpill_f401 without an error, except three in the
  inline assembler of port_esp32.c and of port_avr.c.

- **Buttons for the project**, in the middle of the main toolbar and in the status bar:
  - Build (`make`), Upload (`make flash`: the image that is built, without building),
    Build and Upload, and the Serial Monitor;
  - the project they act on (the one of the file in the editor, else the one chosen);
  - the serial port, chosen from the ports there are (by their /dev/serial/by-id names),
    or the SDK's default for the board.
  The serial monitor is nornForge's own (`~/.nornforge/serial-monitor.js`, Node and
  `stty`, Linux and macOS): keys go to the board, it opens the port again when the board
  restarts, and Ctrl+] ends it. Before an upload every monitor lets go of its port and
  takes it again afterwards, in the same terminal. A toolbar that existed before gets the
  buttons once; one the user then changes keeps the change.

- **Typefaces**: Inter for the IDE's text, Cinzel for headings, menus and panel and
  dialog titles, JetBrains Mono for the code editor and the terminal (the serial monitor
  among them); all in the extension (style/fonts, SIL Open Font License 1.1, the licences
  beside them), so they need no network. The editor's and the terminal's fonts are the
  applications' default preferences `editor.fontFamily` and
  `terminal.integrated.fontFamily`, which a user can change.

| Environment variable | Meaning | Default |
|---|---|---|
| `NORNFORGE_SDK_URL` | where the releases come from | the public repository |
| `NORNFORGE_SDK_DIR` | a tree of one's own instead of the releases | none |
| `NORNFORGE_SDK_AUTO_UPDATE=0` | no look for a newer release at start-up | look |

## Licence

The extension, `theia-extensions/nornforge`, is Tenforward AB's and is licensed under
Apache-2.0 (its LICENSE file), except the typefaces it carries, Inter (The Inter Project
Authors), Cinzel (Natanael Gama) and JetBrains Mono (The JetBrains Mono Project
Authors), which are under the SIL Open Font License 1.1
(src/browser/style/fonts/*-OFL.txt). The rest of the tree is CDT Cloud Blueprint's and keeps
its licence, EPL-2.0 OR GPL-2.0 WITH Classpath-exception-2.0 (LICENSE at the root).

## Traces in Trace Compass

nornCore's trace recorder (`hal/trace.h`, RTOS_CFG_TRACE: the application's
`rtos_traceHook` calls `trace_record`) keeps the last TRACE_DEPTH kernel events, and
`trace_dump()` prints them on the console in the NTRACE text format:

    NTRACE 1 hz=240000000 now=1834201764 events=1532 kept=128 cores=1
    T 1833112211 1 2 1 0          time (run time counter, low 32 bits), event, a, b, core
    ...
    NTRACE END 128 3021447715     the T lines again, and the sum of all their numbers

Text, because the dump function stays a few `uart_put` calls on every board and a person
can still read it; the clock in the header, the raw counter and the core give the
resolution and the SMP timelines a reader needs; the END line says whether it arrived
whole. (Since nornCore 2a31818, after nornRTOS v0.98.1.)

- The serial monitor saves every dump it receives to `traces/trace-<date>-<time>.ntrace`
  in the project; nornForge offers to open it (one question at a time).
- nornForge: Open a nornRTOS Trace... opens a `.ntrace`, or any log with a dump in it
  (the last whole one).
- A dump becomes ftrace text beside it (`.ftrace`): switches as `sched_switch`
  (prev_state S when the task blocked, R when preempted, X when it ended), wake-ups as
  `sched_wakeup`, task id as pid, priority as prio, core as CPU, the block's kind,
  timers and panics as `tracing_mark_write`; task names from `src/` (RTOS_TASK,
  rtos_createTask), wait kinds and panic reasons from the SDK's `rtos.h`. Trace Compass
  reads it with its Linux kernel analyses: **Thread Status** (a row per task: running,
  waiting for the CPU, blocked), **Resources Status**, **CPU Usage**, and the latency
  from wake-up to running.
- The Trace Compass server (Eclipse's latest build, ~104 MB with its own Java) is a
  nornForge tool, installed on first use into `~/.nornforge/tools/trace-server-latest`
  and given to the trace server manager as TRACE_SERVER_PATH. Eclipse publishes no
  versioned archive, so it is not checked against a sha256.

Found on the way: the server's ftrace reader (December 2026 build) leaves out the
first ten events of a file, so every `.ftrace` begins with ten lines about the trace;
the Trace Event (JSON) flame chart analysis does not run in that build at all ("Analysis
cannot run", even for a minimal trace). The server keeps its workspace in
`~/.tracecompass-webapp` (Java's user.home, not $HOME). Webviews in the browser
application need the page opened as `localhost`, not `127.0.0.1`.

## nornRTOS on the board, live

**nornRTOS Live** (the toolbar's pulse button) shows, for a project with nornSHELL, the
tasks on the board with their state, priority (and a mutex ceiling's raise), what they
wait for, their share of the CPU, their stack margin and periodic overruns; the CPU load
with its last minute as a sparkline; the time since start; the last reset's cause (a
watchdog or brown-out in red; a restart while watching is noted); the least stack margin
and the heap. It opens the serial monitor if need be and asks nosh `ps`, `mem` and
`uptime` through it every 1, 2 or 5 seconds:

- the view writes the request to `~/.nornforge/monitors/<pid>.in`; the monitor sends it
  only when no line of the user's is half typed, and keeps the answer out of the terminal
  until nosh's prompt has come back three times (two seconds at most); the answers go to
  the lines file, where the view reads them (and the user's own `ps` too);
- CPU shares are the change of each task's run time between two `ps`; they need
  `RTOS_CFG_RUNTIME_STATS` (on by default), the stack figures `RTOS_CFG_STACK_CHECK`;
- the text is nosh's, read with a parser of its own (`common/live.ts`); a binary command
  in nosh, so that nothing is read from text, is a later step.

## AI that knows nornRTOS

The AI is off by default (`ai-features.AiEnable.enableAI`). Switched on, nornForge starts
its MCP server (`~/.nornforge/nornforge-mcp.js`, a plain Node program over stdio,
registered with the IDE's MCP client by code, not in the user's settings) and the chat
has the agent **@nornRTOS**. The server's tools answer from the nornRTOS release the
chosen project builds with (its Makefile's pin), each fact with its file and line:

| Tool (in Theia `mcp_nornforge_...`) | What it gives |
|---|---|
| `project` | the board, the release and its SDK folder, the modules of app.mk and of the release |
| `lookup` | a function, macro, constant or type: its declaration and Doxygen documentation, `file:line (nornRTOS vX)`; says so when the release does not have it |
| `search` | words in the API (the modules' headers, vendor code left out), the READMEs, rtos_config.template.h and the examples, ranked |
| `read` | lines of a file of the SDK (only inside it) |

The project is the one chosen in nornForge (`nornforge.currentProject` in
`~/.nornforge/nornforge-state.json`), or the one a call names. @nornRTOS's prompt has it
look the API up before it answers, cite every fact as `file:line (nornRTOS vX)`, and say
so when the release lacks something. The same server works for any MCP client:
`node ~/.nornforge/nornforge-mcp.js [project]`.

**nornForge: Add Mistral (AI models)...** asks for a Mistral key and adds Mistral Large
(`mistral-large-latest`) and Codestral (`codestral-latest`) as OpenAI-compatible models
(`https://api.mistral.ai/v1`), the key kept in the user's settings like the other
providers' keys. Claude and OpenAI come with Theia's own packages. Note: Theia's
OpenAI-compatible models pass tools to the model only when streaming (the default).

## The serial monitor and the plotter

The monitor (the toolbar's plug) is a Node program in a terminal
(`~/.nornforge/serial-monitor.js`). Its settings are per project, in the project's
`.norn/settings.json`, changed with nornForge: Serial Monitor Settings... (an open
monitor starts again with them) or in the settings editor:

| Setting | Default | |
|---|---|---|
| `nornforge.monitor.baud` | 115200 | nornRTOS's UART_BAUD_DEFAULT; the tab says the rate |
| `nornforge.monitor.timestamps` | off | the time before every line; Ctrl+T in the monitor |
| `nornforge.monitor.lineMode` | off | a line edited here (history on the arrow keys), sent with Enter; Ctrl+E. Off, each key goes at once, as nosh wants it |
| `nornforge.monitor.lineEnding` | CRLF | what Enter sends in line mode |
| `nornforge.monitor.log` | off | every line with its time to `logs/serial-<date>-<time>.log` (`logs/` added to .gitignore) |

Ctrl+] ends the monitor. Every line it receives is also appended to
`~/.nornforge/monitors/<pid>.lines` (begun afresh past 1 MB, removed when it ends),
which the **Serial Plotter** (the toolbar's chart button) reads four times a second:
a line of numbers, as the Arduino IDE's plotter reads them (`temp:21.5 hum:40`,
`1 2 3`, up to eight), is a sample; other lines are left out. The last 600 samples,
one line per value in a fixed colour order (checked for colour vision deficiency and
contrast against the dark and light panels), a legend with the latest values, names
at the lines' ends for up to four, a crosshair with the values under the pointer, Pause,
Clear, and a table of the last 50 samples.

## Memory after a build

After every build from the toolbar the status bar has `RAM n % · flash n %` (red when a
region is 90 % full); clicking it, or nornForge: Memory Report of the Last Build, opens
the Memory panel. The figures come from the build itself, without a toolchain:

- the regions are the linker script's, from the link map's Memory Configuration (the
  SDK links every board with `-Map`), filled from the ELF file's sections as `size`
  counts them: where a section runs, and a section with contents that is stored
  elsewhere (`.data`) also where it is stored;
- the ESP32's `irom` and `drom` are windows of the cache onto the image: the flash
  total is the image (`flash`, plus what the boot loader copies to IRAM and DRAM);
- per part of the program (kernel, HAL, port, each module, vendor libraries, your
  code, the C library) from the link map's input sections, object file by object file;
- the largest symbols in RAM and flash, and the task stacks (`rtos_stack_<fn>` of
  RTOS_TASK and the modules' own), from the ELF's symbol table.

The totals equal `avr-size --format=avr` on the AVR boards and text+data / data+bss of
`arm-none-eabi-size` on the Cortex-M boards; the parts add up to the totals.

## The SDK's examples as projects

nornForge: Open an Example as a Project... (File > New, and the welcome page) lists the
`examples/` of the installed nornRTOS release with the opening comment of each app.mk,
the modules and the boards (`ONLY_BOARDS`). The one chosen is copied to a project of its
own for the board chosen:

- `*.c` to `src/`; `*.h` to `include/`, except the headers a module looks for next to
  the application (`$(APPDIR)/nn_config.h`, `http_config.h`, `store_config.h`,
  `nosh_config.h`, `nw_config.h`, read from the SDK's makefiles), which stay in `src/`;
- the example's `app.mk` as it is, with `BOARD ?=` the board chosen, `include/` on the
  include path, and `OTA ?= 1` for an example that is an OTA build;
- `nw_secrets.example.h` copied to the git-ignored `include/nw_secrets.h`;
- nornForge's Makefile (pinned to the release), `.norn/`, `.gitignore`, the example's
  README, and a record in `.norn/nornforge.json` that it came from the example, so that
  Project Settings shows the example's own files as differences before writing them.

An example that needs a module the release names but has not published (nornSerialize
in v0.98.1: device, store, wifi_http) is shown and greyed out.

## The tasks in the debugger

When a debug session stops (the toolbar's Debug, any board), the **nornRTOS Tasks**
panel opens beside the Debug Console (also: nornForge: nornRTOS Tasks (debugger)). It
reads nornCore's task table through the debug adapter, field by field (the adapter
shows a struct as "{...}"): `rtos_tcbAry[i]`'s function, priority and effective
priority, flags, wait kind, wake-up tick, run time, overruns and stack; the running task
from `rtos_pCurrent` (or `rtos_kernel_pCurrentOf[core]` with SMP), the ready ones from
`rtos_kernel_sched.ready`, as rtos_getTaskInfo decides a state. The stack's free bytes
are counted in the fill pattern with the adapter's memory reads. Task names come from
`src/`, wait kinds and the kernel's flag values and fill byte from the project's SDK.
While the target runs, the list is the last stop's.

AVR: the distribution's avr-gdb (15.0) stops at an internal error on every array of
avr-gcc 7.3's default debug information; the IDE's debug build passes
`EXTRA_CFLAGS=-gdwarf-4` for the AVR boards, with which it reads them.

## Changing a project afterwards: Project Settings

nornForge: Project Settings... (also File > Preferences) opens the guide again on the
project: board, modules, kernel settings, the advanced ones and the tasks; the name and
the folder stay. The guide's choices are kept in `.norn/nornforge.json` (without the
network's name and password, which stay in the git-ignored `include/nw_secrets.h`),
with a sha256 of every file the guide owns as it last wrote it.

| Files | On Apply |
|---|---|
| `include/rtos_config.h`, `app.mk`, `.norn/tasks.json`, `.norn/settings.json` | written again when they are as nornForge wrote them; changed by hand, the difference opens first and you choose: write the new one, or keep yours (asked again next time) |
| `include/nw_secrets.h`, `nw_secrets.example.h` | made when a network module comes in and they are not there; nornHTTP adds its server's lines; never written over |
| `.gitignore` | gets `include/nw_secrets.h` when nornWIFI comes in |
| `src/` | never written: when the example changes with the settings, the new one goes to `.norn/suggested/main.c`, opened as a difference beside yours |

A project of before the record is read back from `app.mk` and `rtos_config.h` (the
tasks are the guide's defaults); a file that is what the guide writes for those settings
counts as untouched. Fewer task slots than before is warned about: `src/main.c` may start
a task at a priority that is gone.

## Serial ports

The port (status bar, toolbar) is chosen per project and kept in
`~/.nornforge/nornforge-state.json` (`nornforge.ports`); "the board's default" is what
the SDK uses for the board. Per project, because the Black Pill's upload sends the port
it is given a 1200 baud open that restarts a nornRTOS board into DFU: another board's
port must not get it. A Black Pill in its ROM's DFU mode, or without a nornRTOS image,
has no serial port at all; its upload finds it in DFU by itself.

## Debugging in the emulator

The toolbar's Debug button builds the project for the debugger (`make DEBUG=1`: -Og -g3
in build/debug-<board>), starts the emulator with its GDB stub and connects the board's
GDB through Blueprint's GDB extension (cdt-gdb-vscode, type gdbtarget): breakpoints,
stepping, variables, registers and the call stack, the board's console in the Debug
Console.

| Board | Emulator | GDB |
|---|---|---|
| esp32 | Espressif's QEMU (nornCore's qemu_run.py's flash, `-gdb -S`) | Espressif's xtensa-esp-elf-gdb 17.1 (a nornForge tool) |
| mega2560, uno | simavr `-g` | avr-gdb (gdb-avr) |
| pico2w | QEMU as mps2-an505, the SDK's Cortex-M33 test bench | the Arm GNU Toolchain's |
| blackpill_f401 | QEMU as netduinoplus2, the SDK's STM32F4 test bench | the Arm GNU Toolchain's |

The Pico 2 W and the Black Pill have no emulator of their own: their projects are built
for the test bench of the same port, where the kernel and the application's code run but
the USB console (a UART there), Wi-Fi and the PIO do not; a project with nornWIFI does
not build there. Debugging on the boards themselves is a later step (SWD probes).

## A project's settings: .norn

A project's own settings, tasks and launch configurations are in `.norn/` (settings.json,
tasks.json, launch.json): nornForge puts `.norn` first in the list of folders Theia reads
them from, and new ones are written there. `.theia` and `.vscode` are still read. A
project with `.theia` and no `.norn` has it renamed the first time it is opened, and the
window reloads once so that Theia reads it from its new place.

## The face of it

nornForge Dark is the default colour theme (the logo's night blue #020712, cyan
#00D5FF, steel, and the flame's orange #F05E06 and amber #FBB015). The welcome page, the
About dialog, the loading screen, the browser's icon and the desktop application's icons
and splash are nornForge's (theia-extensions/nornforge/src/browser/branding, made from
Andre's logo files). Blueprint's product, updater, launcher and examples extensions and
its CMake and clangd-contexts plugins are no longer in the applications; the trace server
stays for a later trace view. The AI features are in, off by default
(`ai-features.AiEnable.enableAI`), with Anthropic (Claude), OpenAI, Ollama and the MCP
packages; Mistral goes in as an OpenAI-compatible model
(`ai-features.openAiCustom.customOpenAiModels`, url https://api.mistral.ai/v1). macOS's
.icns is still Blueprint's until the macOS package is made.

## Building and running

System packages for the native modules (Debian/Ubuntu):
`sudo apt install libxkbfile-dev libsecret-1-dev`.

    yarn                        dependencies
    yarn build:extensions       the extensions, nornforge among them
    yarn browser build          the browser application (development mode)
    yarn download:plugins       once: Blueprint's VS Code extensions, clangd's among them
    yarn browser start          http://localhost:3000

### Linux packages

    yarn build:extensions
    cd applications/electron && yarn build:prod && yarn package

gives `dist/nornForge-<version>-x86_64.AppImage` and `dist/nornForge_<version>_amd64.deb`
(package nornforge, installed to /opt/nornForge, the command `nornforge`, a desktop
entry and the icon). They carry the downloaded VS Code extensions of `plugins/`
(`yarn download:plugins` first), not the trace server (a trace view later). Nothing is
published: the packages have no update server. The .deb's Maintainer is Tenforward AB
<andre@tenforward.se>.

Under Wayland the desktop application runs on Wayland with the GPU. Electron 38 crashes
there when asked where the pointer is (`screen.getCursorScreenPoint()`, which Theia asks
to place a window): the extension's electron-main module answers the middle of the
primary display instead, under Wayland only.

The compilers come from their makers when a project's board needs them: nornForge
offers to install what is missing when a project is opened ("nornForge: Install
Tools..." does it on demand). The downloads (Xtensa GCC and QEMU from Espressif, the Arm
GNU Toolchain from Arm, esptool and pyserial with pip) are checked against their
published sha256 and go to `~/.nornforge/tools`; `~/.nornforge/tools.mk` names them for
the projects' Makefiles. The distribution's packages (gcc-avr, avr-libc, avrdude,
simavr, dfu-util) are installed with `sudo apt install` in a terminal. Linux x86_64 for
now; the versions are those the SDK is tested with (src/common/tools.ts).


The application is called nornForge at run time too (productName, and desktopName
nornforge.desktop: the Wayland app id the dock matches to the menu entry; before, it was
Blueprint's "CDT Cloud Blueprint" and the dock showed a generic icon). Electron's own
data is under ~/.config/nornForge; nornForge's settings and projects stay in ~/.nornforge.

Run from an AppImage (and the .deb not installed), nornForge puts itself in the
application menu at start: ~/.local/share/applications/nornforge.desktop pointing at the
AppImage where it is, and its icon in seven sizes under ~/.local/share/icons/hicolor. The
entry names the icon by its path (COSMIC reads no icon theme under ~/.local/share/icons
without an index.theme, so the name alone shows the generic icon). The
entry is rewritten when the AppImage moves; one the user wrote (without
X-nornForge-AppImage=true) is left alone. To take it out, delete those files.

### Windows and macOS packages

These are built by GitHub Actions (`.github/workflows/build.yml`), not on Linux: the
native modules (node-pty, @parcel/watcher, keytar...) are compiled on each OS. Run the
workflow on `main` and download the packages from the run's artifacts.

The macOS package is signed and notarized when the repository has these Actions secrets,
and unsigned without them:

| Secret | What |
|---|---|
| `MAC_CERT_P12_BASE64` | the "Developer ID Application" certificate as .p12, base64 |
| `MAC_CERT_PASSWORD` | the .p12's password |
| `APPLE_API_KEY_P8` | the App Store Connect API key (.p8 file contents), for notarizing |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | that key's id and issuer id |

The app is signed with the hardened runtime and `applications/electron/entitlements.plist`.
The Windows package is not signed yet.
## Trying the generator without the IDE

    cd theia-extensions/nornforge
    yarn generate esp32 ~/.nornforge/sdk/nornRTOS /tmp/myapp     the guide's defaults for a board
    yarn generate options.json <sdk> <folder>                    a ProjectOptions file
    make -C /tmp/myapp sim

## Where things are

    theia-extensions/nornforge/src/common/model.ts       boards, switches, the options and their checks
    theia-extensions/nornforge/src/common/generator.ts   the project's files from the options
    theia-extensions/nornforge/src/node/                 the SDK and the writing of a project
    theia-extensions/nornforge/src/browser/              the guide and the commands
