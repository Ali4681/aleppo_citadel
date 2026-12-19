/**
 * The offline queue (src/lib/sync.ts): what is sent when, and what each kind of failure does. The phone's store is an
 * in-memory fake, the API is scripted per route, the reachability check and the photo file are stubs; the queue
 * logic itself is the real code.
 */
import { ApiError } from '@/lib/api';
import type { LocalAssessment, LocalPhoto } from '@/lib/store';

type Handler = (body: unknown) => unknown;
const mockRoutes = new Map<string, Handler>();
const mockCalls: { route: string; body: unknown }[] = [];
const respond = (route: string, handler: Handler) => mockRoutes.set(route, handler);

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return {
    ...actual,
    api: jest.fn(async (path: string, options: { method?: string; body?: unknown } = {}) => {
      const route = `${options.method ?? 'GET'} ${path.split('?')[0]}`;
      mockCalls.push({ route, body: options.body });
      const handler = mockRoutes.get(route);
      if (!handler) throw new Error(`no scripted answer for ${route}`);
      return handler(options.body);
    }),
  };
});
let mockOnline = true;
jest.mock('@/lib/reachability', () => ({ checkServer: jest.fn(async () => mockOnline) }));
// The photo file on the phone: always present here. Like expo-file-system's File, it is a Blob (FormData needs one).
jest.mock('expo-file-system', () => ({
  File: function File() {
    return Object.assign(new Blob(['jpeg bytes'], { type: 'image/jpeg' }), { exists: true });
  },
}));

const mockAssessments = new Map<string, LocalAssessment>();
jest.mock('@/lib/store', () => {
  const actual = jest.requireActual('@/lib/store');
  const photoOwner = (localId: string) => [...mockAssessments.values()].find((item) => item.photos.some((photo) => photo.localId === localId))!;
  const patchPhoto = (localId: string, patch: Partial<LocalPhoto>) => {
    const owner = photoOwner(localId);
    owner.photos = owner.photos.map((photo) => (photo.localId === localId ? { ...photo, ...patch } : photo));
  };
  return {
    keptPhotos: actual.keptPhotos,
    rejectedPhotos: actual.rejectedPhotos,
    listAssessments: jest.fn(async (userId: string) =>
      [...mockAssessments.values()].filter((item) => item.userId === userId).map((item) => structuredClone(item)),
    ),
    loadAssessment: jest.fn(async (localId: string) => (mockAssessments.has(localId) ? structuredClone(mockAssessments.get(localId)!) : null)),
    updateAssessment: jest.fn(async (localId: string, patch: Partial<LocalAssessment>) => {
      mockAssessments.set(localId, { ...mockAssessments.get(localId)!, ...patch });
    }),
    updatePhoto: jest.fn(async (localId: string, patch: Partial<LocalPhoto>) => patchPhoto(localId, patch)),
    markPhotoRejected: jest.fn(async (localId: string, rejected: LocalPhoto['rejected']) => patchPhoto(localId, { rejected })),
    forgetPhoto: jest.fn(async (localId: string) => {
      const owner = photoOwner(localId);
      owner.photos = owner.photos.filter((photo) => photo.localId !== localId);
    }),
    deleteAssessment: jest.fn(async (localId: string) => mockAssessments.delete(localId)),
    saveServerLists: jest.fn(async () => undefined),
    saveAreas: jest.fn(async () => undefined),
    replaceBuildings: jest.fn(async () => undefined),
  };
});

// Imported after the mocks.
import { syncNow, hasPending, subscribeAnalysed, subscribeRejected, useSyncStatus } from '@/lib/sync';
void useSyncStatus;

