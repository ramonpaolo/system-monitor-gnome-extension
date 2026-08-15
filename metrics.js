const CPU_FIELDS = ['user', 'nice', 'system', 'idle', 'iowait', 'irq', 'softirq', 'steal'];

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

export function calculateCpuUsage(previous, current) {
  if (!previous || !current || !CPU_FIELDS.every((field) => (
    isFiniteNumber(previous[field]) && isFiniteNumber(current[field])
  ))) {
    return null;
  }

  const previousTotal = CPU_FIELDS.reduce((total, field) => total + previous[field], 0);
  const currentTotal = CPU_FIELDS.reduce((total, field) => total + current[field], 0);
  const totalDelta = currentTotal - previousTotal;
  if (totalDelta <= 0) {
    return null;
  }

  const previousIdle = previous.idle + previous.iowait;
  const currentIdle = current.idle + current.iowait;
  const usage = ((totalDelta - (currentIdle - previousIdle)) / totalDelta) * 100;
  return Math.min(100, Math.max(0, Math.round(usage)));
}

export function parseProcStat(text) {
  if (typeof text !== 'string') {
    return null;
  }

  const firstLine = text.split(/\r?\n/, 1)[0];
  const match = /^cpu\s+(.+)$/.exec(firstLine);
  if (!match) {
    return null;
  }

  const values = match[1].trim().split(/\s+/);
  if (values.length < CPU_FIELDS.length) {
    return null;
  }

  const numbers = values.map(Number);
  if (!numbers.every(Number.isFinite)) {
    return null;
  }

  return Object.fromEntries(CPU_FIELDS.map((field, index) => [field, numbers[index]]));
}

export function parseMeminfo(text) {
  if (typeof text !== 'string') {
    return null;
  }

  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^(MemTotal|MemAvailable):\s*(\S+)\s+kB\s*$/.exec(line);
    if (match) {
      values[match[1]] = Number(match[2]);
    }
  }

  const totalKiB = values.MemTotal;
  const availableKiB = values.MemAvailable;
  if (!isFiniteNumber(totalKiB) || totalKiB <= 0
    || !isFiniteNumber(availableKiB) || availableKiB <= 0) {
    return null;
  }

  return { totalKiB, availableKiB };
}

export function calculateMemoryUsage(totalKiB, availableKiB) {
  if (!isFiniteNumber(totalKiB) || totalKiB <= 0
    || !isFiniteNumber(availableKiB) || availableKiB <= 0
    || availableKiB > totalKiB) {
    return null;
  }

  const usedKiB = totalKiB - availableKiB;
  const percent = Math.min(100, Math.max(0, Math.round((usedKiB / totalKiB) * 100)));
  return { usedKiB, percent };
}

export function selectTctlTemperature(records) {
  if (!Array.isArray(records)) {
    return null;
  }

  const temperatures = records
    .filter((record) => record && record.label === 'Tctl' && isFiniteNumber(record.millidegrees))
    .map((record) => record.millidegrees);
  if (temperatures.length === 0) {
    return null;
  }

  const millidegrees = Math.max(...temperatures);
  return Math.round((millidegrees / 1000) * 100) / 100;
}

export function parseNvidiaCsv(text) {
  if (typeof text !== 'string') {
    return null;
  }

  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  if (lines.length !== 1) {
    return null;
  }

  const fields = lines[0].split(',').map((field) => field.trim());
  if (fields.length !== 6 || fields[0] === '') {
    return null;
  }

  const numbers = fields.slice(1, 5).map((field) => field === '' ? NaN : Number(field));
  if (!numbers.every(Number.isFinite)) {
    return null;
  }

  const [usagePercent, temperatureC, memoryUsedMiB, memoryTotalMiB] = numbers;
  if (memoryUsedMiB < 0 || memoryTotalMiB <= 0 || memoryUsedMiB > memoryTotalMiB) {
    return null;
  }

  const powerValue = fields[5] === '' || fields[5] === 'N/A' ? NaN : Number(fields[5]);
  return {
    name: fields[0],
    usagePercent,
    temperatureC,
    memoryUsedMiB,
    memoryTotalMiB,
    vramPercent: Number(((memoryUsedMiB / memoryTotalMiB) * 100).toFixed(1)),
    powerDrawW: isFiniteNumber(powerValue) ? powerValue : null,
  };
}

export function formatPowerWatts(value) {
  return isFiniteNumber(value) ? `${Math.round(value)}W` : 'N/D';
}

export function formatVram(usedMiB, totalMiB) {
  if (!isFiniteNumber(usedMiB) || usedMiB < 0
    || !isFiniteNumber(totalMiB) || totalMiB <= 0 || usedMiB > totalMiB) {
    return 'N/D';
  }

  return `${(usedMiB / 1024).toFixed(1)}/${(totalMiB / 1024).toFixed(1)}GiB`;
}

export function classifyMetric(value, kind) {
  if (!isFiniteNumber(value) || (kind !== 'usage' && kind !== 'temperature')) {
    return 'unknown';
  }

  const warning = kind === 'temperature' ? 75 : 80;
  const critical = kind === 'temperature' ? 85 : 95;
  if (value >= critical) {
    return 'critical';
  }
  if (value >= warning) {
    return 'warning';
  }
  return 'normal';
}
