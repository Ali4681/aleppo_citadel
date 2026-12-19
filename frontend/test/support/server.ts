/** The MSW server for component tests. The Next server's own session-cookie route (/session, not the API) always answers. */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

export const server = setupServer(http.all('*/session', () => HttpResponse.json({ ok: true })));
