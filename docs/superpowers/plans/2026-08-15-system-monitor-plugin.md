# System Monitor Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Atualizar a extensão `system-monitor@system-monitor.com` para GNOME 50.1, exibindo uso/temperatura de CPU e GPU, uso de RAM e uso de VRAM com atualização assíncrona a cada dois segundos.

**Architecture:** Manter `extension.js` como integração GNOME Shell e mover parsing/cálculos puros para `metrics.js`, que será testado sem iniciar o Shell. A extensão fará leituras locais e uma única consulta assíncrona do `nvidia-smi` por ciclo, renderizando um snapshot comum no painel e no menu.

**Tech Stack:** GJS/ES modules, GNOME Shell 50, `GLib`, `Gio`, `St`, `PanelMenu`, `PopupMenu`, Node.js built-in `node:test` para os parsers, CSS do GNOME Shell.

## Global Constraints

- O alvo desta iteração é Ubuntu GNOME 50.1 nesta máquina.
- O hardware esperado é CPU AMD exposta por `k10temp` e GPU NVIDIA exposta por `nvidia-smi`.
- As seis métricas visíveis são uso/temperatura da CPU, uso/temperatura da GPU, uso de RAM e uso de VRAM.
- A atualização ocorre a cada 2 segundos.
- A consulta externa não pode bloquear o GNOME Shell; nunca usar `spawn_command_line_sync` para telemetria.
- Falhas devem renderizar `N/D`, nunca `0` como valor substituto.
- Uso de CPU/GPU/RAM/VRAM: âmbar de 80% a 94%, vermelho a partir de 95%.
- Temperatura: âmbar de 75°C a 84°C, vermelho a partir de 85°C.
- O código-fonte fica em `~/custom-workspace/system-monitor-gnome-extension`.
- A instalação fica em `~/.local/share/gnome-shell/extensions/system-monitor@system-monitor.com`.
- Não adicionar dependências de runtime ou pacotes de terceiros.

---

## File Map

- Create: `metrics.js` - funções puras para parsing, cálculos, formatação e níveis de alerta.
- Create: `test/metrics.test.js` - testes determinísticos dos contratos de `metrics.js`.
- Create: `package.json` - apenas o script local `npm test` usando o test runner nativo do Node.
- Modify: `extension.js` - coleta assíncrona, ciclo de atualização, painel, menu e lifecycle GNOME.
- Modify: `stylesheet.css` - layout compacto, estados normal/âmbar/crítico e menu.
- Modify: `metadata.json` - declarar suporte ao GNOME 50.
- Modify: `install-extension.sh` - instalar somente os arquivos da extensão, sem matar o GNOME Shell.
- Modify: `README.md` - documentar métricas, requisitos, instalação e validação no Wayland.

## Task 1: Criar O Contrato Testável Dos Parsers

**Files:**
- Create: `package.json`
- Create: `test/metrics.test.js`
- Create: `metrics.js` (arquivo inicial com exports mínimos para permitir a primeira execução do teste)

**Interfaces:**
- Produces `calculateCpuUsage(previous, current) -> number | null`, com `previous` e `current` no formato `{ user, nice, system, idle, iowait, irq, softirq, steal }`.
- Produces `parseProcStat(text) -> object | null` para a primeira linha `cpu` de `/proc/stat`.
- Produces `parseMeminfo(text) -> object | null`, contendo `totalKiB` e `availableKiB`.
- Produces `calculateMemoryUsage(totalKiB, availableKiB) -> { usedKiB, percent } | null`.
- Produces `selectTctlTemperature(records) -> number | null`, com registros `{ label, millidegrees }`.
- Produces `parseNvidiaCsv(text) -> object | null`, contendo `name`, `usagePercent`, `temperatureC`, `memoryUsedMiB`, `memoryTotalMiB` e `vramPercent`.
- Produces `formatVram(usedMiB, totalMiB) -> string` e `classifyMetric(value, kind) -> 'normal' | 'warning' | 'critical' | 'unknown'`.

