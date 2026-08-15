# System Monitor Layout And GPU Power Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reorganizar a extensão para `CPU | RAM | GPU | VRAM`, centralizar e ampliar os textos do painel, e exibir a potência instantânea da GPU em watts.

**Architecture:** Manter a coleta NVIDIA em uma única chamada assíncrona e estender o parser puro para carregar `power.draw` como métrica opcional. Alterar apenas a ordem dos atores/menu e o estilo visual existente, sem tocar no timer, thresholds ou lifecycle.

**Tech Stack:** GJS/ES modules, GNOME Shell 50, `Clutter`, `St`, `Gio`, Node.js built-in `node:test`, CSS do GNOME Shell.

## Global Constraints

- A ordem da barra e do menu é `CPU`, `RAM`, `GPU`, `VRAM`.
- O texto de métrica usa `1.0em` e alinhamento vertical `Clutter.ActorAlign.CENTER`.
- A consulta NVIDIA inclui `power.draw` e continua assíncrona.
- Potência é instantânea, arredondada para watts inteiros e exibida na barra e no menu.
- Potência ausente ou inválida mostra `N/D`, preservando uso, temperatura e VRAM válidos.
- Não adicionar contador histórico de energia, threshold de potência ou controle de ventoinha.
- Atualizar metadata para versão `3`, mantendo compatibilidade com shell `50`.
- Não adicionar dependências de runtime.

---

## File Map

- Modify: `metrics.js` - aceitar o sexto campo opcional de potência e formatá-lo.
- Modify: `test/metrics.test.js` - testes TDD de potência e regressão de ordem/alinhamento.
- Modify: `extension.js` - query NVIDIA, snapshot, renderização, ordem e alinhamento.
- Modify: `stylesheet.css` - fonte `1.0em` e regras visuais mínimas necessárias.
- Modify: `metadata.json` - versão `3`.
- Modify: `docs/superpowers/specs/2026-08-15-system-monitor-layout-power-design.md` - manter o design documentado.
- Modify: `README.md` - documentar potência e ordem atual do painel.

## Task 1: Adicionar Potência E Testes De Regressão

**Files:**
- Modify: `test/metrics.test.js`
- Modify: `metrics.js`

**Interfaces:**
- `parseNvidiaCsv(text) -> object | null` passa a retornar `powerDrawW: number | null`.
- `formatPowerWatts(value) -> string` retorna `N/D` para valor ausente/inválido e `${Math.round(value)}W` para valor válido.

- [ ] **Step 1: Atualizar testes NVIDIA para o contrato de seis campos**

Alterar o teste válido para esta entrada e saída:

```js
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
```

- [ ] **Step 2: Adicionar testes de potência ausente e formatação**

Adicionar testes que exijam preservação das métricas principais:

```js
test('mantém métricas GPU quando potência está indisponível', () => {
  const result = parseNvidiaCsv('NVIDIA, 11, 40, 1000, 2000, N/A\n');
  assert.equal(result.powerDrawW, null);
  assert.equal(result.usagePercent, 11);
  assert.equal(result.temperatureC, 40);
  assert.equal(result.vramPercent, 50);
});

test('formata potência em watts inteiros', () => {
  assert.equal(formatPowerWatts(42.97), '43W');
  assert.equal(formatPowerWatts(0), '0W');
  assert.equal(formatPowerWatts(null), 'N/D');
  assert.equal(formatPowerWatts(Number.NaN), 'N/D');
});
```

- [ ] **Step 3: Adicionar teste de ordem e alinhamento**

Ler `extension.js` e `stylesheet.css` como arquivos de integração, pois carregar `extension.js` pelo Node exigiria APIs GI. O teste deve extrair chamadas `add_child(this._...Label)` e chaves `_menuItems` e exigir `['cpu', 'ram', 'gpu', 'vram']`; também deve exigir `Clutter.ActorAlign.CENTER` no código e `font-size: 1em` no CSS.

- [ ] **Step 4: Executar os testes para confirmar falha real**

Run: `npm test`

