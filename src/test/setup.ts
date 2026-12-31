/**
 * fake-indexeddb installs indexedDB + IDBKeyRange globals so Dexie runs
 * unmodified in Node. Web Crypto (globalThis.crypto) is native in Node 20+.
 */
import 'fake-indexeddb/auto';