- [ ] **Step 1: Criar o runner de testes mínimo**

Adicionar `package.json` sem dependências externas:

```json
{
  "name": "system-monitor-gnome-extension",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test"
  }
}
```

- [ ] **Step 2: Escrever testes de contrato que inicialmente falham**

Criar `test/metrics.test.js` com casos para CPU, RAM, k10temp, NVIDIA, VRAM e thresholds:

```js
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

test('a primeira linha cpu de /proc/stat é convertida em campos', () => {
  assert.deepEqual(parseProcStat('cpu  10 2 8 80 1 0 0 0\ncpu0 1 0 1 8'), {
    user: 10, nice: 2, system: 8, idle: 80, iowait: 1, irq: 0, softirq: 0, steal: 0,
  });
});

test('RAM usa MemAvailable, não apenas MemFree', () => {
  const memory = parseMeminfo('MemTotal:       32768000 kB\nMemFree:          100000 kB\nMemAvailable:   8192000 kB\n');
  assert.deepEqual(calculateMemoryUsage(memory.totalKiB, memory.availableKiB), {
    usedKiB: 24576000,
    percent: 75,
  });
});

test('seleciona Tctl e ignora Tccd', () => {
  assert.equal(selectTctlTemperature([
    { label: 'Tccd1', millidegrees: 60750 },
    { label: 'Tctl', millidegrees: 56750 },
  ]), 56.75);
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

test('dados inválidos viram null e não zero', () => {
  assert.equal(parseNvidiaCsv('broken output'), null);
  assert.equal(calculateMemoryUsage(0, 0), null);
});

test('formata VRAM e thresholds', () => {
  assert.equal(formatVram(18572, 24564), '18.1/24.0GiB');
  assert.equal(classifyMetric(79, 'usage'), 'normal');
  assert.equal(classifyMetric(80, 'usage'), 'warning');
  assert.equal(classifyMetric(95, 'usage'), 'critical');
  assert.equal(classifyMetric(75, 'temperature'), 'warning');
  assert.equal(classifyMetric(null, 'usage'), 'unknown');
});
```

- [ ] **Step 3: Executar os testes para confirmar a falha esperada**

Run: `npm test`

Expected: FAIL porque os exports de `metrics.js` ainda não estão implementados. Nenhum teste deve ser pulado.

- [ ] **Step 4: Commitar somente o harness e os testes**

```bash
git add package.json test/metrics.test.js metrics.js
git commit -m "test: define system monitor metric contracts"
```

## Task 2: Implementar Parsing E Cálculos Puros

**Files:**
- Modify: `metrics.js`
- Test: `test/metrics.test.js`

**Interfaces:**
- Consumes os contratos definidos na Task 1.
- Produces funções sem imports de `gi://`, `resource://` ou APIs do GNOME, permitindo execução pelo Node.

- [ ] **Step 1: Implementar parsing de CPU e cálculo delta**

Implementar `parseProcStat(text)` aceitando somente uma linha que comece com `cpu` seguida de pelo menos oito números. Implementar `calculateCpuUsage(previous, current)` somando todos os campos para o total e `idle + iowait` para o idle; retornar `null` quando faltar uma amostra ou o delta total for zero; arredondar para inteiro e limitar entre 0 e 100.

- [ ] **Step 2: Executar os testes de CPU**

Run: `node --test test/metrics.test.js --test-name-pattern="CPU|cpu"`

Expected: PASS nos testes de parsing e cálculo de CPU.

- [ ] **Step 3: Implementar parsing e cálculo de RAM**

Implementar `parseMeminfo(text)` buscando `MemTotal` e `MemAvailable` em KiB. Implementar `calculateMemoryUsage(totalKiB, availableKiB)` com `usedKiB = totalKiB - availableKiB`, percentual arredondado para inteiro e limites válidos; retornar `null` se os valores não forem positivos ou se available exceder total.

- [ ] **Step 4: Implementar seleção do sensor Tctl**

