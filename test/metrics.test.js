import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import {
  calculateCpuUsage,
  parseProcStat,
  parseMeminfo,
  calculateMemoryUsage,
  selectTctlTemperature,
  parseNvidiaCsv,
  formatPowerWatts,
  formatVram,
  classifyMetric,
} from '../metrics.js';

const extensionSource = readFileSync(new URL('../extension.js', import.meta.url), 'utf8');
const stylesheetSource = readFileSync(new URL('../stylesheet.css', import.meta.url), 'utf8');

test('calcula CPU pela diferença entre amostras', () => {
  const previous = { user: 100, nice: 0, system: 100, idle: 800, iowait: 0, irq: 0, softirq: 0, steal: 0 };
  const current = { user: 130, nice: 0, system: 120, idle: 850, iowait: 0, irq: 0, softirq: 0, steal: 0 };
  assert.equal(calculateCpuUsage(previous, current), 50);
});

test('rejeita amostras de CPU incompletas ou malformadas', () => {
  assert.equal(parseProcStat('cpu 1 2 3 4 5 6 7\n'), null);
  assert.equal(parseProcStat('cpu 1 2 3 nope 5 6 7 8\n'), null);
  assert.equal(parseProcStat('cpu 1 2 3 4 5 6 7 8 nope\n'), null);
  assert.equal(parseProcStat('cpu0 1 2 3 4 5 6 7 8\n'), null);
  assert.equal(calculateCpuUsage(null, {}), null);
  assert.equal(calculateCpuUsage(
    { user: 1, nice: 0, system: 0, idle: 1, iowait: 0, irq: 0, softirq: 0, steal: 0 },
    { user: 1, nice: 0, system: 0, idle: 1, iowait: 0, irq: 0, softirq: 0, steal: 0 },
  ), null);
});

test('a primeira linha cpu de /proc/stat é convertida em campos', () => {
  assert.deepEqual(parseProcStat('cpu  10 2 8 80 1 0 0 0\ncpu0 1 0 1 8'), {
    user: 10, nice: 2, system: 8, idle: 80, iowait: 1, irq: 0, softirq: 0, steal: 0,
  });
});

test('RAM usa MemAvailable, não apenas MemFree', () => {
  const memory = parseMeminfo('MemTotal:       32768000 kB\nMemFree:          100000 kB\nMemAvailable:   8192000 kB\n');
  assert.deepEqual(memory, { totalKiB: 32768000, availableKiB: 8192000 });
  assert.deepEqual(calculateMemoryUsage(memory.totalKiB, memory.availableKiB), {
    usedKiB: 24576000,
    percent: 75,
  });
});

test('rejeita meminfo ausente ou inconsistente', () => {
  assert.equal(parseMeminfo('MemTotal: nope kB\nMemAvailable: 10 kB\n'), null);
  assert.equal(parseMeminfo('MemTotal: 100 kB\n'), null);
  assert.equal(calculateMemoryUsage(100, 101), null);
  assert.equal(calculateMemoryUsage(NaN, 10), null);
});

test('seleciona Tctl e ignora Tccd', () => {
  const records = [
    { label: 'Tccd1', millidegrees: 60750 },
    { label: 'Tctl', millidegrees: 56750 },
  ];
  assert.equal(selectTctlTemperature(records), 56.75);
  assert.equal(selectTctlTemperature(records.reverse()), 56.75);
});

test('ignora Tctl com temperatura inválida', () => {
  assert.equal(selectTctlTemperature([{ label: 'Tctl', millidegrees: 'bad' }]), null);
  assert.equal(selectTctlTemperature([{ label: 'Tccd1', millidegrees: 56750 }]), null);
});

test('interpreta potência na linha CSV da NVIDIA', () => {
  assert.deepEqual(parseNvidiaCsv(
    'NVIDIA GeForce RTX 4090, 11, 40, 18572, 24564, 42.97\n',
  ), {
    name: 'NVIDIA GeForce RTX 4090',
    usagePercent: 11,
    temperatureC: 40,
    memoryUsedMiB: 18572,
    memoryTotalMiB: 24564,
    vramPercent: 75.6,
    powerDrawW: 42.97,
  });
});

test('rejeita CSV da NVIDIA incompleto ou com números inválidos', () => {
  assert.equal(parseNvidiaCsv('NVIDIA, 11, 40, 18572\n'), null);
  assert.equal(parseNvidiaCsv('NVIDIA, 11, nope, 18572, 24564, 42\n'), null);
  assert.equal(parseNvidiaCsv('NVIDIA, 11, 40, 18572, 24564, 42, extra\n'), null);
  assert.equal(parseNvidiaCsv('NVIDIA, Infinity, 40, 18572, 24564, 42\n'), null);
});

test('mantém métricas GPU quando potência está indisponível', () => {
  const result = parseNvidiaCsv('NVIDIA, 11, 40, 1000, 2000, N/A\n');
  assert.equal(result.powerDrawW, null);
  assert.equal(result.usagePercent, 11);
  assert.equal(result.temperatureC, 40);
  assert.equal(result.vramPercent, 50);
});

test('trata potência vazia ou inválida como indisponível', () => {
  assert.equal(parseNvidiaCsv('NVIDIA, 11, 40, 1000, 2000,\n').powerDrawW, null);
  assert.equal(parseNvidiaCsv('NVIDIA, 11, 40, 1000, 2000, invalid\n').powerDrawW, null);
});

