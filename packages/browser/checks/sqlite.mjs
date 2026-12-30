// Exercise the built worker as a separate site with no account or server API.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { chromium, webkit } from 'playwright';

const module = await readFile(process.argv[2]);
const worker = `
  import { local } from './worker.js'
  function checked({data,error}) { if(error) throw Error(error.message); return data }
  let db
  self.onmessage = async ({ data: action }) => {
    try {
      if (action === 'race') {
        db = checked(await local.sqlite('fresh'))
        checked(db.exec('CREATE TABLE search(title TEXT)'))
        checked(db.run('INSERT INTO search VALUES (?)', ['winner']))
      } else if (action === 'hold') {
        db = checked(await local.sqlite('tasks'))
        checked(db.exec('CREATE TABLE search(title TEXT)'))
        checked(db.run('INSERT INTO search VALUES (?)', ['Buy milk']))
        const refusal = { data: null, error: { name: 'Rejected', key: 'draft' } }
        const result = db.transaction(tx => {
          tx.run('INSERT INTO search VALUES (?)', ['draft'])
          return refusal
        })
        if (result !== refusal || checked(db.all('SELECT * FROM search')).length !== 1)
          throw Error('Returned error did not roll back')
        const queue = checked(await local.sqlite('queue'))
        checked(queue.exec('CREATE TABLE pending(id INTEGER)'))
        checked(queue.run('INSERT INTO pending VALUES (42)'))
        checked(queue.close())
      } else if (action === 'close') {
        checked(db.close())
        checked(db.close())
      } else if (action === 'cycle') {
        const file = checked(await local.sqlite('cycle'))
        checked(file.exec('CREATE TABLE example(id INTEGER)'))
        checked(file.close())
        checked(await local.removeSqlite('cycle'))
      } else if (action === 'clear') {
        checked(await local.removeSqlite('tasks'))
      } else {
        const file = checked(await local.sqlite(action))
        let result
        try {
          result = checked(file.get("SELECT name FROM sqlite_schema WHERE type='table'"))
            ? checked(file.get(action !== 'queue' ? 'SELECT title FROM search' : 'SELECT id FROM pending'))
            : null
        } finally { checked(file.close()) }
        postMessage(result)
        return
      }
      postMessage('ok')
    } catch (e) { postMessage({ error: e.message }) }
  }
`;
for (const engine of [chromium, webkit]) {
	test(
		engine.name() + ' keeps two independent OPFS files across worker restarts',
		{ timeout: 30000 },
		async (t) => {
			const server = createServer((req, res) => {
				if (req.url === '/')
					return res
						.writeHead(200, { 'Content-Type': 'text/html' })
						.end('<title>Tasks</title>');
				res
					.writeHead(200, { 'Content-Type': 'text/javascript' })
					.end(req.url === '/worker.js' ? module : worker);
			});
			server.listen(0, '127.0.0.1');
			t.after(() => server.close());
			await once(server, 'listening');
			const browser = await engine.launchPersistentContext('');
			t.after(() => browser.close());
			const page = await browser.newPage();
			await page.goto('http://127.0.0.1:' + server.address().port);
			const run = (id, action) =>
				page.evaluate(
					([id, action]) =>
						new Promise((resolve, reject) => {
							const w = (window[id] ??= new Worker('/tasks.js', {
								type: 'module',
							}));
							w.onerror = (e) => reject(Error(e.message));
							w.onmessage = (e) => resolve(e.data);
							w.postMessage(action);
						}),
					[id, action],
				);
			assert.match(
				(await run('firstWorker', '../tasks')).error,
				/Invalid SQLite/,
			);
			assert.equal(await run('firstWorker', 'cycle'), 'ok');
			assert.equal(await run('firstWorker', 'hold'), 'ok');
			assert.match((await run('firstWorker', 'clear')).error, /already open/);
			assert.ok((await run('secondWorker', 'tasks')).error);
			assert.ok((await run('secondWorker', 'clear')).error);
			assert.equal(await run('firstWorker', 'close'), 'ok');
			assert.deepEqual(await run('secondWorker', 'tasks'), {
				title: 'Buy milk',
			});
			assert.deepEqual(await run('firstWorker', 'tasks'), {
				title: 'Buy milk',
			});
			// On an empty directory there are no existing OPFS handles to lock.
			const workers = ['firstWorker', 'secondWorker'];
			const race = await Promise.all(workers.map((id) => run(id, 'race')));
			assert.equal(race.filter((answer) => answer === 'ok').length, 1);
			assert.equal(await run(workers[race.indexOf('ok')], 'close'), 'ok');
			assert.deepEqual(await run('reader', 'fresh'), { title: 'winner' });
			await page.reload();
			assert.deepEqual(await run('freshWorker', 'tasks'), {
				title: 'Buy milk',
			});
			// A second worker can clear storage after the owner releases it.
			await page.evaluate(async () => {
				const root = await navigator.storage.getDirectory();
				const dir = await root.getDirectoryHandle('epicenter-sqlite-tasks');
				await dir.getFileHandle('unrelated.txt', { create: true });
			});
			assert.equal(await run('otherWorker', 'clear'), 'ok');
			assert.equal(await run('freshWorker', 'tasks'), null);
			assert.deepEqual(await run('freshWorker', 'queue'), { id: 42 });
			await page.evaluate(async () => {
				const root = await navigator.storage.getDirectory();
				const dir = await root.getDirectoryHandle('epicenter-sqlite-tasks');
				await dir.getFileHandle('unrelated.txt');
			});
		},
	);
}