Implementar `selectTctlTemperature(records)` filtrando exatamente `label === 'Tctl'`, validando miligraus finitos e convertendo para graus Celsius com duas casas decimais. A ordem dos registros não pode alterar o resultado.

- [ ] **Step 5: Implementar parser da NVIDIA e formatação**

Implementar `parseNvidiaCsv(text)` aceitando uma única linha CSV com os cinco campos pedidos por:

```text
name, utilization.gpu, temperature.gpu, memory.used, memory.total
```

Remover espaços ao redor dos campos, validar números finitos, rejeitar linhas com quantidade diferente de cinco campos e retornar `null` para saída incompleta. Calcular `vramPercent` com uma casa decimal. Implementar `formatVram()` convertendo MiB para GiB binário com divisor `1024`, exibindo uma casa decimal e o sufixo `GiB`; retornar `N/D` quando qualquer valor for inválido.

- [ ] **Step 6: Implementar classificação dos estados visuais**

Implementar `classifyMetric(value, kind)` com os thresholds fixos da especificação: uso warning 80/critical 95, temperatura warning 75/critical 85; retornar `unknown` para `null`, `undefined` ou NaN.

- [ ] **Step 7: Executar todos os testes puros**

Run: `npm test`

Expected: PASS em todos os testes, sem warnings de módulo e sem dependências externas.

- [ ] **Step 8: Commitar os parsers**

```bash
git add metrics.js test/metrics.test.js
git commit -m "feat: add system metric parsers"
```

## Task 3: Integrar Coleta Assíncrona E UI GNOME

**Files:**
- Modify: `extension.js`

**Interfaces:**
- Consumes `metrics.js` via import relativo.
- Produces um snapshot com `{ cpu, cpuTemperature, gpu, gpuTemperature, ram, vram, gpuName, updatedAt }`, em que cada métrica é numérica ou `null`.
- Produces `runNvidiaSmi() -> Promise<object | null>` e `collectSnapshot() -> Promise<object>` como métodos internos da instância.

- [ ] **Step 1: Substituir consultas síncronas por uma função assíncrona da NVIDIA**

Importar `Gio` e criar `runNvidiaSmi()` usando `Gio.Subprocess.new()` com argumentos separados, sem shell intermediário:

```js
const args = [
  'nvidia-smi',
  '--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total',
  '--format=csv,noheader,nounits',
];
const flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE;
this._gpuProcess = Gio.Subprocess.new(args, flags);
```

Usar `communicate_utf8_async()` e `communicate_utf8_finish()`, validar `get_successful()`, passar stdout para `parseNvidiaCsv()` e limpar `this._gpuProcess` em sucesso, erro, timeout ou cancelamento. Implementar timeout de 1500 ms com um source GLib que chama `force_exit()`; remover o source ao finalizar.

- [ ] **Step 2: Implementar leitura local dos sensores**

Criar métodos privados para ler `/proc/stat`, `/proc/meminfo` e o diretório `/sys/class/hwmon`. Usar `GLib.file_get_contents()` somente para arquivos locais pequenos. Enumerar `/sys/class/hwmon` com `Gio.File.enumerate_children()`, localizar o diretório cujo `name` seja `k10temp`, ler pares `temp*_label`/`temp*_input` e passar os registros para `selectTctlTemperature()`.

- [ ] **Step 3: Implementar `collectSnapshot()` com isolamento por métrica**

Calcular CPU com `this._previousCpuSample`, RAM e CPU temperature independentemente. Aguardar `runNvidiaSmi()` para preencher GPU e VRAM. Em cada falha, registrar `console.error()` com a fonte e deixar somente os campos afetados como `null`; nunca converter falha em zero. Atualizar `updatedAt` somente quando o ciclo produzir um snapshot coerente.

- [ ] **Step 4: Criar o indicador agrupado do painel**

Manter um único `PanelMenu.Button` registrado via `Main.panel.addToStatusArea('system-info', button, 0, 'right')`. Criar quatro labels agrupadas em `St.BoxLayout`: CPU, GPU, RAM e VRAM. Atualizar os textos para o formato compacto `CPU 18% 57°C | GPU 11% 40°C | RAM 55% | VRAM 18.1/24.0GiB`, usando `N/D` quando apropriado.

