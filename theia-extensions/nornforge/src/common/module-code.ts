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
 * nornForge: the parts of a new project that come from its modules: app.mk's lines, the
 * example's code in main.c, and include/nw_secrets.h. Every call in the code has a
 * comment that says what it does, as in the rest of main.c.
 ********************************************************************************/

import { ProjectOptions, Slot, boardInfo, has, slotPlan } from './model';

/** Whether a module of the installed SDK has its own makefile fragment, by module id. */
export interface ModuleMakefiles { [id: string]: boolean }

const prioOf = (o: ProjectOptions, kind: Slot['kind']): number => slotPlan(o).find(s => s.kind === kind)?.prio ?? 0;

/** app.mk's lines for the modules. */
export function appMkModules(o: ProjectOptions, mk: ModuleMakefiles): string {
    if (o.modules.length === 0) {
        return `# The modules beyond the kernel go here, as the SDK's examples have them, for example:
#   MODULES += $(NORN_RTOS)/modules/nornSHELL/nosh.mk        (examples/shell)
#   MODULES += $(NORN_RTOS)/modules/nornStore/nornstore.mk   (examples/store)
# New nornRTOS Project in nornForge writes them for the modules you choose.
`;
    }
    const out: string[] = [
        '# The modules beyond the kernel: each fragment adds its sources, include folders and',
        '# flags to the build. Only what is listed here is compiled into the image.'
    ];
    if (has(o, 'nornSHELL')) {
        out.push('MODULES += $(NORN_RTOS)/modules/nornSHELL/nosh.mk');
    }
    if (has(o, 'nornStore')) {
        out.push('MODULES += $(NORN_RTOS)/modules/nornStore/nornstore.mk');
    }
    if (has(o, 'nornSerialize')) {
        out.push('MODULES += $(NORN_RTOS)/modules/nornSerialize/nornserialize.mk');
    }
    if (has(o, 'nornNET')) {
        out.push('# NORNNET_DIR also tells nornWIFI and nornHTTP that nornNET is in the build.');
        out.push('NORNNET_DIR = $(NORN_RTOS)/modules/nornNET');
        out.push('MODULES += $(NORNNET_DIR)/nornnet.mk');
    }
    if (has(o, 'nornWIFI')) {
        out.push('NORNWIF_DIR = $(NORN_RTOS)/modules/nornWIFI');
        out.push('MODULES += $(NORNWIF_DIR)/nornwif.mk');
    }
    if (has(o, 'nornHTTP')) {
        if (mk.nornHTTP !== false) {
            out.push('MODULES += $(NORN_RTOS)/modules/nornHTTP/nornhttp.mk');
        } else {
            out.push('# nornHTTP of this SDK has no fragment of its own: its sources and its nornNET adapter.');
            out.push('NORNHTTP_DIR = $(NORN_RTOS)/modules/nornHTTP');
            out.push('MOD_SRC += $(wildcard $(NORNHTTP_DIR)/src/*.c) $(NORNHTTP_DIR)/adapters/norn_net_transport.c');
            out.push('MOD_INC += -I$(NORNHTTP_DIR)/include -I$(NORNHTTP_DIR)/adapters');
        }
    }
    if (has(o, 'nornNET') && o.board === 'esp32') {
        const flash = ['*nn_*.o'];
        if (has(o, 'nornHTTP')) {
            flash.push('*norn_http*.o', '*norn_net_transport.o');
        }
        if (has(o, 'nornSHELL')) {
            flash.push('*nosh*.o');
        }
        if (has(o, 'nornSerialize')) {
            flash.push('*json_*.o', '*cbor_*.o');
        }
        flash.push('*libgcc.a', '*libc.a');
        out.push('');
        out.push('# ESP32: the network code runs from flash; the 128 KB of instruction RAM would not');
        out.push('# hold it (the SDK\'s wifi examples do the same). Code that runs while flash is');
        out.push('# written (nornStore\'s) stays in RAM.');
        out.push(`FLASH_OBJS += ${flash.join(' ')}`);
    }
    return out.join('\n') + '\n';
}

