/* eslint-disable @typescript-eslint/tslint/config */
/********************************************************************************
 * Copyright (C) 2026 Tenforward AB.
 *
 * Licensed under the Apache License, Version 2.0; see the LICENSE file of this
 * extension (theia-extensions/nornforge) or http://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 ********************************************************************************/

/** The Makefile's pin lines for a version; an SDK tree of one's own keeps its path. */
export function pinLines(version: string, customDir?: string): string {
    return customDir
        ? `# The nornRTOS tree this project builds with: one of your own (no version pinned).
NORN_RTOS  ?= ${customDir}`
        : `# The nornRTOS release this project builds with. "nornForge: Change nornRTOS Version"
# changes it (nornForge fetches the release to ~/.nornforge/sdk/versions); NORN_RTOS
# can instead name a tree of your own, such as a development tree.
NORNRTOS_VERSION = ${version}
NORN_RTOS  ?= $(HOME)/.nornforge/sdk/versions/$(NORNRTOS_VERSION)`;
}