- [ ] **Step 5: Criar o menu resumido**

Adicionar itens não interativos ao menu do botão com `PopupMenu.PopupMenuItem` e separadores. O menu deve mostrar CPU/GPU, uso/temperatura, RAM/VRAM usado/total, nome da GPU e `Atualizado: HH:MM:SS`. Regenerar ou atualizar os itens a partir do mesmo snapshot usado pelo painel; não executar uma segunda coleta ao clicar.

- [ ] **Step 6: Adicionar timer e lifecycle seguro**

Executar uma coleta imediatamente em `enable()`, depois usar `GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, callback)`. Se `this._collecting` estiver true, o callback retorna `GLib.SOURCE_CONTINUE` sem iniciar outra consulta. Em `disable()`, remover o source do timer, forçar a saída de qualquer subprocesso, destruir o botão e zerar referências.

- [ ] **Step 7: Aplicar estados de alerta**

Após cada snapshot, aplicar as classes CSS `metric-warning` ou `metric-critical` ao label correspondente, removendo a classe anterior antes de adicionar a nova. Usar `classifyMetric()` para uso, temperatura e percentual de VRAM; `N/D` recebe `metric-unknown`.

- [ ] **Step 8: Fazer uma verificação sintática da extensão**

Run: `gjs --check extension.js`

Expected: saída sem erro de sintaxe. Se a versão local do GJS não aceitar `--check`, executar `gjs -m -c "import('./extension.js')"` dentro de uma sessão GNOME adequada e registrar o erro específico, sem afirmar que a verificação passou.

- [ ] **Step 9: Commitar a integração GNOME**

```bash
git add extension.js
git commit -m "feat: add asynchronous GNOME system monitor"
```

## Task 4: Atualizar Aparência, Metadata E Documentação

**Files:**
- Modify: `stylesheet.css`
- Modify: `metadata.json`
- Modify: `README.md`

**Interfaces:**
- Consumes as classes emitidas pela Task 3: `system-info-layout`, `metric-label`, `metric-warning`, `metric-critical`, `metric-unknown`, `cpu-group`, `gpu-group`, `memory-group`.

- [ ] **Step 1: Atualizar metadata para GNOME 50**

Alterar `metadata.json` para declarar somente `"shell-version": ["50"]`, mantendo UUID `system-monitor@system-monitor.com` e versão inteira incrementada para `2`.

- [ ] **Step 2: Criar CSS compacto e compatível com o tema**

Substituir os backgrounds coloridos permanentes por espaçamento e padding discretos. Definir `metric-warning` com cor âmbar e `metric-critical` com cor vermelha usando cores do tema quando possível; definir `metric-unknown` com opacidade reduzida. Não fixar altura, largura ou cor de fundo que causem conflito com o painel Ubuntu.

- [ ] **Step 3: Atualizar documentação e requisitos**

Documentar as seis métricas, o suporte GNOME 50, `lm-sensors`/`nvidia-smi`, a instalação local via `./install-extension.sh`, o comportamento `N/D`, a atualização de 2 segundos e a limitação atual a NVIDIA/k10temp. Remover instruções que mandam executar `killall gnome-shell`, pois a sessão atual é Wayland.

- [ ] **Step 4: Validar JSON e revisar diff**

Run: `node -e "JSON.parse(require('fs').readFileSync('metadata.json', 'utf8'))"`

Expected: saída sem erro.

Run: `git diff --check`

Expected: saída vazia.

- [ ] **Step 5: Commitar metadata, estilo e documentação**

```bash
git add stylesheet.css metadata.json README.md
git commit -m "docs: update GNOME 50 extension metadata"
```

## Task 5: Instalar E Validar Na Máquina Real

**Files:**
- Modify: `install-extension.sh`

