# System Monitor GNOME Extension Design

## Goal

Update the existing `system-monitor@system-monitor.com` GNOME Shell extension
for this Ubuntu GNOME 50.1 workstation. The extension must show six metrics in
the top panel:

- CPU usage and CPU temperature
- GPU usage and GPU temperature
- RAM usage
- VRAM usage

The target hardware is an AMD Ryzen processor exposed through `k10temp` and an
NVIDIA GeForce RTX 4090 exposed through `nvidia-smi`. The extension is not
required to support other GPU vendors in this iteration.

## User Experience

The indicator is placed in the right side of the GNOME top panel and uses one
compact visual group:

```text
CPU 18% 57°C  |  GPU 11% 40°C  |  RAM 55%  |  VRAM 18.1/24.0GiB
```

The displayed labels are grouped by resource rather than rendered as six
separate pills. CPU and GPU each show load followed by temperature. RAM shows
the percentage used. VRAM shows used memory and total memory.

The indicator follows the GNOME theme. High values use an unobtrusive amber
color and critical values use red. There are no automatic notifications or
graphs in this version.

Clicking the indicator opens a concise menu containing:

- The same current values with units
- CPU and GPU model names when available
- RAM and VRAM used/total values
- The time of the last successful update
- A clear `N/D` state for unavailable metrics

## Architecture

The repository remains versioned at:

```text
~/custom-workspace/system-monitor-gnome-extension
```

The installed extension directory remains an installation artifact at:

```text
~/.local/share/gnome-shell/extensions/system-monitor@system-monitor.com
```

The extension will be split into two focused units:

- `metrics.js`: pure parsing and calculation helpers for CPU, RAM, VRAM,
  temperatures, formatting, and threshold classification.
- `extension.js`: GNOME Shell integration, asynchronous collection scheduling,
  panel widgets, menu rendering, and lifecycle management.

The existing CSS will be revised for compact grouped labels, theme-compatible
colors, and the amber/red alert states.

## Collection Flow

Every two seconds the extension starts one collection cycle. A cycle reads:

1. `/proc/stat` to calculate aggregate CPU load from the delta since the last
   sample.
2. `/proc/meminfo` to calculate RAM used as `MemTotal - MemAvailable`.
3. `/sys/class/hwmon/*/name` to locate the `k10temp` device dynamically, then
   its `temp*_label` and `temp*_input` files to select the `Tctl` temperature.
4. One asynchronous `nvidia-smi` command requesting GPU name, utilization,
   temperature, memory used, and memory total in CSV format.

Only one NVIDIA query may be active at a time. If a cycle is still running when
the next timer fires, the new cycle is skipped. The resulting snapshot is
immutable and is consumed by both the panel and the open menu.

The timer is initialized after the first update and uses a two-second period.
The extension must cancel the timer, terminate any pending child process, and
destroy the panel/menu actors during `disable()`.

## Failure Handling

Sensor failures are isolated by metric. A failed or malformed source produces
`N/D`, not `0`, so the UI never claims a false zero reading.

- If `nvidia-smi` is missing, times out, exits unsuccessfully, or returns
  malformed data, GPU usage, GPU temperature, and VRAM show `N/D`.
- If `k10temp` or the `Tctl` input is unavailable, CPU temperature shows `N/D`.
- If `/proc/stat` or `/proc/meminfo` cannot be parsed, only the affected CPU or
  RAM metric shows `N/D`.
- A failed cycle preserves the last valid values for unaffected metrics.
- The menu identifies unavailable sensors without throwing an exception into
  GNOME Shell.

The extension must avoid synchronous external commands in the update path,
because blocking GNOME Shell can freeze the desktop. Errors are logged with a
source-specific message suitable for `journalctl` debugging.

## Thresholds

Thresholds are fixed for this machine and are visual-only:

- CPU/GPU usage: normal below 80%, amber from 80% through 94%, critical at
  95% or above.
- CPU/GPU temperature: normal below 75°C, amber from 75°C through 84°C,
  critical at 85°C or above.
- RAM/VRAM usage: normal below 80%, amber from 80% through 94%, critical at
  95% or above.

`N/D` has no alert color.

## Testing And Acceptance

Pure helpers must be testable without starting GNOME Shell. Tests cover:

- CPU delta calculation, including the first sample and zero deltas
- `/proc/meminfo` parsing and RAM percentage calculation
- `k10temp` label/input selection
- NVIDIA CSV parsing, including decimal memory values and malformed rows
- `N/D` formatting and threshold classification
- VRAM used/total formatting

Manual acceptance on GNOME 50.1 must verify:

1. The extension enables without an `OUT OF DATE` state.
2. All six current metrics appear in the top panel.
3. Values change after multiple two-second cycles.
4. CPU temperature matches the `k10temp` `Tctl` reading.
5. GPU usage, temperature, and VRAM match one direct `nvidia-smi` query.
6. Clicking opens the summary menu with model, totals, and update time.
7. Alert colors appear at simulated threshold values.
8. Disabling and re-enabling leaves no duplicate panel indicators or child
   processes.
9. The extension remains usable when `nvidia-smi` is temporarily unavailable.

## Out Of Scope

- AMD GPU telemetry
- User-configurable metrics or thresholds
- Historical charts
- Notifications
- Network, disk, fan, or battery sensors
- Packaging for distribution
- Automatic modification of system packages
