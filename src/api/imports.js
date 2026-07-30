const wait = (milliseconds, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Import cancelled', 'AbortError'));
      },
      { once: true }
    );
  });

async function readJson(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.message || `Request failed (${response.status})`);
    error.code = body.error_code;
    throw error;
  }
  return body;
}

export async function getCapabilities() {
  const response = await fetch('/api/health', {
    headers: { Accept: 'application/json' }
  });
  return readJson(response);
}

export async function importYouTubeAudio(
  payload,
  { signal, onProgress = () => {} } = {}
) {
  const response = await fetch('/api/audio/import', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload),
    signal
  });
  const queued = await readJson(response);

  for (let attempt = 0; attempt < 300; attempt += 1) {
    await wait(1000, signal);
    const statusResponse = await fetch(`/api/audio/jobs/${queued.job_id}`, {
      headers: { Accept: 'application/json' },
      signal
    });
    const status = await readJson(statusResponse);
    onProgress(status);

    if (status.status === 'ready') return status;
    if (status.status === 'failed') {
      const error = new Error(status.message || 'Audio processing failed');
      error.code = status.error_code;
      throw error;
    }
  }

  const error = new Error('The import did not finish in time');
  error.code = 'IMPORT_TIMEOUT';
  throw error;
}