export function includes(o: ProjectOptions): string {
    const out: string[] = [];
    if (has(o, 'nornSHELL')) {
        out.push('#include "nosh.h"       /* nornSHELL: the shell, nosh_add, nosh_puts */');
    }
    if (has(o, 'nornStore')) {
        out.push('#include "store.h"      /* nornStore: settings in flash, store_get / store_set / store_save */');
        if (has(o, 'nornSHELL')) {
            out.push('#include "store_cmd.h"  /* nornStore\'s shell command, config */');
        }
    }
    if (has(o, 'nornSerialize')) {
        out.push('#include "norn_json.h"  /* nornSerialize: the JSON writer and reader */');
    }
    if (has(o, 'nornNET')) {
        out.push('#include "nn_net.h"     /* nornNET: the stack, nn_init, nn_lock */');
        out.push('#include "nn_ip.h"      /* nornNET: IPv4 addresses (nn_ip4_t) */');
        out.push('#include "nn_dhcp.h"    /* nornNET: an address from the network\'s DHCP server */');
    }
    if (has(o, 'nornWIFI')) {
        out.push('#include "nw.h"         /* nornWIFI: the radio, nw_connect, nw_dhcp */');
        out.push('#include "nw_secrets.h" /* the network\'s name and password (include/, not in git) */');
    }
    if (has(o, 'nornSHELL') && has(o, 'nornNET')) {
        out.push('#include "nn_cmd.h"     /* nornNET\'s shell command, net */');
        out.push('#include "nw_cmd.h"     /* nornWIFI\'s shell command, wifi */');
    }
    if (has(o, 'nornHTTP')) {
        out.push('#include "norn_http.h"  /* nornHTTP: requests and responses */');
        out.push('#include "norn_net_transport.h" /* nornHTTP over a nornNET TCP connection */');
    }
    return out.length > 0 ? out.join('\n') + '\n' : '';
}

export function globals(o: ProjectOptions): string {
    const out: string[] = [];
    if (has(o, 'nornStore')) {
        out.push(`/* nornStore: the settings the application keeps. Each has an id of its own, never used
   for anything else (a stored value is found by it after an update too), a type and a
   size in bytes. */
enum { ID_BOOTS = 0x0101 };
static store_obj_t _settings[] =
{
    STORE_OBJ(ID_BOOTS, STORE_U32, 4),
};
/* The values themselves, in RAM: at least the sum of the sizes above. */
static uint8_t _settingValues[4];
`);
        if (has(o, 'nornSHELL')) {
            out.push(`/* The names the shell's config command shows for the ids: config get app.boots. */
static const store_name_t _settingNames[] =
{
    { ID_BOOTS, "app.boots" },
};
`);
        }
    }
    if (has(o, 'nornHTTP')) {
        out.push(`/* nornHTTP over nornNET: one TCP connection with its receive and send buffers, the
   HTTP context, and the buffers it works in. NORN_HTTP_BUFFERS(name, line, receive,
   request) declares the parser's line buffer, the receive buffer and the request
   buffer, in bytes. The answer's body is kept in _body, as much as fits. */
static nn_tcp_t _socket;
static uint8_t _tcpRx[1024], _tcpTx[1024];
NORN_HTTP_BUFFERS(_httpConfig, 256, 512, 256);
static norn_http _http;
static uint8_t _body[256];
static norn_http_body_buffer _bodyBuffer = { _body, sizeof(_body), 0 };
`);
    }
    return out.join('\n');
}

/** Helpers the example's task uses. */
function helpers(o: ProjectOptions): string {
    const out: string[] = [];
    if (has(o, 'nornNET')) {
        out.push(`/* Prints an IPv4 address as four numbers with dots. */
static void putIp(nn_ip4_t a)
{
    uart_putU32(a.b[0]); uart_putc('.'); uart_putU32(a.b[1]); uart_putc('.');
    uart_putU32(a.b[2]); uart_putc('.'); uart_putU32(a.b[3]);
}
`);
    }
    if (has(o, 'nornSerialize') || has(o, 'nornHTTP')) {
        out.push(`/* Prints n bytes that are not a C string (no 0 at the end). */
static void putBytes(const void *p, size_t n)
{
    const char *c = (const char *)p;
    while(n-- > 0)
        uart_putc(*c++);
}
`);
    }
    return out.join('\n');
}

