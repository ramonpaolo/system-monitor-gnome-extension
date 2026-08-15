import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCpuUsage,
  parseProcStat,
  parseMeminfo,
  calculateMemoryUsage,
  selectTctlTemperature,
  parseNvidiaCsv,
  formatVram,
  classifyMetric,
} from '../metrics.js';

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

test('interpreta a linha CSV do nvidia-smi', () => {
  assert.deepEqual(parseNvidiaCsv('NVIDIA GeForce RTX 4090, 11, 40, 18572, 24564\n'), {
    name: 'NVIDIA GeForce RTX 4090',
    usagePercent: 11,
    temperatureC: 40,
    memoryUsedMiB: 18572,
    memoryTotalMiB: 24564,
    vramPercent: 75.6,
  });
});

test('rejeita CSV da NVIDIA incompleto ou com números inválidos', () => {
  assert.equal(parseNvidiaCsv('NVIDIA, 11, 40, 18572\n'), null);
  assert.equal(parseNvidiaCsv('NVIDIA, 11, nope, 18572, 24564\n'), null);
  assert.equal(parseNvidiaCsv('NVIDIA, 11, 40, 18572, 24564, extra\n'), null);
  assert.equal(parseNvidiaCsv('NVIDIA, Infinity, 40, 18572, 24564\n'), null);
});

test('dados inválidos viram null e não zero', () => {
  assert.equal(parseNvidiaCsv('broken output'), null);
  assert.equal(calculateMemoryUsage(0, 0), null);
});

test('formata VRAM e thresholds', () => {
  assert.equal(formatVram(18572, 24564), '18.1/24.0GiB');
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
