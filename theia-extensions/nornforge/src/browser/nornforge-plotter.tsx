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
 * nornForge: the serial plotter. The lines of numbers the board sends (as the Arduino
 * IDE's plotter reads them: `temp:21.5 hum:40`, `1 2 3`) drawn as lines, one per value,
 * from the open serial monitor's lines (~/.nornforge/monitors/<pid>.lines).
 ********************************************************************************/

import { CommandContribution, CommandRegistry } from '@theia/core';
import { ApplicationShell, WidgetManager } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { Message } from '@theia/core/shared/@lumino/messaging';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { plotValues } from '../common/monitor';
import { NornForgeService } from '../common/protocol';
import { NornForgeRunCommands, NornForgeRunner } from './nornforge-runner';

/** The categorical slots, in this order, never cycled: the dataviz reference palette,
    checked for colour vision deficiency and contrast against nornForge's dark panel
    (#040a15) and a light one. A ninth value is not drawn. */
const SERIES_DARK = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9', '#e66767'];
const SERIES_LIGHT = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
const WINDOW = 600;                                // samples shown

interface Series { name: string; slot: number; values: (number | undefined)[] }

@injectable()
export class NornForgePlotterWidget extends ReactWidget {

    static readonly ID = 'nornforge-plotter';

    @inject(NornForgeService) protected readonly service: NornForgeService;
    @inject(NornForgeRunner) protected readonly runner: NornForgeRunner;

    protected series: Series[] = [];
    protected samples = 0;                          // lines plotted since the start (the x of the newest)
    protected offset = 0;
    protected port: string | undefined;
    protected running = false;
    protected paused = false;
    protected table = false;
    protected hover: number | undefined;            // sample index under the pointer
    protected timer: number | undefined;
    protected canvas: HTMLCanvasElement | undefined;
    protected observer: ResizeObserver | undefined;

    @postConstruct()
    protected init(): void {
        this.id = NornForgePlotterWidget.ID;
        this.title.label = 'Plotter';
        this.title.caption = 'The lines of numbers the board sends, as a chart';
        this.title.iconClass = 'codicon codicon-graph-line';
        this.title.closable = true;
        this.addClass('nornforge-plotter');
        this.update();
    }

    protected override onAfterAttach(msg: Message): void {
        super.onAfterAttach(msg);
        this.timer = window.setInterval(() => this.poll(), 250);
    }

    protected override onBeforeDetach(msg: Message): void {
        window.clearInterval(this.timer);
        this.observer?.disconnect();
        super.onBeforeDetach(msg);
    }

    protected async poll(): Promise<void> {
        const port = this.runner.monitorPort;
        if (port !== this.port) {
            this.port = port;
            this.offset = 0;                            // what this monitor has received since it opened
        }
        if (!port) {
            if (this.running) {
                this.running = false;
                this.update();
            }
            return;
        }
        const got = await this.service.monitorLines(port, this.offset).catch(() => undefined);
        if (!got) {
            return;
        }
        const wasRunning = this.running;
        this.running = got.running;
        this.offset = got.offset;
        let changed = wasRunning !== got.running;
        if (!this.paused) {
            for (const line of got.lines) {
                changed = this.add(line) || changed;
            }
        }
        if (changed) {
            this.update();
        }
    }

    /** One line: a sample when it is a line of numbers. */
    protected add(line: string): boolean {
        const values = plotValues(line);
        if (!values) {
            return false;
        }
        for (const v of values) {
            if (!this.series.some(s => s.name === v.name) && this.series.length < SERIES_DARK.length) {
                this.series.push({ name: v.name, slot: this.series.length, values: new Array(Math.min(this.samples, WINDOW)).fill(undefined) });
            }
        }
        for (const s of this.series) {
            s.values.push(values.find(v => v.name === s.name)?.value);
            if (s.values.length > WINDOW) {
                s.values.shift();
            }
        }
        this.samples++;
        return true;
    }

    protected clear(): void {
        this.series = [];
        this.samples = 0;
        this.hover = undefined;
        this.update();
    }

    protected get dark(): boolean {
        const bg = getComputedStyle(document.body).getPropertyValue('--theia-editor-background').trim() || '#000000';
        const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(bg);
        if (!m) {
            return true;
        }
        const [r, g, b] = [1, 2, 3].map(i => parseInt(m[i], 16));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
    }

    protected color(slot: number): string {
        return (this.dark ? SERIES_DARK : SERIES_LIGHT)[slot];
    }

    protected override onUpdateRequest(msg: Message): void {
        super.onUpdateRequest(msg);
        requestAnimationFrame(() => this.draw());
    }

    protected setCanvas = (c: HTMLCanvasElement | null) => { // eslint-disable-line no-null/no-null
        if (c && c !== this.canvas) {
            this.observer?.disconnect();
            this.observer = new ResizeObserver(() => this.draw());
            this.observer.observe(c.parentElement!);
        }
        this.canvas = c ?? undefined;
    };

    protected plotArea(width: number, height: number) {
        const right = this.series.length > 0 && this.series.length <= 4 ? 90 : 12;
        return { left: 56, right, top: 10, bottom: 22, w: Math.max(10, width - 56 - right), h: Math.max(10, height - 32) };
    }

    protected range(): { min: number, max: number } {
        let min = Infinity;
        let max = -Infinity;
        for (const s of this.series) {
            for (const v of s.values) {
                if (v !== undefined) {
                    min = Math.min(min, v);
                    max = Math.max(max, v);
                }
            }
        }
        if (!isFinite(min)) {
            return { min: 0, max: 1 };
        }
        if (min === max) {
            return { min: min - 1, max: max + 1 };
        }
        const pad = (max - min) * 0.05;
        return { min: min - pad, max: max + pad };
    }

    protected draw(): void {
        const c = this.canvas;
        if (!c || !c.parentElement) {
            return;
        }
        const ratio = window.devicePixelRatio || 1;
        const width = c.parentElement.clientWidth;
        const height = c.parentElement.clientHeight;
        if (c.width !== Math.round(width * ratio) || c.height !== Math.round(height * ratio)) {
            c.width = Math.round(width * ratio);
            c.height = Math.round(height * ratio);
            c.style.width = `${width}px`;
            c.style.height = `${height}px`;
        }
        const g = c.getContext('2d');
        if (!g) {
            return;
        }
        g.setTransform(ratio, 0, 0, ratio, 0, 0);
        g.clearRect(0, 0, width, height);
        const style = getComputedStyle(c);
        const ink = style.getPropertyValue('--theia-foreground').trim() || '#ccc';
        const muted = style.getPropertyValue('--theia-descriptionForeground').trim() || '#888';
        const grid = style.getPropertyValue('--theia-panel-border').trim() || '#333';
        const font = `11px ${style.fontFamily}`;
        const L = this.plotArea(width, height);
        const { min, max } = this.range();
        const n = this.series[0]?.values.length ?? 0;
        // The newest sample at the right edge; a window not yet full fills from the right.
        const xs = (i: number) => L.left + (n <= 1 ? L.w : L.w * (i + (WINDOW - n)) / (WINDOW - 1));
        const y = (v: number) => L.top + L.h - (v - min) / (max - min) * L.h;
        // The grid: five values, recessive.
        g.font = font;
        g.lineWidth = 1;
        g.textAlign = 'right';
        g.textBaseline = 'middle';
        for (const t of ticks(min, max, 5)) {
            const ty = Math.round(y(t)) + 0.5;
            g.strokeStyle = grid;
            g.beginPath();
            g.moveTo(L.left, ty);
            g.lineTo(L.left + L.w, ty);
            g.stroke();
            g.fillStyle = muted;
            g.fillText(format(t), L.left - 6, ty);
        }
        g.textAlign = 'left';
        g.textBaseline = 'alphabetic';
        g.fillStyle = muted;
        g.fillText(`the last ${Math.min(this.samples, WINDOW)} lines`, L.left, height - 6);
        // The lines, 2 px, each in its slot's colour.
        g.lineWidth = 2;
        g.lineJoin = 'round';
        for (const s of this.series) {
            g.strokeStyle = this.color(s.slot);
            g.beginPath();
            let drawing = false;
            s.values.forEach((v, i) => {
                if (v === undefined) {
                    drawing = false;
                    return;
                }
                if (drawing) {
                    g.lineTo(xs(i), y(v));
                } else {
                    g.moveTo(xs(i), y(v));
                    drawing = true;
                }
            });
            g.stroke();
        }
        // Direct labels at the right end, four values at most (the legend has them all).
        if (this.series.length <= 4) {
            const placed: number[] = [];
            for (const s of this.series) {
                const last = [...s.values].reverse().find(v => v !== undefined);
                if (last === undefined) {
                    continue;
                }
                let ly = y(last);
                while (placed.some(p => Math.abs(p - ly) < 13)) {
                    ly += 13;
                }
                placed.push(ly);
                g.fillStyle = this.color(s.slot);
                g.fillRect(L.left + L.w + 6, ly - 4, 8, 8);
                g.fillStyle = ink;
                g.textBaseline = 'middle';
                g.fillText(s.name, L.left + L.w + 18, ly);
            }
        }
        // The crosshair under the pointer, with a ring of the surface round each point.
        if (this.hover !== undefined && this.hover < n) {
            const hx = Math.round(xs(this.hover)) + 0.5;
            g.strokeStyle = muted;
            g.lineWidth = 1;
            g.beginPath();
            g.moveTo(hx, L.top);
            g.lineTo(hx, L.top + L.h);
            g.stroke();
            const surface = style.getPropertyValue('--theia-panel-background').trim() || '#000';
            for (const s of this.series) {
                const v = s.values[this.hover];
                if (v === undefined) {
                    continue;
                }
                g.fillStyle = surface;
                g.beginPath();
                g.arc(hx, y(v), 6, 0, Math.PI * 2);
                g.fill();
                g.fillStyle = this.color(s.slot);
                g.beginPath();
                g.arc(hx, y(v), 4, 0, Math.PI * 2);
                g.fill();
            }
        }
    }

    protected onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
        const c = this.canvas;
        const n = this.series[0]?.values.length ?? 0;
        if (!c || n === 0) {
            return;
        }
        const r = c.getBoundingClientRect();
        const L = this.plotArea(r.width, r.height);
        const at = Math.round((e.clientX - r.left - L.left) / L.w * (WINDOW - 1)) - (WINDOW - n);
        const hover = at >= 0 && at < n ? at : undefined;
        if (hover !== this.hover) {
            this.hover = hover;
            this.update();
        }
    };

    protected render(): React.ReactNode {
        const latest = (s: Series) => [...s.values].reverse().find(v => v !== undefined);
        const hovered = this.hover;
        return <div className='nf-plotter'>
            <div className='nf-plotter-bar'>
                <button className='theia-button secondary' onClick={() => { this.paused = !this.paused; this.update(); }}>
                    <i className={`codicon codicon-${this.paused ? 'debug-continue' : 'debug-pause'}`} /> {this.paused ? 'Go On' : 'Pause'}
                </button>
                <button className='theia-button secondary' onClick={() => this.clear()}><i className='codicon codicon-clear-all' /> Clear</button>
                <button className='theia-button secondary' onClick={() => { this.table = !this.table; this.update(); }}>
                    <i className={`codicon codicon-${this.table ? 'graph-line' : 'table'}`} /> {this.table ? 'Chart' : 'Table'}
                </button>
                <span className='nf-plotter-legend'>
                    {this.series.map(s => <span key={s.name} className='nf-legend-item'>
                        <i style={{ background: this.color(s.slot) }} />{s.name} <b>{format(hovered !== undefined ? s.values[hovered] : latest(s))}</b>
                    </span>)}
                </span>
                <span className='nf-plotter-state'>{!this.port ? 'Open the serial monitor: the plotter draws what it receives.'
                    : this.paused ? `Paused (${this.port}).` : this.series.length === 0 ? `Waiting for lines of numbers from ${this.port} (temp:21.5 hum:40, or 1 2 3).`
                        : this.running ? this.port : `${this.port}: the monitor is closed.`}</span>
            </div>
            {this.table
                ? <div className='nf-plotter-table'><table>
                    <thead><tr><th>line</th>{this.series.map(s => <th key={s.name}>{s.name}</th>)}</tr></thead>
                    <tbody>{Array.from({ length: Math.min(50, this.series[0]?.values.length ?? 0) }, (_, k) => {
                        const i = (this.series[0]?.values.length ?? 0) - 1 - k;
                        return <tr key={i}><td>{this.samples - k}</td>{this.series.map(s => <td key={s.name}>{format(s.values[i])}</td>)}</tr>;
                    })}</tbody>
                </table></div>
                : <div className='nf-plotter-canvas'>
                    <canvas ref={this.setCanvas} onMouseMove={this.onMove} onMouseLeave={() => { this.hover = undefined; this.update(); }} />
                </div>}
        </div>;
    }
}