const USER = 'user-1';
const photo = (localId: string, extra: Partial<LocalPhoto> = {}): LocalPhoto => ({
  localId,
  assessmentLocalId: 'a1',
  uri: `file:///photos/${localId}.jpg`,
  remote: false,
  serverId: null,
  width: 1200,
  height: 900,
  sort: 0,
  ai: null,
  url: null,
  heatmapUrl: null,
  deleted: false,
  rejected: null,
  ...extra,
});
const local = (extra: Partial<LocalAssessment> = {}): LocalAssessment => ({
  localId: 'a1',
  userId: USER,
  serverId: null,
  buildingId: 'b1',
  building: { id: 'b1', name: 'Building 1', nameAr: null, externalId: 'B-1', district: null },
  damagePercent: 75,
  condition: 'CRITICAL',
  status: 'DAMAGED',
  notes: '  cracks in the east wall  ',
  inspectionDate: '2026-12-18',
  levels: null,
  estimate: null,
  intent: 'submit',
  syncState: 'pending',
  serverStatus: null,
  rejectionReason: null,
  ai: null,
  lat: 36.2,
  lng: 37.16,
  accuracy: 4.26,
  capturedAt: '2026-12-18T09:00:00.000Z',
  attempts: 0,
  nextAttemptAt: 0,
  lastError: null,
  createdAt: '2026-12-18T09:00:00.000Z',
  updatedAt: '2026-12-18T09:00:00.000Z',
  photos: [photo('p1')],
  ...extra,
});
const serverRow = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 's1',
  status,
  rejectionReason: null,
  aiLabel: 'severe',
  aiConfidence: 0.86,
  aiProbabilities: { intact: 0.04, partial: 0.1, severe: 0.86 },
  aiSevereProbability: 0.86,
  aiConfident: true,
  aiModelVersion: 'damage-test',
  ...extra,
});
const emptyLists = () => {
  for (const status of ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'])
    respond('GET /assessments', () => ({ data: [], meta: { page: 1, limit: 100, total: 0, pages: 0 } }));
  void 0;
  respond('GET /assessments/counts', () => ({ pending: 0, mine: { DRAFT: 0, SUBMITTED: 0, APPROVED: 0, REJECTED: 0 } }));
};
const sent = (route: string) => mockCalls.filter((call) => call.route === route);

beforeEach(() => {
  mockRoutes.clear();
  mockCalls.length = 0;
  mockAssessments.clear();
  mockOnline = true;
  emptyLists();
  require('../support/memory-db').memory.clear();
});

it('offline: nothing is sent and the status says network', async () => {
  mockOnline = false;
  mockAssessments.set('a1', local());
  await syncNow(USER);
  expect(mockCalls).toEqual([]);
  expect(mockAssessments.get('a1')!.syncState).toBe('pending');
});

it('a pending submission: draft, photo upload, then the values with submit; the AI result is kept and announced', async () => {
  mockAssessments.set('a1', local());
  respond('POST /assessments', () => serverRow('DRAFT'));
  respond('POST /assessments/s1/photos', () => ({ photo: { id: 'ph1', url: 'https://x/ph1', heatmapUrl: null, ai: null }, suggestion: null }));
  respond('PATCH /assessments/s1', () => serverRow('SUBMITTED'));
  const announced = jest.fn();
  const stop = subscribeAnalysed(announced);
  await syncNow(USER);
  stop();

  expect(mockCalls.map((call) => call.route).filter((route) => !route.startsWith('GET'))).toEqual([
    'POST /assessments',
    'POST /assessments/s1/photos',
    'PATCH /assessments/s1',
  ]);
  expect(sent('POST /assessments')[0].body).toMatchObject({
    entityType: 'building',
    entityId: 'b1',
    clientId: 'a1',
    changes: { inspectionDate: '2026-12-18', damagePercent: 75, condition: 'CRITICAL', status: 'DAMAGED', damageNotes: 'cracks in the east wall' },
    location: { latitude: 36.2, longitude: 37.16, accuracy: 4.3, capturedAt: '2026-12-18T09:00:00.000Z' },
  });
  expect(sent('PATCH /assessments/s1')[0].body).toMatchObject({ submit: true });
  const after = mockAssessments.get('a1')!;
  expect(after).toMatchObject({ syncState: 'synced', serverId: 's1', serverStatus: 'SUBMITTED', attempts: 0, lastError: null });
  expect(after.ai).toMatchObject({ label: 'severe', confident: true, photos: 1 });
  expect(after.photos[0].serverId).toBe('ph1');
  expect(announced).toHaveBeenCalledWith([expect.objectContaining({ localId: 'a1', serverId: 's1' })]);
});

it('a lost answer: the server already has it submitted, so nothing is sent twice', async () => {
  mockAssessments.set('a1', local());
  respond('POST /assessments', () => serverRow('SUBMITTED'));
  await syncNow(USER);
  expect(sent('PATCH /assessments/s1')).toEqual([]);
  expect(sent('POST /assessments/s1/photos')).toEqual([]);
  expect(mockAssessments.get('a1')!.syncState).toBe('synced');
});

it('a server error: retried later with back-off, not before; "sync now" retries at once', async () => {
  mockAssessments.set('a1', local());
  respond('POST /assessments', () => {
    throw new ApiError('Bad gateway', 502);
  });
  const before = Date.now();
  await syncNow(USER);
  let after = mockAssessments.get('a1')!;
  expect(after).toMatchObject({ syncState: 'error', attempts: 1, lastError: 'Bad gateway' });
  expect(after.nextAttemptAt).toBeGreaterThanOrEqual(before + 20_000);
  expect(await hasPending(USER)).toBe(true);

  mockCalls.length = 0;
  await syncNow(USER);
  expect(sent('POST /assessments')).toEqual([]); // not due yet

  respond('POST /assessments', () => serverRow('DRAFT'));
  respond('POST /assessments/s1/photos', () => ({ photo: { id: 'ph1', url: 'u', heatmapUrl: null, ai: null }, suggestion: null }));
  respond('PATCH /assessments/s1', () => serverRow('SUBMITTED'));
  await syncNow(USER, { force: true });
  after = mockAssessments.get('a1')!;
  expect(after).toMatchObject({ syncState: 'synced', attempts: 0 });
});

it('a photo the building gate refuses is flagged, the others still go, and the submit is held back', async () => {
  mockAssessments.set('a1', local({ photos: [photo('p1'), photo('p2', { sort: 1 })] }));
  respond('POST /assessments', () => serverRow('DRAFT'));
  let uploads = 0;
  respond('POST /assessments/s1/photos', () => {
    uploads += 1;
    if (uploads === 1) throw new ApiError('Not a building', 422, 'NOT_A_BUILDING', { score: 0.12, reason: 'clip' });
    return { photo: { id: 'ph2', url: 'u', heatmapUrl: null, ai: null }, suggestion: null };
  });
  respond('PATCH /assessments/s1', () => serverRow('DRAFT'));
  const refused = jest.fn();
  const stop = subscribeRejected(refused);
  await syncNow(USER);
  stop();

  const after = mockAssessments.get('a1')!;
  expect(after.photos[0].rejected).toMatchObject({ score: 0.12, reason: 'clip' });
  expect(after.photos[1].serverId).toBe('ph2');
  expect(sent('PATCH /assessments/s1')[0].body).toMatchObject({ submit: false });
  expect(after).toMatchObject({ syncState: 'blocked', lastError: 'NOT_A_BUILDING' });
  expect(refused).toHaveBeenCalledWith([expect.objectContaining({ localId: 'a1', count: 1 })]);

  // A blocked item is not retried on its own, only when the engineer asks.
  mockCalls.length = 0;
  await syncNow(USER);
  expect(sent('PATCH /assessments/s1')).toEqual([]);
});

it('a refusal that will not change (4xx) blocks the item instead of retrying', async () => {
  mockAssessments.set('a1', local({ serverId: 's1', serverStatus: 'DRAFT', photos: [] }));
  respond('PATCH /assessments/s1', () => {
    throw new ApiError('Damage percent must be 0-100', 400);
  });
  await syncNow(USER);
  expect(mockAssessments.get('a1')).toMatchObject({ syncState: 'blocked', attempts: 1, lastError: 'Damage percent must be 0-100' });
  expect(await hasPending(USER)).toBe(false);
});

it('locked on the server because an earlier attempt got through: marked synced', async () => {
  mockAssessments.set('a1', local({ serverId: 's1', serverStatus: 'DRAFT', photos: [] }));
  respond('PATCH /assessments/s1', () => {
    throw new ApiError('Already submitted', 409, 'ASSESSMENT_LOCKED');
  });
  respond('GET /assessments/s1', () => serverRow('SUBMITTED'));
  await syncNow(USER);
  expect(mockAssessments.get('a1')).toMatchObject({ syncState: 'synced', lastError: null });
});

it('signed out on the server (401): the run stops and the item stays queued', async () => {
  mockAssessments.set('a1', local());
  respond('POST /assessments', () => {
    throw new ApiError('Unauthorized', 401);
  });
  await syncNow(USER);
  expect(mockAssessments.get('a1')!.syncState).toBe('pending');
});

it('drafts the engineer keeps editing are not sent', async () => {
  mockAssessments.set('a1', local({ syncState: 'editing' }));
  await syncNow(USER);
  expect(sent('POST /assessments')).toEqual([]);
});

it('one run at a time', async () => {
  mockAssessments.set('a1', local({ syncState: 'synced' }));
  const first = syncNow(USER),
    second = syncNow(USER);
  expect(second).toBe(first);
  await first;
});
