// Child process for duplicate and crash tests: worker.cjs <ledger> <race|hang>
const { ledger, job, padded, peer } = require('./support.cjs');

const [file, mode] = process.argv.slice(2);
const { call, count } = peer();
process.once('message', async () => {
  const store = ledger(file);
  const media = mode === 'hang' ? [padded(8 * 1024 * 1024)] : job.media;
  if (mode === 'hang') {
    // The transfer yields through setImmediate after each chunk. Stop it for good part-way.
    const { setImmediate: next } = global;
    let yields = 0;
    global.setImmediate = (...args) => ++yields < 40 ? next(...args) : undefined;
    setInterval(() => {}, 1000);
  }
  try {
    const run = await store.run({ ...job, media }, call);
    process.send({ status: run.status, post: run.post, tabs: count('new_tab') });
  } catch (error) {
    process.send({ error: error.message });
  } finally {
    store.close();
    process.disconnect();
  }
});
process.send('ready');
