/**
 * Jest setup (jest-expo mocks the native side of the Expo SDK). The app's SQLite key-value store is replaced by an
 * in-memory one, and the app reload used for the text direction is a no-op.
 */
jest.mock('@/lib/db', () => require('./support/memory-db'));
jest.mock('expo', () => ({ ...jest.requireActual('expo'), reloadAppAsync: jest.fn(() => Promise.resolve()) }));
// Reanimated 4 and its worklets runtime: their Jest mocks (no native UI thread in tests).
jest.mock('react-native-worklets', () => ({}));
jest.mock('react-native-reanimated', () => require('./support/reanimated-mock'));
