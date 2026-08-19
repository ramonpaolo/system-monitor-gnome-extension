# System Monitor GNOME Extension

![Example of Extension](assets/extension.png)

## English

This GNOME Shell 50 extension displays seven system metrics in the panel, in the order `CPU | RAM | GPU | VRAM`:
- CPU usage
- CPU temperature
- GPU usage
- GPU temperature
- instantaneous GPU power draw in watts
- RAM usage
- VRAM usage (used/total)

### Features
- Updates every 2 seconds without blocking GNOME Shell.
- Displays `N/D` when a metric is unavailable instead of reporting a false zero.
- Displays instantaneous NVIDIA GPU power draw as rounded watts in the panel and menu.
- Shows VRAM in MiB, matching `nvidia-smi` (e.g. `23211/24564MiB`).
- Current hardware scope is NVIDIA GPUs through `nvidia-smi` and AMD CPU temperature through the `k10temp` sensor and its `Tctl` reading.

### Installation

From a local clone, run:

```bash
chmod +x install-extension.sh
./install-extension.sh
```

### Requirements
- GNOME Shell 50
- `lm-sensors` (`sensors`) with an AMD `k10temp` device for CPU temperature
- NVIDIA drivers providing `nvidia-smi` for GPU and VRAM metrics

### Wayland validation

The extension is intended for the current Wayland session. After installation:

1. Confirm the extension is enabled in the GNOME Extensions app.
2. Check the panel after at least three polling cycles (about 6 seconds) and open the indicator menu to compare the detailed values.
3. If you need to reload only the extension, disable and re-enable `System Monitor` from the GNOME Extensions app or with `gnome-extensions`; do not restart GNOME Shell from a Wayland session.
4. Inspect recent user-session messages when diagnosing a missing metric:

   ```bash
   journalctl --user --since "5 minutes ago" --no-pager
   ```

## Português

Esta extensão do GNOME Shell 50 exibe sete métricas no painel, na ordem `CPU | RAM | GPU | VRAM`:
- uso da CPU
- temperatura da CPU
- uso da GPU
- temperatura da GPU
- potência instantânea da GPU em watts
- uso da RAM
- uso da VRAM (usada/total)

### Recursos
- Atualização a cada 2 segundos sem bloquear o GNOME Shell.
- Exibe `N/D` quando uma métrica não está disponível, em vez de inventar o valor zero.
- Exibe a potência instantânea da GPU NVIDIA em watts arredondados no painel e no menu.
- Usa MiB para os valores de VRAM, igual ao `nvidia-smi` (ex.: `23211/24564MiB`).
- O escopo atual é GPU NVIDIA via `nvidia-smi` e temperatura de CPU AMD via o sensor `k10temp` e a leitura `Tctl`.

### Instalação

Em uma cópia local do repositório, execute:

```bash
chmod +x install-extension.sh
./install-extension.sh
```

### Requisitos
- GNOME Shell 50
- `lm-sensors` (`sensors`) com um dispositivo AMD `k10temp` para temperatura da CPU
- Drivers NVIDIA que forneçam `nvidia-smi` para as métricas de GPU e VRAM

### Validação no Wayland

A extensão foi preparada para a sessão Wayland atual. Depois da instalação:

1. Confirme que a extensão está ativada no aplicativo GNOME Extensions.
2. Confira o painel depois de pelo menos três ciclos de atualização (cerca de 6 segundos) e abra o menu do indicador para comparar os valores detalhados.
3. Se precisar recarregar somente a extensão, desative e ative novamente `System Monitor` pelo aplicativo GNOME Extensions ou com `gnome-extensions`; não reinicie o GNOME Shell em uma sessão Wayland.
4. Consulte as mensagens recentes da sessão do usuário ao investigar uma métrica ausente:

   ```bash
   journalctl --user --since "5 minutes ago" --no-pager
   ```
