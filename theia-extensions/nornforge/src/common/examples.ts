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
 * nornForge: the SDK's examples (examples/<name> of a nornRTOS release), opened as
 * projects of their own in nornForge's layout.
 ********************************************************************************/

export interface ExampleInfo {
    /** The folder's name in examples/. */
    id: string;
    /** The opening comment of its app.mk, without the lines about building from the SDK. */
    summary: string;
    /** BOARD ?= of its app.mk. */
    defaultBoard: string;
    /** ONLY_BOARDS of its app.mk: the boards it is made for; undefined for every board. */
    boards?: string[];
    /** The modules its app.mk names. */
    modules: string[];
    /** Of those, the ones this SDK does not have (not public yet): the example cannot build. */
    missing: string[];
    /** On the board only (NW_BOARD_ONLY, NO_QEMU): no `make sim`. */
    boardOnly: boolean;
    /** It has nw_secrets.example.h: the network's name and password are filled in by hand. */
    secrets: boolean;
}

export interface ExampleProject {
    example: string;
    name: string;
    board: string;
    /** The folder the project's folder is made in (a path). */
    location: string;
}
