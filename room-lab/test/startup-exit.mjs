// Exercise the actual signal handler while the real database is initializing.
const timer = setInterval(() => {
  if (process.listenerCount('SIGINT') === 0) return;
  clearInterval(timer);
  process.emit('SIGINT');
}, 10);
await import('../src/main.mjs');
