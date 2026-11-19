/**
 * Per-key mutex for serializing operations on a shared resource.
 * Prevents lost updates when multiple requests modify the same voter's votes.
 *
 * Usage:
 *   const release = await acquireLock(voterToken);
 *   try {
 *     // read-modify-write
 *   } finally {
 *     release();
 *   }
 *
 * Note: This is an IN-PROCESS lock only. If running multiple app instances,
 * move to a shared store (e.g. Redis) to prevent races across instances.
 */

const locks = new Map(); // key -> { queue: Promise[], timeout: number }
const LOCK_TIMEOUT_MS = 10000; // 10s max wait per operation

/**
 * Acquire a lock for the given key. Returns a release function.
 * If another operation holds the lock, waits in a queue.
 *
 * @param {string} key - The resource key (e.g., voter token)
 * @param {number} [timeoutMs=10000] - Max time to wait for lock
 * @returns {Promise<() => void>} Release function
 * @throws {Error} If lock wait times out
 */
export async function acquireLock(key, timeoutMs = LOCK_TIMEOUT_MS) {
  let entry = locks.get(key);

  if (!entry) {
    entry = { queue: Promise.resolve(), count: 0 };
    locks.set(key, entry);
  }

  entry.count++;

  let resolve;
  let timeoutId;

  const waitPromise = new Promise((res, rej) => {
    resolve = res;
    timeoutId = setTimeout(() => {
      rej(new Error(`Lock timeout for key: ${key.slice(0, 8)}...`));
    }, timeoutMs);
  });

  // Chain onto the queue
  const previousQueue = entry.queue;
  let released = false;

  const release = () => {
    if (released) return;
    released = true;
    clearTimeout(timeoutId);
    entry.count--;
    if (entry.count === 0) {
      locks.delete(key);
    }
    resolve();
  };

  // Wait for previous operations to complete
  entry.queue = previousQueue.then(() => waitPromise).catch(() => {});

  await previousQueue;
  clearTimeout(timeoutId);

  return release;
}