/** The example's own task: each module's work once, in order, then nothing more. */
export function appTask(o: ProjectOptions): string {
    const prio = prioOf(o, 'app');
    if (!prio) {
        return '';
    }
    const steps: string[] = [];
    if (has(o, 'nornStore')) {
        steps.push(`    /* ---- nornStore: how many times has the board started? ---- */
    {
        uint32_t boots = 0;
        int res;
        /* The value as it was saved; 0 the first time, when there is none (the last
           argument could say whether there was one). */
        (void)store_getU32(ID_BOOTS, &boots, NULL);
        ++ boots;
        /* Set the new value in RAM, then write every setting to flash at once. */
        (void)store_setU32(ID_BOOTS, boots);
        res = store_save();
        uart_puts("store: this is start number ");
        uart_putU32(boots);
        uart_puts(res == 0 ? ", saved\\r\\n" : ", NOT saved\\r\\n");
        _boots = boots;
    }`);
    }
    if (has(o, 'nornWIFI')) {
        steps.push(`    /* ---- nornWIFI and nornNET: join the network, get an address ---- */
    /* Starts the radio and one network interface on it. */
    if(nw_startNet() != ESP_OK)
    {
        uart_puts("wifi: the radio did not start\\r\\n");
        rtos_delay(RTOS_FOREVER);
    }
    uart_puts("wifi: joining " NW_SECRET_SSID "\\r\\n");
    /* Joins the access point; 20000 ms at most. The name and password are in
       include/nw_secrets.h. */
    if(nw_connect(NW_SECRET_SSID, NW_SECRET_PASSWORD, 20000) != ESP_OK)
    {
        uart_puts("wifi: could not join (name, password, distance?)\\r\\n");
        rtos_delay(RTOS_FOREVER);
    }
    /* Asks the network's DHCP server for an address; 15000 ms at most. */
    if(nw_dhcp(15000) != ESP_OK)
    {
        uart_puts("wifi: no address from DHCP\\r\\n");
        rtos_delay(RTOS_FOREVER);
    }
    /* nw_iface() is the interface: its address, its gateway. */
    uart_puts("wifi: address ");
    putIp(nw_iface()->addr);
    uart_puts(", gateway ");
    putIp(nw_iface()->gw);
    uart_puts("\\r\\n");`);
    }
    if (has(o, 'nornHTTP')) {
        steps.push(`    /* ---- nornHTTP: one GET request ---- */
    {
        nn_ip4_t server;
        norn_http_net_context net;
        norn_http_transport transport;
        norn_http_request req;
        norn_http_response resp;
        norn_http_header headers[1];
        int result;

        /* The server's address from its text (include/nw_secrets.h). */
        if(!nn_ip4Parse(HTTP_SERVER_IP, &server))
        {
            uart_puts("http: HTTP_SERVER_IP is not an IPv4 address\\r\\n");
            rtos_delay(RTOS_FOREVER);
        }
        /* A TCP connection with its buffers, then to the server; 5000 ms at most. */
        if(nn_tcpOpen(&_socket, _tcpRx, sizeof _tcpRx, _tcpTx, sizeof _tcpTx) != NN_OK
           ||  nn_tcpConnect(&_socket, server, HTTP_SERVER_PORT, 5000) != NN_OK)
        {
            uart_puts("http: no connection to " HTTP_SERVER_IP "\\r\\n");
            (void)nn_tcpAbort(&_socket);
            rtos_delay(RTOS_FOREVER);
        }
        /* nornHTTP on that connection: the transport reads and writes the socket, the
           body of the answer goes into _bodyBuffer. */
        net = (norn_http_net_context){ &_socket, NULL, NULL };
        (void)norn_http_net_simple(&_http, &_httpConfig, &transport, &net, &_socket, &_bodyBuffer);
        (void)norn_http_init(&_http, &_httpConfig, &transport);

        /* The request: method, path, the Host header's value, room for one more header.
           close asks the server to close the connection after the answer. */
        norn_http_request_init(&req, "GET", HTTP_PATH, HTTP_SERVER_IP, headers, 1);
        req.close = true;
        result = norn_http_execute(&_http, &req, &resp);
        if(result == NORN_HTTP_OK)
        {
            uart_puts("http: GET " HTTP_PATH " -> ");
            uart_putU32(resp.status);
            uart_puts(", ");
            uart_putU32((uint32_t)resp.body_received);
            uart_puts(" bytes: ");
            putBytes(_body, _bodyBuffer.length);
            uart_puts("\\r\\n");
            (void)nn_tcpClose(&_socket);
        }
        else
        {
            uart_puts("http: the request failed, error -");
            uart_putU32((uint32_t)-result);
            uart_puts("\\r\\n");
            (void)nn_tcpAbort(&_socket);
        }
    }`);
    }
    let serial = '';
    if (has(o, 'nornSerialize')) {
        serial = `    /* ---- nornSerialize: the board's state as JSON, every 5 seconds ---- */
    for(;;)
    {
        char text[128];
        norn_json_writer_t w;
        /* Blocks until the next 5 s boundary; the boundaries do not drift. */
        (void)rtos_waitPeriodic(RTOS_S(5));
        /* The writer fills text[] and never writes past its end; it adds no 0 at the end,
           norn_json_size() says how long the text is. */
        norn_json_writer_init(&w, text, sizeof text);
        norn_json_begin_object(&w);                      /* {                         */
        norn_json_key(&w, "board");                      /*   "board":                */
        ${`norn_json_str(&w, "${o.board}");`.padEnd(49)}${`/*     "${o.board}",`.padEnd(29)}*/
        norn_json_key(&w, "uptime_ms");                  /*   "uptime_ms":            */
        norn_json_uint(&w, rtos_getTick() * (1000u / RTOS_CFG_TICK_HZ));
${has(o, 'nornStore') ? `        norn_json_key(&w, "boots");                      /*   "boots": (nornStore's)  */
        norn_json_uint(&w, _boots);
` : ''}        norn_json_end_object(&w);                        /* }                         */
        /* An error (the text did not fit, say) is kept and reported once, at the end. */
        if(norn_json_error(&w) == 0)
        {
            uart_puts("json: ");
            putBytes(text, norn_json_size(&w));
            uart_puts("\\r\\n");
        }
    }`;
    }
    const stack = has(o, 'nornNET') ? '4096' : 'RTOS_STACK_LARGE';
    return `${helpers(o)}${has(o, 'nornStore') && has(o, 'nornSerialize') ? `/* The start count, from nornStore to the JSON below. */
static uint32_t _boots;
` : has(o, 'nornStore') ? `static uint32_t _boots;
` : ''}
/*
 * taskApp: priority ${prio}, the example of the modules you chose. It does each module's
 * part in turn after the start, ${has(o, 'nornSerialize') ? 'then prints the state as JSON every 5 seconds' : 'and then blocks for good'}.
 */
static void taskApp(void *arg)
{
    (void)arg;

${steps.join('\n\n')}${steps.length > 0 && serial ? '\n\n' : ''}${serial || `

    /* Done: the task blocks for good and costs no processor time from now on. */
    rtos_delay(RTOS_FOREVER);`}
}

/* The example task's stack, in bytes: ${stack === '4096' ? 'Wi-Fi and HTTP need a large one' : 'large, for the printing'}. */
#define APP_STACK   ${stack}
`;
}

/** A shell command of the project's own. */
export function shellCommand(o: ProjectOptions): string {
    if (!has(o, 'nornSHELL')) {
        return '';
    }
    return `/*
 * A shell command of the project's own: type "hello" or "hello Ada" at the prompt.
 * nosh splits the line into words: argv[0] is the command's name, argc the number of
 * words. The command runs in the shell's task and writes with nosh_puts().
 */
static void cmdHello(uint8_t argc, const char *const argv[])
{
    nosh_puts("hello ");
    nosh_puts(argc > 1 ? argv[1] : "from ${o.name}");
    nosh_puts("\\r\\n");
}
/* The command object: its name, a line for help, and the function. */
NOSH_CMD_STATIC(_cmdHello, "hello", "say hello (hello [name])", cmdHello);

/* The tasks' names for the shell's ps, by priority; 0 is the idle task. */
static const char *const _taskNames[] = { ${['idle', ...slotPlan(o).map(s => s.name)].map(n => n ? `"${n}"` : 'NULL').join(', ')} };
`;
}

/** main()'s module set-up, after rtos_init(). */
export function mainInit(o: ProjectOptions): string {
    const out: string[] = [];
    if (has(o, 'nornNET')) {
        out.push(`    /* nornNET and nornWIFI: their tables and tasks (the net task, the radio's two), at
       the top priorities. The network itself starts in taskApp. */
    nn_init();
    nw_init();
`);
    }
    if (has(o, 'nornStore')) {
        out.push(`    /* nornStore: the flash (or EEPROM) and the settings of _settings; the saved values
       are read into _settingValues. Anything but 0 is an error: the values then are the
       defaults (0, ""). */
    if(store_initHal(_settings, sizeof _settings / sizeof *_settings, _settingValues, sizeof _settingValues) != 0)
        uart_puts("store: the flash could not be read\\r\\n");
`);
    }
    return out.join('\n');
}

/** main()'s module tasks, after the guide's tasks. */
export function mainTasks(o: ProjectOptions): string {
    const out: string[] = [];
    const app = prioOf(o, 'app');
    if (app) {
        out.push(`    /* The example of the modules (taskApp above). */
    RTOS_TASK(${app}, taskApp, NULL, APP_STACK);
`);
    }
    if (has(o, 'nornSHELL')) {
        const cmds: string[] = ['    nosh_add(&_cmdHello);                       /* the project\'s own command */'];
        if (has(o, 'nornStore')) {
            cmds.push('    nosh_add(&store_cmd_config);                /* config: show and change the settings */');
            cmds.push('    store_cmd_setNames(_settingNames, sizeof _settingNames / sizeof *_settingNames);');
        }
        if (has(o, 'nornNET')) {
            cmds.push('    nosh_add(&nn_cmd_net);                      /* net: the interface, DHCP, ping */');
            cmds.push('    nosh_add(&nw_cmd_wifi);                     /* wifi: scan, join, status */');
        }
        out.push(`    /* nornSHELL: the shell on the console at priority ${prioOf(o, 'shell')}, with its default commands
       (help, ps, mem, uptime, ...). It creates its own task. */
    (void)nosh_enableUart(${prioOf(o, 'shell')});
${cmds.join('\n')}
    nosh_setTaskNames(_taskNames, sizeof _taskNames / sizeof *_taskNames);
`);
    }
    return out.join('\n');
}

/** include/nw_secrets.h: kept out of git (.gitignore). */
export function secrets(o: ProjectOptions, example: boolean): string {
    const n = o.network;
    const quote = (s: string) => s.replace(/[\\"]/g, '');
    return `/* ${example ? 'nw_secrets.example.h: copy to nw_secrets.h and fill in.' : 'nw_secrets.h: the network the example joins. Not in git (.gitignore): it holds a password.'}
   nornForge's new project guide wrote it. */
#define NW_SECRET_SSID      "${example ? 'my-network' : quote(n.ssid) || 'my-network'}"
#define NW_SECRET_PASSWORD  "${example ? 'my-password' : quote(n.password) || 'my-password'}"
${has(o, 'nornHTTP') ? `
/* The HTTP server the example asks: an IPv4 address (nornNET has no DNS client yet), its
   port as a number, and the path. */
#define HTTP_SERVER_IP      "${example ? '192.168.1.10' : n.serverIp}"
#define HTTP_SERVER_PORT    ${example ? 80 : n.serverPort}
#define HTTP_PATH           "${example ? '/' : n.path}"
` : ''}`;
}

export function moduleReadme(o: ProjectOptions): string {
    if (o.modules.length === 0) {
        return `## Modules

None: nornCore, the kernel, only. app.mk is where modules go (MODULES += ...); New
nornRTOS Project writes them for the ones you choose.
`;
    }
    const board = boardInfo(o.board);
    const lines = o.modules.map(id => `- **${id}**`);
    return `## Modules

${lines.join('\n')}

They are in app.mk (MODULES += ...) and are compiled from the SDK's sources with the
project. The example is taskApp${has(o, 'nornSHELL') ? ' and the shell' : ''} in src/main.c.${has(o, 'nornWIFI') ? `

The network's name and password, and the HTTP server, are in include/nw_secrets.h,
which git does not get (.gitignore); include/nw_secrets.example.h shows the form. The
${board.label} joins the network at start and prints its address.` : ''}
`;
}
