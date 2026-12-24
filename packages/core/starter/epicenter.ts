import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import {
	defineAction,
	defineData,
	defineEpicenter,
	field,
	Ok,
	timeId,
} from '@epicenter/core';

mkdirSync(join(import.meta.dir, 'data/books'), { recursive: true });
const data = defineData(import.meta.dir, {
	books: {
		description: 'A book on my reading list',
		fields: { finished: field.boolean() },
	},
});

export default defineEpicenter({
	data,
	actions: {
		books: {
			description: 'My reading list',
			actions: {
				add: defineAction({
					description: 'Add a book by title',
					input: { title: field.text() },
					run: ({ title }) =>
						data.books.write(timeId(), {
							base: null,
							next: { body: title, fields: { finished: false } },
						}),
				}),
				list: defineAction({
					readOnly: true,
					description: 'List my books or report the first unreadable record',
					input: {},
					run: async () => {
						const books = await data.books.entries();
						return books.error ? books : Ok(books.data.map(([, book]) => book));
					},
				}),
			},
		},
	},
});