Expected: FAIL porque `parseNvidiaCsv()` ainda exige cinco campos, `formatPowerWatts()` ainda não existe e a ordem atual ainda é CPU/GPU/RAM/VRAM.

- [ ] **Step 5: Implementar o parser opcional de potência**

Em `metrics.js`, aceitar exatamente seis campos. Validar os quatro campos numéricos existentes como antes. Interpretar o sexto campo como `null` quando vazio ou igual a `N/A`; para outro texto inválido também usar `null`, sem invalidar o resultado. Preservar o retorno `null` para campos obrigatórios inválidos.

Ao atualizar os testes existentes, manter os casos que exercitam campos numéricos
inválidos com seis colunas, por exemplo `NVIDIA, 11, nope, 18572, 24564, 42`,
para que a asserção continue isolando o campo inválido pretendido.

Implementar:

```js
export function formatPowerWatts(value) {
  return isFiniteNumber(value) ? `${Math.round(value)}W` : 'N/D';
}
```

- [ ] **Step 6: Executar todos os testes puros**

Run: `npm test`

Expected: PASS em todos os testes, incluindo potência ausente, watts inteiros e a regressão inicialmente vermelha de ordem/alinhamento somente após as alterações de UI da Task 2; até lá, registrar os testes de parser passando e o teste de UI ainda falhando.

- [ ] **Step 7: Commitar o contrato de potência**

```bash
git add metrics.js test/metrics.test.js
git commit -m "feat: parse GPU power draw"
```

## Task 2: Atualizar UI, Consulta NVIDIA E Metadata

**Files:**
- Modify: `extension.js`
- Modify: `stylesheet.css`
- Modify: `metadata.json`
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-08-15-system-monitor-layout-power-design.md`
- Test: `test/metrics.test.js`

**Interfaces:**
- Consumes `parseNvidiaCsv()` com `powerDrawW` e `formatPowerWatts()` da Task 1.
- Produces snapshot com `gpuPowerW: number | null`.
- Produces painel e menu na ordem CPU/RAM/GPU/VRAM.

- [ ] **Step 1: Alterar a consulta NVIDIA para solicitar potência**

Em `runNvidiaSmi()`, alterar a query para:

```js
'--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw',
```

Não criar uma segunda chamada nem alterar timeout, cancelamento ou polling.

- [ ] **Step 2: Propagar potência pelo snapshot**

Adicionar `gpuPowerW: null` ao snapshot inicial e atribuir `snapshot.gpuPowerW = gpu.powerDrawW` no bloco de sucesso. Uma potência `null` não deve zerar nem invalidar `gpu`, `gpuTemperature` ou `vram`.

- [ ] **Step 3: Reordenar os atores do painel**

Em `_createWidgets()`, manter as quatro instâncias existentes, mas adicionar os atores nesta sequência:

```js
this._layout.add_child(this._cpuLabel);
this._layout.add_child(this._ramLabel);
this._layout.add_child(this._gpuLabel);
this._layout.add_child(this._vramLabel);
```

Preservar três separadores entre os atores.

- [ ] **Step 4: Centralizar layout, labels e separadores**

Importar `Clutter` de `gi://Clutter`. Definir `y_align: Clutter.ActorAlign.CENTER` no `St.BoxLayout`, nos labels criados por `_createMetricLabel()` e nos três labels separadores. Não usar alinhamento horizontal para não alterar o fluxo da barra.

- [ ] **Step 5: Renderizar watts na barra e no menu**

Importar `formatPowerWatts` e alterar o GPU da barra para:

```js
this._gpuLabel.text = `GPU ${this._formatPercent(snapshot.gpu)} ${this._formatTemperature(snapshot.gpuTemperature)} ${formatPowerWatts(snapshot.gpuPowerW)}`;
```

Alterar o item GPU do menu para incluir o mesmo valor, por exemplo:

```js
GPU: 11% / 40°C / 43W
```

Usar `N/D` somente para potência ausente.

- [ ] **Step 6: Reordenar criação e atualização do menu**

