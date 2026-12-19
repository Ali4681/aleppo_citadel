/** "Online" means our API answers (src/lib/reachability.ts). */
import { configureApi } from '@/lib/api';
import { checkServer, lastReachabilityCheck, reachabilityUrl, serverReachable } from '@/lib/reachability';

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  configureApi({ baseUrl: 'http://10.0.0.5:8000/api/v1' });
});
afterEach(() => jest.useRealTimers());

it('asks the unauthenticated status route of the configured server', () => {
  expect(reachabilityUrl()).toBe('http://10.0.0.5:8000/api/v1/ai/status');
});

it('any HTTP answer, 401 included, means reachable', async () => {
  fetchMock.mockResolvedValueOnce({ status: 401 });
  await expect(checkServer()).resolves.toBe(true);
  expect(serverReachable()).toBe(true);
  expect(lastReachabilityCheck()).toMatchObject({ ok: true, status: 401, error: null, url: 'http://10.0.0.5:8000/api/v1/ai/status' });
});

it('a failed connection means offline, with the reason kept for Diagnostics', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
  await expect(checkServer()).resolves.toBe(false);
  expect(serverReachable()).toBe(false);
  expect(lastReachabilityCheck()).toMatchObject({ ok: false, status: null, error: 'Network request failed' });
});

it('no answer within 4 seconds means offline', async () => {
  jest.useFakeTimers();
  fetchMock.mockImplementationOnce(
    (_url: string, init: { signal: AbortSignal }) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))),
  );
  const result = checkServer();
  jest.advanceTimersByTime(4_000);
  await expect(result).resolves.toBe(false);
  expect(lastReachabilityCheck()?.error).toBe('no answer within 4 s');
});

it('one request at a time per address', async () => {
  let answer!: (value: unknown) => void;
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  const first = checkServer(),
    second = checkServer();
  expect(second).toBe(first);
  answer({ status: 200 });
  await first;
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('a check against an address changed meanwhile says nothing about the new one', async () => {
  fetchMock.mockResolvedValueOnce({ status: 200 });
  await checkServer();
  let answer!: (value: unknown) => void;
  fetchMock.mockImplementationOnce(() => new Promise((_, reject) => (answer = reject)));
  const stale = checkServer();
  configureApi({ baseUrl: 'http://10.0.0.6:8000/api/v1' });
  answer(new TypeError('Network request failed'));
  await stale;
  expect(serverReachable()).toBe(true);
});
