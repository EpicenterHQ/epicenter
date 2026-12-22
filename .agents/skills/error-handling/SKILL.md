---
name: error-handling
description: Describe a failure as one piece of data, pass it up whole, and show or record it only at the top of the program. Use when defining errors with defineErrors, calling code that can fail, deciding where a failure is shown or logged, or adding a log call.
---

# Error handling

A failure is one small piece of data. Pass it up whole until someone deals
with it. Whatever nobody deals with reaches the top of the program, and only
the top shows it or writes it down.

## One shape

A failure is JSON: a name, a message and fields, made with `defineErrors`.
It goes wherever JSON goes, across a boundary, into a log or onto a screen,
so put on it only what can go anywhere. A thrown `Error` can't, because it
turns into `{}`: read its message and leave it behind. A record, a
transcript or a key can't either: name where to find it.

```ts
import { defineErrors, extractErrorMessage, type InferErrors } from 'wellcrafted/error';
import { Err, tryAsync } from 'wellcrafted/result';

export const ImportError = defineErrors({
	NotReadable: ({ path, cause }: { path: string; cause: unknown }) => ({
		message: `Could not read ${path}: ${extractErrorMessage(cause)}`,
		path,
	}),
});
export type ImportError = InferErrors<typeof ImportError>;

const { data: text, error: readError } = await tryAsync({
	try: () => readFile(path, 'utf8'),
	catch: (cause) => ImportError.NotReadable({ path, cause }),
});
if (readError !== null) return Err(readError);
```

The key becomes the failure's `name`, and calling the variant returns an
`Err`. Wrap the one call that can fail, so the name says what went wrong.

Destructure a Result where you receive it, renaming `data` and `error`, and
check `error !== null`. Don't keep the Result in a variable and reach into
`.error`.

A bug is not a failure. Make a failure for what you expect can go wrong,
such as a missing file or a refused permission, and let anything else throw.

## One place

On the way up, a caller deals with a failure or returns it unchanged.
Dealing with it means retrying, falling back, or returning a failure of its
own when it knows something the lower one doesn't. Don't turn it into a
string, and don't log it and pass it on. Never leave a Result unread. It
doesn't throw, so its failure would be lost.

The top of the program is where a piece of work finishes: the screen that
started it, or `serve` answering a call. There the program can show the
failure, write it down, or act on it.

To show it, give the person its `message`. To act on it, branch on `name`;
when every name gets its own answer, use `switch (error.name)` with
`default: error satisfies never`, so a new name breaks the build until
someone handles it.

To write it down, pass the whole failure to `log.warn` when the work carried
on, or `log.error` when the work was lost. The program creates one logger
where it starts, with `createLogger` from `wellcrafted/logger`, and gives it
a sink: a function that puts each event where that program keeps its record,
as one line of JSON. `serve` writes to stderr.

Nothing below the top logs, prints or shows a toast.