Em `_createMenu()`, declarar os itens `cpu`, `ram`, `gpu`, `vram`, depois `name` e `updatedAt`, mantendo separadores entre CPU/RAM e RAM/GPU e GPU/VRAM. Em `_updateMenu()`, atualizar na mesma ordem. Não disparar coleta ao abrir o menu.

- [ ] **Step 7: Ajustar fonte e metadata**

Alterar `.metric-label` em `stylesheet.css` para `font-size: 1em`. Incrementar `metadata.json` para:

```json
"version": 3,
"shell-version": ["50"]
```

- [ ] **Step 8: Atualizar documentação e teste de integração textual**

Documentar a ordem `CPU | RAM | GPU | VRAM` e a potência instantânea em watts no README e no exemplo da especificação. Completar o teste de ordem para que `npm test` valide os blocos finais de painel e menu, além do alinhamento e fonte.

- [ ] **Step 9: Executar verificação da implementação**

Run: `npm test && node --check extension.js && node --check metrics.js`

Expected: todos os testes PASS e nenhuma saída de erro de sintaxe.

- [ ] **Step 10: Validar metadata e diff**

Run: `node -e "const m=JSON.parse(require('fs').readFileSync('metadata.json','utf8')); if (m.version !== 3 || JSON.stringify(m['shell-version']) !== JSON.stringify(['50'])) process.exit(1)" && git diff --check`

Expected: status 0 e nenhum erro de whitespace.

- [ ] **Step 11: Commitar UI e integração**

```bash
git add extension.js stylesheet.css metadata.json README.md docs/superpowers/specs/2026-08-15-system-monitor-layout-power-design.md test/metrics.test.js
git commit -m "feat: reorder monitor metrics and show GPU power"
```

## Task 3: Instalar E Validar Na Sessão GNOME

**Files:**
- No code changes expected; use `install-extension.sh`.

**Interfaces:**
- Consumes os quatro arquivos runtime da raiz e a metadata versão 3.
- Produces a extensão ativa em `~/.local/share/gnome-shell/extensions/system-monitor@system-monitor.com`.

- [ ] **Step 1: Instalar a nova versão**

Run: `./install-extension.sh`

Expected: termina com status 0, copia `extension.js`, `metrics.js`, `stylesheet.css` e `metadata.json`, e não recria a pasta antiga `system-monitor-gnome-extension-main`.

- [ ] **Step 2: Habilitar o UUID se a preferência estiver inconsistente**

Run: `gnome-extensions enable system-monitor@system-monitor.com`

Expected: status 0; a extensão não aparece simultaneamente em `enabled-extensions` e `disabled-extensions`.

- [ ] **Step 3: Verificar estado GNOME**

Run: `gnome-extensions info system-monitor@system-monitor.com`

Expected: `Versão: 3`, `Habilitada: Sim`, `Estado: ACTIVE`.

- [ ] **Step 4: Comparar potência direta**

Run: `nvidia-smi --query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw --format=csv,noheader,nounits`

Expected: o número de watts mostrado na barra/menu corresponde ao valor arredondado de `power.draw` da mesma coleta.

- [ ] **Step 5: Validar ordem, alinhamento e menu**

Observar a barra para confirmar `CPU | RAM | GPU | VRAM`, texto verticalmente centralizado e GPU com `W`. Clicar no indicador e confirmar a mesma ordem e potência no menu. Aguardar pelo menos três ciclos de dois segundos para confirmar atualização sem duplicação.

- [ ] **Step 6: Executar suíte final**

Run: `npm test && git diff --check && git status --short`

Expected: todos os testes PASS, diff limpo e somente commits intencionais.

## Self-Review Checklist

- [ ] Parser aceita potência opcional sem perder métricas obrigatórias.
- [ ] A query NVIDIA continua única e assíncrona.
- [ ] Snapshot, barra e menu usam `gpuPowerW`.
- [ ] Barra e menu usam CPU/RAM/GPU/VRAM.
- [ ] `Clutter.ActorAlign.CENTER` e `1em` estão cobertos.
- [ ] Metadata é versão 3 para shell 50.
- [ ] Não há contador histórico, threshold de potência ou controle de fan.