test('formata potência em watts inteiros', () => {
  assert.equal(formatPowerWatts(42.97), '43W');
  assert.equal(formatPowerWatts(0), '0W');
  assert.equal(formatPowerWatts(null), 'N/D');
  assert.equal(formatPowerWatts(Number.NaN), 'N/D');
});

test('dados inválidos viram null e não zero', () => {
  assert.equal(parseNvidiaCsv('broken output'), null);
  assert.equal(calculateMemoryUsage(0, 0), null);
});

test('formata VRAM em MiB como o nvidia-smi', () => {
  assert.equal(formatVram(23211, 24564), '23211/24564MiB');
  assert.equal(formatVram(18572, 24564), '18572/24564MiB');
});

test('formata VRAM e thresholds', () => {
  assert.equal(formatVram(23211, 24564), '23211/24564MiB');
  assert.equal(formatVram(NaN, 24564), 'N/D');
  assert.equal(formatVram(1, 0), 'N/D');
  assert.equal(formatVram(-1, 24564), 'N/D');
  assert.equal(classifyMetric(79, 'usage'), 'normal');
  assert.equal(classifyMetric(80, 'usage'), 'warning');
  assert.equal(classifyMetric(94, 'usage'), 'warning');
  assert.equal(classifyMetric(95, 'usage'), 'critical');
  assert.equal(classifyMetric(74, 'temperature'), 'normal');
  assert.equal(classifyMetric(75, 'temperature'), 'warning');
  assert.equal(classifyMetric(84, 'temperature'), 'warning');
  assert.equal(classifyMetric(85, 'temperature'), 'critical');
  assert.equal(classifyMetric(null, 'usage'), 'unknown');
  assert.equal(classifyMetric(undefined, 'usage'), 'unknown');
  assert.equal(classifyMetric(NaN, 'usage'), 'unknown');
});

test('instalador atualiza a extensão sem remover o diretório registrado pelo GNOME', () => {
  const repoPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const installer = fs.readFileSync(path.join(repoPath, 'install-extension.sh'), 'utf8');

  assert.match(installer, /gnome-extensions list/);
  assert.doesNotMatch(installer, /rm -rf -- "\$INSTALL_DIR"/);
});

test('mantém a ordem e o alinhamento vertical do painel', () => {
  const widgetBlock = extensionSource.match(
    /_createWidgets\(\) \{([\s\S]*?)\n\s+\}\n\n\s+_createMetricLabel/,
  );
  assert.ok(widgetBlock);

  const panelLabels = [...widgetBlock[1].matchAll(
    /this\._layout\.add_child\(this\._(\w+)Label\);/g,
  )].map(match => match[1]);
  assert.deepEqual(panelLabels, ['cpu', 'ram', 'gpu', 'vram']);
  const initialGpuLabel = widgetBlock[1].match(
    /this\._gpuLabel = this\._createMetricLabel\('([^']+)', 'gpu-group'\);/,
  );
  assert.ok(initialGpuLabel);
  assert.equal(initialGpuLabel[1], 'GPU N/D N/D N/D');
  assert.equal((widgetBlock[1].match(
    /new St\.Label\(\{ text: ' \| ', y_align: Clutter\.ActorAlign\.CENTER \}/g,
  ) ?? []).length, 3);
  assert.equal((extensionSource.match(/y_align: Clutter\.ActorAlign\.CENTER/g) ?? []).length, 5);
  assert.match(extensionSource, /import Clutter from 'gi:\/\/Clutter';/);
  assert.match(stylesheetSource, /\.metric-label \{[\s\S]*font-size: 1em;/);
});

test('mantém a ordem dos itens do menu e exibe potência da GPU', () => {
  const menuBlock = extensionSource.match(
    /this\._menuItems = \{([\s\S]*?)\n\s+\};/,
  );
  assert.ok(menuBlock);
  const menuKeys = [...menuBlock[1].matchAll(
    /^\s+(cpu|ram|gpu|vram|name|updatedAt):/gm,
  )].map(match => match[1]);
  assert.deepEqual(menuKeys, ['cpu', 'ram', 'gpu', 'vram', 'name', 'updatedAt']);

  const updateBlock = extensionSource.match(
    /_updateMenu\(snapshot\) \{([\s\S]*?)\n\s+\}\n\n\s+_formatMemory/,
  );
  assert.ok(updateBlock);
  const updatedKeys = [...updateBlock[1].matchAll(
    /this\._menuItems\.(cpu|ram|gpu|vram|name|updatedAt)\.label\.text/g,
  )].map(match => match[1]);
  assert.deepEqual(updatedKeys, ['cpu', 'ram', 'gpu', 'vram', 'name', 'updatedAt']);
  assert.match(extensionSource, /'--query-gpu=name,utilization\.gpu,temperature\.gpu,memory\.used,memory\.total,power\.draw',/);
  assert.match(extensionSource, /this\._gpuLabel\.text = `GPU \$\{this\._formatPercent\(snapshot\.gpu\)\} \$\{this\._formatTemperature\(snapshot\.gpuTemperature\)\} \$\{formatPowerWatts\(snapshot\.gpuPowerW\)\}`;/);
  assert.match(extensionSource, /GPU: \$\{this\._formatPercent\(snapshot\.gpu\)\} \/ \$\{this\._formatTemperature\(snapshot\.gpuTemperature\)\} \/ \$\{formatPowerWatts\(snapshot\.gpuPowerW\)\}/);
  assert.match(extensionSource, /formatPowerWatts\(snapshot\.gpuPowerW\)/);
  assert.match(extensionSource, /gpuPowerW: null/);
  assert.match(extensionSource, /snapshot\.gpuPowerW = gpu\.powerDrawW/);
});
