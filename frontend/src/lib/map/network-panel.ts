/**
 * The 3D map's "Networks" panel (opened from the tool rail): filter chips per network type, switches that hide the
 * buildings and the map names, and a switch that draws the networks through the ground and buildings in their legend colours.
 * Filter chips behave like a filter, not a set of checkboxes: with everything shown, choosing a type shows that type
 * alone; further types are added; "All" (or removing the last type) shows everything again.
 */
import { el } from '@/i18n/dom';
import type { MessageKey } from '@/i18n/translate';
import { NETWORKS, NETWORK_KINDS, type NetworkKind } from './networks';
import type { createUtilityModels } from './utility-models';

type Models = ReturnType<typeof createUtilityModels>;
type PanelOptions = {
  models: Models;
  present: Set<NetworkKind>;
  /** Why present is empty: the request failed, the person's areas hide network data with no neighbourhood yet, or none. */
  emptyReason: 'failed' | 'unassigned' | 'none';
  label: Record<NetworkKind, MessageKey>;
  namesVisible: () => boolean;
  setNamesVisible: (visible: boolean) => void;
  buildingsVisible: () => boolean;
  setBuildingsVisible: (visible: boolean) => void;
  requestDraw: () => void;
};

export function mountNetworkPanel(
  ui: HTMLElement,
  { models, present, emptyReason, label, namesVisible, setNamesVisible, buildingsVisible, setBuildingsVisible, requestDraw }: PanelOptions,
) {
  const panel = document.createElement('details');
  panel.id = 'utility-panel';
  panel.append(el('summary', 'map.tools.networks'));
  if (!present.size) {
    panel.append(el('p', emptyReason === 'failed' ? 'map.networks.failed' : emptyReason === 'unassigned' ? 'map.networks.unassigned' : 'map.networks.empty'));
    ui.append(panel);
    return () => panel.remove();
  }

  const kinds = NETWORK_KINDS.filter((kind) => present.has(kind));
  const active = new Set<NetworkKind>();
  const group = el('div', undefined, undefined, 'network-filter');
  group.setAttribute('role', 'group');
  const heading = el('strong', 'map.networks.filter');
  heading.id = 'network-filter-title';
  group.setAttribute('aria-labelledby', heading.id);
  const chip = (kind: NetworkKind | 'all') => {
    const button = el('button', undefined, undefined, 'network-chip');
    button.type = 'button';
    button.dataset.kind = kind;
    if (kind !== 'all') {
      const swatch = el('i', undefined, undefined, 'network-swatch');
      swatch.style.background = NETWORKS[kind].color;
      swatch.setAttribute('aria-hidden', 'true');
      button.append(swatch);
    }
    button.append(el('span', kind === 'all' ? 'map.networks.all' : label[kind]));
    button.onclick = () => {
      if (kind === 'all') active.clear();
      else if (active.has(kind)) active.delete(kind);
      else active.add(kind);
      if (active.size === kinds.length) active.clear();
      apply();
    };
    group.append(button);
    return button;
  };
  const chips = [chip('all'), ...kinds.map(chip)];
  const apply = () => {
    for (const kind of NETWORK_KINDS) {
      const layer = models.layers.get(kind);
      if (layer) layer.visible = !active.size || active.has(kind);
    }
    for (const button of chips) {
      const kind = button.dataset.kind as NetworkKind | 'all';
      button.setAttribute('aria-pressed', String(kind === 'all' ? !active.size : active.has(kind)));
    }
    requestDraw();
  };

  const toggle = (key: MessageKey, onChange: (checked: boolean) => void) => {
    const row = el('label', undefined, undefined, 'network-toggle');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.onchange = () => {
      onChange(input.checked);
      requestDraw();
    };
    row.append(input, el('span', key));
    return [row, input] as const;
  };
  const [hideRow, hideInput] = toggle('map.networks.hideBuildings', (checked) => setBuildingsVisible(!checked));
  const [namesRow, namesInput] = toggle('map.networks.hideNames', (checked) => setNamesVisible(!checked));
  const [xrayRow] = toggle('map.networks.xray', (checked) => {
    models.setXray(checked);
    models.setTint(checked);
  });
  // Buildings and names can also be switched in the Layers and Scene panels, so the switches re-read them whenever this panel opens.
  const sync = () => {
    if (panel.open) {
      hideInput.checked = !buildingsVisible();
      namesInput.checked = !namesVisible();
    }
  };
  panel.addEventListener('toggle', sync);

  panel.append(el('p', 'map.networks.intro'), heading, group, hideRow, namesRow, xrayRow, el('p', 'map.networks.xrayNote'));
  apply();
  ui.append(panel);
  return () => {
    panel.removeEventListener('toggle', sync);
    panel.remove();
  };
}
