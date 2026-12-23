// One JSON value per line, one question at a time. Both ends give up on a line that is too long.
export const PROTOCOL = 1;
export const UP = 64 * 1024;              // Mac to cloud: states and codes only.
export const DOWN = 8 * 1024 * 1024;      // Cloud to Mac: one file of at most 5 MiB as base64.

export function onLines(stream, limit, take, broken) {
  let parts = [], size = 0;
  stream.on('data', chunk => {
    for (let at; (at = chunk.indexOf(10)) >= 0; chunk = chunk.subarray(at + 1)) {
      if (size + at > limit) return stop();
      const text = Buffer.concat([...parts, chunk.subarray(0, at)]).toString('utf8');
      parts = []; size = 0;
      let value;
      try { value = JSON.parse(text); } catch { return stop(); }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return stop();
      take(value);
    }
    parts.push(chunk); size += chunk.length;
    if (size > limit) stop();
  });
  function stop() { stream.removeAllListeners('data'); stream.destroy(); parts = []; broken(); }
}
