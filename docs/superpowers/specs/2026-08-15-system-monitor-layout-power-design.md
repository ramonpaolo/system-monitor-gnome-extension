# System Monitor Layout And GPU Power Design

## Goal

Refine the existing GNOME Shell system monitor indicator so related resources
are adjacent and NVIDIA GPU power draw is visible.

The panel order will be:

```text
CPU 18% 57°C | RAM 55% | GPU 11% 40°C 43W | VRAM 23211/24564MiB
```

The same resource order will be used in the click menu.

The GPU menu item uses the same power format:

```text
GPU: 11% / 40°C / 43W
```

## Scope

- Reorder the existing panel actors to CPU, RAM, GPU, VRAM.
- Reorder the menu items to CPU, RAM, GPU, VRAM, followed by GPU name and update time.
- Vertically center the panel layout, metric labels, and separators.
- Increase metric text from `0.9em` to `1.0em`.
- Query NVIDIA `power.draw` in the existing asynchronous `nvidia-smi` call.
- Display instantaneous GPU power as rounded integer watts in both panel and menu.
- Display `N/D` for unavailable power without hiding other GPU metrics.

No historical energy counter, power threshold, fan control, collection interval,
or sensor backend changes are included.

## Data Contract

The NVIDIA query becomes:

```text
nvidia-smi --query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw --format=csv,noheader,nounits
```

`parseNvidiaCsv()` will continue returning `null` for malformed required fields.
The returned object gains `powerDrawW`, which may be `null` only when the power
field is unavailable. Required identity, utilization, temperature, and memory
fields remain valid independently from the optional power field.

The snapshot gains `gpuPowerW`, and both renderers format it as `${rounded}W`.
The GPU label state continues to use only utilization and temperature thresholds.

## UI

`_createWidgets()` will add the existing labels in this order:

1. CPU
2. RAM
3. GPU
4. VRAM

`_createMenu()` will create and update the same order, with separators preserved.
No new widgets or preferences are needed.

The layout and each metric label use `Clutter.ActorAlign.CENTER` for vertical
alignment. The separator labels use the same vertical alignment. CSS changes
only the existing font size and alignment-related selectors; alert colors and
spacing remain unchanged unless required by the new order.

## Testing

Pure tests will cover:

- NVIDIA CSV parsing with a valid power field.
- Invalid or missing power values producing `powerDrawW: null` while preserving
  other GPU fields.
- Integer watt formatting for panel and menu output.
- Source-level regression checks for panel and menu order.

Validation will run `npm test`, `node --check extension.js`, metadata validation,
`git diff --check`, installation, `gnome-extensions info`, and direct comparison
against `nvidia-smi`.

## Acceptance Criteria

- Panel order is CPU, RAM, GPU, VRAM.
- Menu order is CPU, RAM, GPU, VRAM.
- Text is vertically centered and uses `1.0em` metric text.
- GPU power appears as integer watts in panel and menu.
- A missing power value displays `N/D` while other GPU values remain visible.
- Existing metric tests and new regression tests pass.
- Extension metadata is version `3` and remains compatible with GNOME Shell `50`.
