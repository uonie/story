// Startup reads retry with backoff so a slow first connection or a short server restart does not end in an error.
export const LOAD_RETRY_DELAYS = Object.freeze([1000,3000,7000]);
export const LOAD_DEADLINE = 25000;
export const ATTEMPT_TIMEOUT = 12000;
const MIN_ATTEMPT = 1000;
const idempotent = new Set(['GET','HEAD']);
const transport = new Set(['unavailable','service_unavailable']);

// Why a request failed: 'timeout' (no answer in time), 'network' (no connection) or 'server' (restarting or erroring).
export function failureReason({timedOut = false, aborted = false, thrown = false, status, code} = {}) {
  if (thrown) return timedOut ? 'timeout' : aborted ? undefined : 'network';
  // 502/503/504 come from the proxy while the app restarts; other 5xx are transient server faults.
  if (status >= 500 || code === 'service_unavailable') return 'server';
  return undefined;
}

export const retryable = error => transport.has(error?.code) && ['timeout','network','server'].includes(error?.reason);

// One budget covers the whole startup sequence; each read gets its own backoff schedule within it.
export function loadBudget({deadline = LOAD_DEADLINE, delays = LOAD_RETRY_DELAYS, now = () => Date.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve,ms)), onRetry = () => {}} = {}) {
  const end = now() + deadline;
  return async function read(method, attempt) {
    if (!idempotent.has(method)) throw new TypeError(`${method} requests are never retried.`);
    for (let index = 0;; index++) {
      try { return await attempt(Math.min(ATTEMPT_TIMEOUT,Math.max(MIN_ATTEMPT,end-now()))); }
      catch (error) {
        const delay = delays[index];
        if (!retryable(error) || delay === undefined || end-now()-delay < MIN_ATTEMPT) throw error;
        onRetry(error,index+1,delay);
        await sleep(delay);
      }
    }
  };
}
