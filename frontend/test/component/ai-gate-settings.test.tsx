/** The building-gate threshold and its limits come from the API's settings, and a change is saved back there. */
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AiGateSettings from '@/components/console/ai/AiGateSettings';
import { translate } from '@/i18n/translate';
import { isolate } from '@/i18n/format';
import { route } from '../support/api';
import { emptyPage, gate, userFor } from '../support/fixtures';
import { renderSignedIn } from '../support/render';
import { server } from '../support/server';

const admin = userFor('system_admin');

function setup(current = gate(0.42)) {
  const saved: unknown[] = [];
  server.use(
    route('get', '/ai/gate', () => current),
    route('get', '/ai/gate/rejections', () => emptyPage),
    route('patch', '/ai/gate', ({ body }) => {
      saved.push(body);
      return { ...current, threshold: (body as { threshold: number }).threshold };
    }),
  );
  const notify = vi.fn();
  const rendered = renderSignedIn('en', admin, (request) => <AiGateSettings request={request} notify={notify} />);
  return { ...rendered, saved, notify };
}

const input = () => document.getElementById('ai-gate-threshold') as HTMLInputElement;
const save = () => screen.getByRole('button', { name: translate('en', 'aiGate.save') });

describe('AiGateSettings', () => {
  it('shows the threshold stored in the settings, not a built-in value', async () => {
    setup(gate(0.42));
    await waitFor(() => expect(input()).toHaveValue('0.42'));
    expect(save()).toBeDisabled(); // nothing changed yet
  });

  it('uses the limits the API sends: outside them the field is marked and Save stays off', async () => {
    const { user, saved } = setup({ ...gate(0.42), limits: { min: 0.1, max: 0.8 } });
    await waitFor(() => expect(input()).toHaveValue('0.42'));
    await user.clear(input());
    await user.type(input(), '0.85');
    expect(input()).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById('ai-gate-threshold-help')).toHaveTextContent(
      translate('en', 'aiGate.range', { min: '0.1', max: '0.8' }).replace(isolate('0.1'), '0.1'),
    );
    expect(save()).toBeDisabled();
    expect(saved).toEqual([]);
  });

  it('saves a new threshold to the settings; Arabic-Indic digits are accepted', async () => {
    const { user, saved, notify } = setup(gate(0.42));
    await waitFor(() => expect(input()).toHaveValue('0.42'));
    await user.clear(input());
    await user.type(input(), '٠٫٥');
    expect(input()).toHaveValue('0.5');
    await user.click(save());
    await waitFor(() => expect(saved).toEqual([{ threshold: 0.5 }]));
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