**Interfaces:**
- Consumes os arquivos da raiz do repositório.
- Produces uma cópia limpa em `~/.local/share/gnome-shell/extensions/system-monitor@system-monitor.com` e habilita o UUID sem reiniciar o processo do GNOME Shell.

- [ ] **Step 1: Tornar o instalador determinístico e seguro para Wayland**

Usar `set -euo pipefail`, calcular `SCRIPT_DIR` com `readlink -f`, desabilitar o UUID se estiver ativo, remover somente o diretório da extensão alvo, recriá-lo e copiar exatamente `extension.js`, `metrics.js`, `stylesheet.css` e `metadata.json`. Não usar `wget`, `unzip`, `killall`, `sudo` ou download de código externo. Habilitar ao final com `gnome-extensions enable system-monitor@system-monitor.com`.

- [ ] **Step 2: Verificar o conteúdo da instalação**

Run: `./install-extension.sh`

Expected: comando termina com status 0; o diretório instalado contém os quatro arquivos da extensão e não contém o antigo `system-monitor-gnome-extension-main/`.

- [ ] **Step 3: Verificar estado e logs da extensão**

Run: `gnome-extensions info system-monitor@system-monitor.com`

Expected: habilitada, versão `2`, sem `OUT OF DATE`.

Run: `journalctl --user --since "5 minutes ago" --no-pager | rg "system-monitor|System Monitor|nvidia|k10temp"`

Expected: nenhum erro de import, lifecycle ou atualização; warnings reais devem ser investigados antes de concluir.

- [ ] **Step 4: Conferir cada fonte contra os valores diretos**

Run: `nvidia-smi --query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total --format=csv,noheader,nounits`

Expected: os valores GPU/VRAM exibidos no painel correspondem à mesma amostra, respeitando arredondamento.

Run: `sensors | rg -A2 '^k10temp|Tctl'`

Expected: a temperatura CPU exibida corresponde ao `Tctl`, não ao `Tccd1`.

- [ ] **Step 5: Validar interação e cleanup**

Manualmente verificar que o indicador mostra seis métricas, atualiza após pelo menos três ciclos, abre o menu resumido e usa cores de alerta. Depois executar:

```bash
gnome-extensions disable system-monitor@system-monitor.com
gnome-extensions enable system-monitor@system-monitor.com
```

Expected: existe somente um indicador no painel e não ficam subprocessos `nvidia-smi` órfãos:

```bash
pgrep -af nvidia-smi || true
```

- [ ] **Step 6: Validar falha da NVIDIA sem alterar o sistema**

Testar o caminho de falha somente em uma cópia temporária do executável ou usando os testes puros; não renomear nem remover o `nvidia-smi` do sistema. Confirmar pelos testes de `parseNvidiaCsv()` e por uma simulação controlada que o painel mostra `N/D` sem desabilitar a extensão.

- [ ] **Step 7: Executar a suíte e a checagem final**

Run: `npm test && git diff --check && git status --short`

Expected: todos os testes PASS, nenhum erro de whitespace e somente mudanças intencionais no working tree.

- [ ] **Step 8: Commitar o instalador**

```bash
git add install-extension.sh
git commit -m "fix: install system monitor without shell restart"
```

## Self-Review Checklist

- [ ] Os seis valores do painel são cobertos nas Tasks 2 e 3.
- [ ] A leitura `Tctl` e o cálculo por `MemAvailable` são cobertos na Task 2.
- [ ] VRAM usada/total e uso percentual são cobertos nas Tasks 2 e 3.
- [ ] A consulta NVIDIA é assíncrona, única por ciclo e cancelável na Task 3.
- [ ] `N/D` substitui falhas sem fingir zero nas Tasks 2 e 3.
- [ ] Thresholds e classes CSS são cobertos nas Tasks 2, 3 e 4.
- [ ] Compatibilidade GNOME 50 e Wayland são cobertas nas Tasks 4 e 5.
- [ ] Testes automatizados e validação real são cobertos nas Tasks 1, 2 e 5.
- [ ] Não há etapas vagas, dependências de runtime ou escopo de AMD GPU nesta versão.
