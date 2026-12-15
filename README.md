<div align="center">
  <img src="applications/electron/resources/icons/512x512.png" alt="nornForge" width="128"/>
  <h1>nornForge</h1>
  <p>The IDE for <a href="https://github.com/NornRTOS/nornRTOS">nornRTOS</a>: from an empty folder to tasks running on your board.</p>
</div>

nornForge is a desktop IDE for writing nornRTOS applications on microcontrollers. It sets up
the compilers, writes a working project for your board, builds and uploads it, and shows
what the kernel is doing while it runs. It is built on Eclipse Theia, so the editor,
terminal and Git support will feel familiar if you have used VS Code.

## What you get

**A project that builds the first time.** File > New > New nornRTOS Project asks for a
board, the kernel settings you care about, the modules (shell, storage, JSON/CBOR,
networking, Wi-Fi, HTTP) and your tasks, then writes a project with a commented `main.c`
that builds and runs as it is. The SDK's examples can be opened as projects too.

**The tools come with it.** The compilers, upload tools, emulators and debuggers a board
needs are downloaded the first time you use that board. Each project is pinned to a
nornRTOS release and keeps it until you move it, so a project you open next year still
builds.

**Build, upload, monitor.** Build, Upload and the Serial Monitor sit in the toolbar. The
serial monitor has timestamps and line mode, can log to a file, and lets go of the port
during an upload. A plotter draws the numbers your board prints.

**See the kernel at work.**
- *nornRTOS Live* lists the tasks on the running board with CPU load and stack margin.
- *Memory* shows RAM and flash use after every build: per region, per module, per task stack.
- *Traces*: the kernel's trace dump opens in Trace Compass as a timeline of task
  states, CPU use and wake-up latency.
- *Debugging* in an emulator (QEMU, simavr) with breakpoints, variables and a task list
  read from the kernel.

**AI that knows nornRTOS (optional).** An `@nornRTOS` chat agent that reads your project
and the nornRTOS API documentation. Off until you add a key for Claude, OpenAI or Mistral.

## Boards

| Board | CPU |
|---|---|
| ESP32 (DevKit, WROOM-32) | Xtensa LX6, 2 cores, 240 MHz |
| ESP32-S3 | Xtensa LX7, 2 cores, 240 MHz |
| Raspberry Pi Pico 2 W | RP2350, Cortex-M33, 2 cores, 150 MHz |
| WeAct Black Pill F401 | STM32F401, Cortex-M4F, 84 MHz |
| Arduino Mega 2560 | ATmega2560, 8 bit, 16 MHz |
| Arduino UNO | ATmega328P, 8 bit, 16 MHz |

A board appears in nornForge when the nornRTOS release has it.

## Install

nornForge runs on Linux (x86_64) today. Windows and macOS builds are in progress.

Download the AppImage or the .deb from the
[releases page](https://github.com/NornRTOS/nornForge/releases).

- **AppImage:** make it executable and run it. It adds itself to the application menu.
- **.deb:** `sudo apt install ./nornForge_<version>_amd64.deb`

A few things come from your distribution rather than from nornForge. nornForge tells you
when one is missing, and offers to install it:

    sudo apt install make clangd python3-venv                     all boards
    sudo apt install gcc-avr binutils-avr avr-libc avrdude simavr gdb-avr      Arduino boards
    sudo apt install dfu-util qemu-system-arm                     Black Pill, Cortex-M debugging

Your projects go in `~/Documents/nornForge` by default, and nornForge keeps its tools and
nornRTOS releases in `~/.nornforge`.

## License

nornForge's own code (`theia-extensions/nornforge`) is Apache-2.0, © Tenforward AB. It
carries the Inter, Cinzel and JetBrains Mono typefaces under the SIL Open Font License
1.1. The rest of the tree comes from Eclipse CDT Cloud Blueprint and keeps its license,
EPL-2.0 OR GPL-2.0 WITH Classpath-exception-2.0 ([LICENSE](LICENSE)).

## Developing nornForge

nornForge is a clone of [CDT Cloud Blueprint](https://github.com/eclipse-cdt-cloud/cdt-cloud-blueprint)
(Eclipse Theia 1.66) with one extension added. Almost everything nornForge-specific lives in
`theia-extensions/nornforge`; the rest is Blueprint's, mostly unchanged, so it can be merged
from upstream.

### Requirements

- Node.js 22 and Yarn 1
- For the native modules (Debian/Ubuntu): `sudo apt install build-essential libxkbfile-dev libsecret-1-dev`
- Theia's [prerequisites](https://github.com/eclipse-theia/theia/blob/master/doc/Developing.md#prerequisites) for other systems

### Build and run

    yarn                       dependencies
    yarn build:extensions      the extensions, nornforge among them
    yarn download:plugins      once: the VS Code extensions (clangd, the debug adapter...)

    yarn electron build        the desktop app
    yarn electron start

    yarn browser build         or the same IDE in a browser
    yarn browser start         http://localhost:3000

After a change in the extension: `yarn build` in `theia-extensions/nornforge`, then
`yarn electron build` (or `yarn browser build`), and reload the window.

### Packages

    yarn package:applications  AppImage and .deb in applications/electron/dist

Windows and macOS packages must be built on those systems (the native modules are compiled
per OS). The GitHub Actions workflow `.github/workflows/build.yml` builds all of them on
every push to `main`; the packages are the run's artifacts. The macOS package is signed and
notarized when the repository has the signing secrets, listed in [NORNFORGE.md](NORNFORGE.md).

### Where things are

    theia-extensions/nornforge/src/common/    the model: boards, kernel options, tools, formats
    theia-extensions/nornforge/src/node/      the backend: SDK releases, project writer, tool
                                              installer, memory report, trace converter, MCP server
    theia-extensions/nornforge/src/browser/   the frontend: the guide, toolbar, panels, AI agent
    theia-extensions/product/                 branding: about dialog, welcome page
    applications/electron/                    the desktop app and its packaging (electron-builder.yml)

[NORNFORGE.md](NORNFORGE.md) describes each feature in detail: how it works, the files it
writes and the decisions behind it. Read the part for the feature you are changing first.

### Testing without hardware

- `make sim` in a project runs it in QEMU (ESP32, Cortex-M) or simavr (AVR).
- The project generator runs without the IDE:
  `cd theia-extensions/nornforge && yarn generate esp32 <sdk> /tmp/myapp`.
- `NORNFORGE_SDK_DIR=<tree>` makes a nornRTOS tree of your own the IDE's SDK instead of the
  releases; `NORNFORGE_SDK_AUTO_UPDATE=0` stops the look for a new release at start-up.

### Reporting problems

Open an issue at [NornRTOS/nornForge](https://github.com/NornRTOS/nornForge/issues) with
your OS, the board and what you saw. For problems in nornRTOS itself, use the
[nornRTOS issues](https://github.com/NornRTOS/nornRTOS/issues).
