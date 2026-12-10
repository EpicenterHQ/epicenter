#!/usr/bin/env -S bun --no-install --no-env-file
/**
 * The `epicenter` command. A home depends on `@epicenter/core`, so
 * `bun install` puts this in its `node_modules/.bin`. The exit code is set,
 * never forced, so stdout drains before the process ends.
 *
 * `--no-env-file` keeps Bun from reading a `.env`: Bun reads one only from
 * the folder a process starts in and never lets it replace a variable
 * already set, so what serve read would depend on where it started and
 * would go stale across a restart. The flags apply only when this file is
 * run as a program; `bun <this file> serve` must pass them itself.
 */
import { runCli } from './cli.js';

void runCli(Bun.argv.slice(2)).then((code) => {
	process.exitCode = code;
});
