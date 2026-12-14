/* eslint-disable @typescript-eslint/tslint/config */
/********************************************************************************
 * Copyright (C) 2026 Tenforward AB.
 *
 * Licensed under the Apache License, Version 2.0; see the LICENSE file of this
 * extension (theia-extensions/nornforge) or http://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 ********************************************************************************/

/* The new project guide without the IDE, for trying the generator against an SDK:
 *     yarn generate <options.json | board> <sdk path> <output folder>
 * With a board name instead of a file, the guide's defaults for that board. */
import * as fs from 'fs';
import * as path from 'path';
import { generateProject } from '../src/common/generator';
import { ProjectOptions, defaultOptions, validate, withRequirements } from '../src/common/model';
import { makefileMap } from '../src/node/sdk-modules';

const [what, sdk, out] = process.argv.slice(2);
if (!what || !sdk || !out) {
    console.error('usage: generate <options.json | board> <sdk path> <output folder>');
    process.exit(2);
}
const options: ProjectOptions = fs.existsSync(what) ? { ...defaultOptions('esp32'), ...JSON.parse(fs.readFileSync(what, 'utf8')) } : defaultOptions(what);
options.modules = withRequirements(options.modules ?? []);
const errors = validate(options);
if (errors.length > 0) {
    console.error(errors.join('\n'));
    process.exit(1);
}
// From the command line the SDK is the tree named: the project keeps its path (no release pinned).
for (const f of generateProject(options, { path: path.resolve(sdk), version: '', custom: true }, makefileMap(path.resolve(sdk)))) {
    const target = path.join(out, f.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.content);
    console.log(target);
}