/** Round values for the axis: 1, 2 or 5 times a power of ten apart. */
function ticks(min: number, max: number, count: number): number[] {
    const raw = (max - min) / count;
    const power = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map(m => m * power).find(s => s >= raw) ?? raw;
    const out: number[] = [];
    for (let t = Math.ceil(min / step) * step; t <= max + step * 1e-9; t += step) {
        out.push(Math.abs(t) < step * 1e-9 ? 0 : t);
    }
    return out;
}

function format(v: number | undefined): string {
    if (v === undefined) {
        return '';
    }
    const a = Math.abs(v);
    return a !== 0 && (a >= 1e6 || a < 1e-3) ? v.toExponential(2) : String(Math.round(v * 1000) / 1000);
}

@injectable()
export class NornForgePlotter implements CommandContribution {

    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(NornForgeRunner) protected readonly runner: NornForgeRunner;

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(NornForgeRunCommands.PLOTTER, { execute: () => this.open() });
    }

    async open(): Promise<void> {
        if (!this.runner.monitorPort) {
            await this.runner.toggleMonitor();          // the plotter draws what the monitor receives
        }
        const widget = await this.widgets.getOrCreateWidget<NornForgePlotterWidget>(NornForgePlotterWidget.ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'bottom', mode: 'split-right' });
        }
        await this.shell.activateWidget(widget.id);
    }
}
