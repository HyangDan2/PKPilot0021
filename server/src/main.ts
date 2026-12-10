const [command, id] = process.argv.slice(2);
try {
  if (command === 'api') await (await import('./api')).serve();
  else if (command === 'worker') await (await import('./worker')).worker();
  else if (command === 'render' && id) await (await import('./worker')).render(id);
  else throw new Error('Usage: node sonalux.mjs api | worker');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
