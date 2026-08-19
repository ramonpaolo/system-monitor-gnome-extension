/* extension.js
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {
    calculateCpuUsage,
    calculateMemoryUsage,
    classifyMetric,
    formatVram,
    formatPowerWatts,
    parseMeminfo,
    parseNvidiaCsv,
    parseProcStat,
    selectTctlTemperature,
} from './metrics.js';

const UPDATE_INTERVAL_SECONDS = 2;
const NVIDIA_TIMEOUT_MS = 1500;

const SystemInfoButton = GObject.registerClass(
    class SystemInfoButton extends PanelMenu.Button {
        _init() {
            super._init(0.0, _('System Information'), false);

            this._destroyed = false;
            this._collecting = false;
            this._timerId = 0;
            this._gpuProcess = null;
            this._gpuCancellable = null;
            this._gpuRun = null;
            this._previousCpuSample = null;
            this._snapshot = null;

            this._layout = new St.BoxLayout({
                style_class: 'system-info-layout',
                y_align: Clutter.ActorAlign.CENTER,
            });
            this.add_child(this._layout);
            this._createWidgets();
            this._createMenu();
        }

        start() {
            if (this._destroyed || this._timerId !== 0) {
                return;
            }

            this._collectAndRender();
            this._timerId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT,
                UPDATE_INTERVAL_SECONDS,
                () => {
                    if (this._destroyed) {
                        this._timerId = 0;
                        return GLib.SOURCE_REMOVE;
                    }

                    if (!this._collecting) {
                        this._collectAndRender();
                    }
                    return GLib.SOURCE_CONTINUE;
                },
            );
        }

        _createWidgets() {
            this._cpuLabel = this._createMetricLabel('CPU N/D N/D', 'cpu-group');
            this._gpuLabel = this._createMetricLabel('GPU N/D N/D N/D', 'gpu-group');
            this._ramLabel = this._createMetricLabel('RAM N/D', 'memory-group');
            this._vramLabel = this._createMetricLabel('VRAM N/D', 'memory-group');

            this._layout.add_child(this._cpuLabel);
            this._layout.add_child(new St.Label({ text: ' | ', y_align: Clutter.ActorAlign.CENTER }));
            this._layout.add_child(this._ramLabel);
            this._layout.add_child(new St.Label({ text: ' | ', y_align: Clutter.ActorAlign.CENTER }));
            this._layout.add_child(this._gpuLabel);
            this._layout.add_child(new St.Label({ text: ' | ', y_align: Clutter.ActorAlign.CENTER }));
            this._layout.add_child(this._vramLabel);
        }

        _createMetricLabel(text, group) {
            return new St.Label({
                text,
                style_class: `metric-label ${group}`,
                y_align: Clutter.ActorAlign.CENTER,
            });
        }

        _createMenu() {
            this._menuItems = {
                cpu: this._addMenuItem('CPU: N/D / N/D'),
                separatorCpuRam: this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem()),
                ram: this._addMenuItem('RAM: N/D / N/D'),
                separatorRamGpu: this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem()),
                gpu: this._addMenuItem('GPU: N/D / N/D / N/D'),
                separatorGpuVram: this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem()),
                vram: this._addMenuItem('VRAM: N/D / N/D'),
                name: this._addMenuItem('GPU: N/D'),
                updatedAt: this._addMenuItem('Atualizado: N/D'),
            };
        }

        _addMenuItem(text) {
            const item = new PopupMenu.PopupMenuItem(text);
            item.actor.reactive = false;
            item.actor.can_focus = false;
            this.menu.addMenuItem(item);
            return item;
        }

        _cancelGpuProcess(run, failure = null) {
            if (run === null) {
                return;
            }

            if (failure !== null && run.failure === null) {
                run.failure = failure;
            }
            if (run.terminationRequested) {
                if (run.terminationObserved || run.forceExitFailed) {
                    this._installGpuTerminationPoll(run);
                }
            } else {
                run.terminationRequested = true;
            }

            if (!run.cancellationRequested) {
                run.cancellationRequested = true;
                try {
                    run.cancellable.cancel();
                } catch (error) {
                    console.error('system-monitor: nvidia-smi cancellation failed', error);
                }
            }

            if (run.process === null || run.terminationObserved) {
                return;
            }

            try {
                run.process.force_exit();
            } catch (error) {
                run.forceExitFailed = true;
                run.failure ??= `nvidia-smi termination failed: ${error.message}`;
                console.error('system-monitor: nvidia-smi termination failed', error);
                this._installGpuTerminationPoll(run);
            }
        }

        _isGpuProcessTerminated(run) {
            return run.process === null
                || run.process.get_if_exited()
                || run.process.get_if_signaled();
        }

        _installGpuTerminationPoll(run) {
            if (run.process === null || run.terminationObserved
                || run.terminationPollId !== 0 || run.terminationPollUnavailable) {
                return;
            }

            try {
                run.terminationPollId = GLib.timeout_add(
                    GLib.PRIORITY_DEFAULT,
                    10,
                    () => {
                        try {
                            if (this._isGpuProcessTerminated(run)) {
                                run.terminationPollId = 0;
                                run.terminationObserved = true;
                                this._finishGpuRun(run);
                                return GLib.SOURCE_REMOVE;
                            }
                        } catch (error) {
                            run.terminationPollId = 0;
                            run.terminationPollUnavailable = true;
                            run.terminationUnavailable = true;
                            run.failure ??= `nvidia-smi termination state query failed: ${error.message}`;
                            this._settleGpuRun(run);
                            return GLib.SOURCE_REMOVE;
                        }
                        return GLib.SOURCE_CONTINUE;
                    },
                );
            } catch (error) {
                run.terminationPollUnavailable = true;
                run.terminationUnavailable = true;
                run.failure ??= `nvidia-smi termination poll setup failed: ${error.message}`;
            }
        }

        _watchGpuProcess(run) {
            try {
                run.process.wait_async(null, (source, result) => {
                    let waitCompleted = false;
                    try {
                        source.wait_finish(result);
                        waitCompleted = true;
                    } catch (error) {
                        run.failure ??= `nvidia-smi wait failed: ${error.message}`;
                        this._cancelGpuProcess(run);
                        this._installGpuTerminationPoll(run);
                    } finally {
                        run.terminationObserved = waitCompleted || this._isGpuProcessTerminated(run);
                        if (run.terminationUnavailable) {
                            this._settleGpuRun(run);
                        }
                        this._finishGpuRun(run);
                    }
                });
            } catch (error) {
                run.failure ??= `nvidia-smi wait setup failed: ${error.message}`;
                this._cancelGpuProcess(run);
                this._installGpuTerminationPoll(run);
                if (run.terminationUnavailable) {
                    this._settleGpuRun(run);
                }
            }
        }

        _settleGpuRun(run, failure = null) {
            if (run.settled) {
                return;
            }

            this._cancelGpuProcess(run, failure);
            run.communicationDone = true;
            run.terminationUnavailable = true;
            this._finishGpuRun(run);
        }

        _finishGpuRun(run) {
            if (!run.communicationDone
                || (!run.terminationObserved && !run.terminationUnavailable)) {
                return;
            }

            if (!run.settled) {
                run.settled = true;
                if (run.timeoutId !== 0) {
                    GLib.source_remove(run.timeoutId);
                    run.timeoutId = 0;
                }
                if (run.failure !== null) {
                    console.error(`system-monitor: ${run.failure}`);
                }
                run.resolve(run.result);
            }

            if (!run.terminationObserved) {
                return;
            }

            if (run.terminationPollId !== 0) {
                GLib.source_remove(run.terminationPollId);
                run.terminationPollId = 0;
            }
            if (this._gpuRun === run) {
                this._gpuRun = null;
                this._gpuProcess = null;
                this._gpuCancellable = null;
            }
        }

        async runNvidiaSmi() {
            if (this._gpuRun !== null) {
                if (this._isGpuProcessTerminated(this._gpuRun)) {
                    this._gpuRun.terminationObserved = true;
                    this._finishGpuRun(this._gpuRun);
                }
            }
            if (this._gpuRun !== null) {
                console.error('system-monitor: refusing overlapping nvidia-smi query');
                return null;
            }

            const args = [
                'nvidia-smi',
                '--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw',
                '--format=csv,noheader,nounits',
            ];
            const flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE;

            return new Promise(resolve => {
                const run = {
                    process: null,
                    cancellable: new Gio.Cancellable(),
                    timeoutId: 0,
                    terminationPollId: 0,
                    communicationDone: false,
                    terminationObserved: false,
                    terminationUnavailable: false,
                    terminationPollUnavailable: false,
                    terminationRequested: false,
                    cancellationRequested: false,
                    forceExitFailed: false,
                    failure: null,
                    result: null,
                    resolve,
                    settled: false,
                };
                this._gpuRun = run;

                try {
                    run.process = Gio.Subprocess.new(args, flags);
                    this._gpuProcess = run.process;
                    this._gpuCancellable = run.cancellable;
                    this._watchGpuProcess(run);
                    if (run.settled) {
                        return;
                    }

                    run.timeoutId = GLib.timeout_add(
                        GLib.PRIORITY_DEFAULT,
                        NVIDIA_TIMEOUT_MS,
                        () => {
                            if (!run.settled) {
                                run.timeoutId = 0;
                                this._cancelGpuProcess(
                                    run,
                                    `nvidia-smi timed out after ${NVIDIA_TIMEOUT_MS}ms`,
                                );
                                if (run.terminationUnavailable) {
                                    this._settleGpuRun(run);
                                }
                            }
                            return GLib.SOURCE_REMOVE;
                        },
                    );

                    try {
                        run.process.communicate_utf8_async(null, run.cancellable, (source, result) => {
                            try {
                                const [communicated, stdout, stderr] = source.communicate_utf8_finish(result);
                                const stderrDetails = typeof stderr === 'string' ? stderr.trim() : '';
                                if (!communicated) {
                                    run.failure ??= `nvidia-smi communication failed${stderrDetails ? `: ${stderrDetails}` : ''}`;
                                    this._cancelGpuProcess(run);
                                    if (run.terminationUnavailable) {
                                        this._settleGpuRun(run);
                                    }
                                } else if (!source.get_successful()) {
                                    run.failure ??= `nvidia-smi exited unsuccessfully${stderrDetails ? `: ${stderrDetails}` : ''}`;
                                    this._cancelGpuProcess(run);
                                    if (run.terminationUnavailable) {
                                        this._settleGpuRun(run);
                                    }
                                } else {
                                    run.result = parseNvidiaCsv(stdout);
                                    if (run.result === null) {
                                        const stdoutDetails = typeof stdout === 'string' ? stdout.trim() : '';
                                        run.failure ??= `nvidia-smi parsing failed${stdoutDetails ? `: ${stdoutDetails}` : ': empty output'}`;
                                        this._cancelGpuProcess(run);
                                        if (run.terminationUnavailable) {
                                            this._settleGpuRun(run);
                                        }
                                    }
                                }
                            } catch (error) {
                                run.failure ??= `nvidia-smi communication failed: ${error.message}`;
                                this._cancelGpuProcess(run);
                                if (run.terminationUnavailable) {
                                    this._settleGpuRun(run);
                                }
                            } finally {
                                run.communicationDone = true;
                                this._finishGpuRun(run);
                            }
                        });
                    } catch (error) {
                        run.communicationDone = true;
                        this._cancelGpuProcess(run, `nvidia-smi communication setup failed: ${error.message}`);
                        if (run.terminationUnavailable) {
                            this._settleGpuRun(run);
                        }
                        this._finishGpuRun(run);
                    }
                } catch (error) {
                    if (run.settled) {
                        return;
                    }
                    run.communicationDone = true;
                    if (run.process === null) {
                        run.failure = `nvidia-smi setup failed: ${error.message}`;
                        run.terminationObserved = true;
                    } else {
                        this._cancelGpuProcess(run, `nvidia-smi setup failed: ${error.message}`);
                        if (run.terminationUnavailable) {
                            this._settleGpuRun(run);
                        }
                    }
                    this._finishGpuRun(run);
                }
            });
        }

        _readLocalFile(path) {
            const [success, contents] = GLib.file_get_contents(path);
            if (!success) {
                throw new Error(`unable to read ${path}`);
            }

            if (typeof contents === 'string') {
                return contents;
            }
            return new TextDecoder().decode(contents);
        }

        _readCpuSample() {
            const sample = parseProcStat(this._readLocalFile('/proc/stat'));
            if (!sample) {
                throw new Error('invalid /proc/stat');
            }
            return sample;
        }

        _readMemory() {
            const parsed = parseMeminfo(this._readLocalFile('/proc/meminfo'));
            if (!parsed) {
                throw new Error('invalid /proc/meminfo');
            }

            const usage = calculateMemoryUsage(parsed.totalKiB, parsed.availableKiB);
            if (!usage) {
                throw new Error('invalid memory values');
            }

            return {
                totalKiB: parsed.totalKiB,
                usedKiB: usage.usedKiB,
                percent: usage.percent,
            };
        }

        _readCpuTemperature() {
            const hwmon = Gio.File.new_for_path('/sys/class/hwmon');
            const hwmonEnumerator = hwmon.enumerate_children(
                'standard::name',
                Gio.FileQueryInfoFlags.NONE,
                null,
            );
            let temperature = null;

            try {
                let info;
                while ((info = hwmonEnumerator.next_file(null)) !== null) {
                    const device = hwmon.get_child(info.get_name());
                    let deviceName;
                    try {
                        deviceName = this._readLocalFile(device.get_child('name').get_path()).trim();
                    } catch (error) {
                        console.error(`system-monitor: hwmon ${info.get_name()} name read failed: ${error.message}`, error);
                        continue;
                    }

                    if (deviceName !== 'k10temp') {
                        continue;
                    }

                    const records = [];
                    const sensorEnumerator = device.enumerate_children(
                        'standard::name',
                        Gio.FileQueryInfoFlags.NONE,
                        null,
                    );
                    try {
                        let sensorInfo;
                        while ((sensorInfo = sensorEnumerator.next_file(null)) !== null) {
                            const labelMatch = /^temp(\d+)_label$/.exec(sensorInfo.get_name());
                            if (!labelMatch) {
                                continue;
                            }

                            try {
                                const index = labelMatch[1];
                                const label = this._readLocalFile(
                                    device.get_child(`temp${index}_label`).get_path(),
                                ).trim();
                                const millidegrees = Number(this._readLocalFile(
                                    device.get_child(`temp${index}_input`).get_path(),
                                ).trim());
                                if (Number.isFinite(millidegrees)) {
                                    records.push({ label, millidegrees });
                                }
                            } catch (error) {
                                console.error(`system-monitor: k10temp ${sensorInfo.get_name()} read failed: ${error.message}`, error);
                            }
                        }
                    } finally {
                        sensorEnumerator.close(null);
                    }

                    temperature = selectTctlTemperature(records);
                    break;
                }
            } finally {
                hwmonEnumerator.close(null);
            }

            if (temperature === null) {
                throw new Error('k10temp Tctl unavailable');
            }
            return temperature;
        }

        async collectSnapshot() {
            const snapshot = {
                cpu: null,
                cpuTemperature: null,
                gpu: null,
                gpuTemperature: null,
                gpuPowerW: null,
                ram: null,
                vram: null,
                gpuName: null,
                updatedAt: null,
                ramUsedKiB: null,
                ramTotalKiB: null,
                vramUsedMiB: null,
                vramTotalMiB: null,
            };

            try {
                const currentCpuSample = this._readCpuSample();
                snapshot.cpu = calculateCpuUsage(this._previousCpuSample, currentCpuSample);
                this._previousCpuSample = currentCpuSample;
                if (snapshot.cpu === null) {
                    console.error('system-monitor: CPU usage unavailable for the first sample');
                }
            } catch (error) {
                console.error(`system-monitor: /proc/stat collection failed: ${error.message}`, error);
            }

            try {
                snapshot.cpuTemperature = this._readCpuTemperature();
            } catch (error) {
                console.error(`system-monitor: k10temp collection failed: ${error.message}`, error);
            }

            try {
                const memory = this._readMemory();
                snapshot.ram = memory.percent;
                snapshot.ramUsedKiB = memory.usedKiB;
                snapshot.ramTotalKiB = memory.totalKiB;
            } catch (error) {
                console.error(`system-monitor: /proc/meminfo collection failed: ${error.message}`, error);
            }

            const gpu = await this.runNvidiaSmi();
            if (gpu === null) {
                console.error('system-monitor: nvidia-smi collection failed');
            } else {
                snapshot.gpu = gpu.usagePercent;
                snapshot.gpuTemperature = gpu.temperatureC;
                snapshot.gpuPowerW = gpu.powerDrawW;
                snapshot.vram = gpu.vramPercent;
                snapshot.gpuName = gpu.name;
                snapshot.vramUsedMiB = gpu.memoryUsedMiB;
                snapshot.vramTotalMiB = gpu.memoryTotalMiB;
            }

            const hasValidMetric = [
                snapshot.cpu,
                snapshot.cpuTemperature,
                snapshot.gpu,
                snapshot.gpuTemperature,
                snapshot.ram,
                snapshot.vram,
            ].some(value => typeof value === 'number' && Number.isFinite(value));
            if (hasValidMetric) {
                snapshot.updatedAt = Date.now();
            }
            return snapshot;
        }

        async _collectAndRender() {
            if (this._destroyed || this._collecting) {
                return;
            }

            this._collecting = true;
            try {
                const snapshot = await this.collectSnapshot();
                if (!this._destroyed) {
                    this._snapshot = snapshot;
                    this._renderSnapshot(snapshot);
                }
            } catch (error) {
                console.error('system-monitor: snapshot collection failed', error);
            } finally {
                this._collecting = false;
            }
        }

        _renderSnapshot(snapshot) {
            this._cpuLabel.text = `CPU ${this._formatPercent(snapshot.cpu)} ${this._formatTemperature(snapshot.cpuTemperature)}`;
            this._gpuLabel.text = `GPU ${this._formatPercent(snapshot.gpu)} ${this._formatTemperature(snapshot.gpuTemperature)} ${formatPowerWatts(snapshot.gpuPowerW)}`;
            this._ramLabel.text = `RAM ${this._formatPercent(snapshot.ram)}`;
            this._vramLabel.text = `VRAM ${formatVram(snapshot.vramUsedMiB, snapshot.vramTotalMiB)}`;

            this._setMetricState(this._cpuLabel, [
                classifyMetric(snapshot.cpu, 'usage'),
                classifyMetric(snapshot.cpuTemperature, 'temperature'),
            ]);
            this._setMetricState(this._gpuLabel, [
                classifyMetric(snapshot.gpu, 'usage'),
                classifyMetric(snapshot.gpuTemperature, 'temperature'),
            ]);
            this._setMetricState(this._ramLabel, [classifyMetric(snapshot.ram, 'usage')]);
            this._setMetricState(this._vramLabel, [classifyMetric(snapshot.vram, 'usage')]);
            this._updateMenu(snapshot);
        }

        _formatPercent(value) {
            return value === null ? 'N/D' : `${value}%`;
        }

        _formatTemperature(value) {
            return value === null ? 'N/D' : `${value}°C`;
        }

        _setMetricState(label, states) {
            label.remove_style_class_name('metric-warning');
            label.remove_style_class_name('metric-critical');
            label.remove_style_class_name('metric-unknown');

            if (states.includes('critical')) {
                label.add_style_class_name('metric-critical');
            } else if (states.includes('warning')) {
                label.add_style_class_name('metric-warning');
            }

            if (states.includes('unknown')) {
                label.add_style_class_name('metric-unknown');
            }
        }

        _updateMenu(snapshot) {
            this._menuItems.cpu.label.text = `CPU: ${this._formatPercent(snapshot.cpu)} / ${this._formatTemperature(snapshot.cpuTemperature)}`;
            this._menuItems.ram.label.text = `RAM: ${this._formatMemory(snapshot.ramUsedKiB)} / ${this._formatMemory(snapshot.ramTotalKiB)} (${this._formatPercent(snapshot.ram)})`;
            this._menuItems.gpu.label.text = `GPU: ${this._formatPercent(snapshot.gpu)} / ${this._formatTemperature(snapshot.gpuTemperature)} / ${formatPowerWatts(snapshot.gpuPowerW)}`;
            this._menuItems.vram.label.text = `VRAM: ${formatVram(snapshot.vramUsedMiB, snapshot.vramTotalMiB)} (${this._formatPercent(snapshot.vram)})`;
            this._menuItems.name.label.text = `GPU: ${snapshot.gpuName ?? 'N/D'}`;
            this._menuItems.updatedAt.label.text = `Atualizado: ${this._formatUpdatedAt(snapshot.updatedAt)}`;
        }

        _formatMemory(kib) {
            return kib === null ? 'N/D' : `${(kib / 1024 / 1024).toFixed(1)}GiB`;
        }

        _formatUpdatedAt(timestamp) {
            if (timestamp === null) {
                return 'N/D';
            }

            return new Date(timestamp).toLocaleTimeString('en-GB', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
            });
        }

        destroy() {
            this._destroyed = true;
            if (this._timerId !== 0) {
                GLib.source_remove(this._timerId);
                this._timerId = 0;
            }
            this._cancelGpuProcess(this._gpuRun);
            if (this._gpuRun !== null && this._gpuRun.terminationUnavailable) {
                this._settleGpuRun(this._gpuRun);
            }

            this._collecting = false;
            this._previousCpuSample = null;
            this._snapshot = null;
            this._menuItems = null;
            this._cpuLabel = null;
            this._gpuLabel = null;
            this._ramLabel = null;
            this._vramLabel = null;
            this._layout = null;
            super.destroy();
        }
    });

export default class SystemInfoExtension extends Extension {
    enable() {
        this._systemInfoButton = new SystemInfoButton();
        Main.panel.addToStatusArea('system-info', this._systemInfoButton, 0, 'right');
        this._systemInfoButton.start();
    }

    disable() {
        if (this._systemInfoButton) {
            this._systemInfoButton.destroy();
            this._systemInfoButton = null;
        }
    }
}
