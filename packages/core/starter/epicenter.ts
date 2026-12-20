import {
	defineAction,
	defineData,
	defineEpicenter,
	field,
	Ok,
	partitionResults,
	timeId,
} from '@epicenter/core';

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
						data.books.create(timeId(), { body: title, finished: false }),
				}),
				list: defineAction({
					readOnly: true,
					description: 'List my books or report the first unreadable record',
					input: {},
					run: async () => {
						const { oks, errs } = partitionResults(await data.books.list());
						return errs.at(0) ?? Ok(oks.map((book) => book.data));
					},
				}),
			},
		},
	},
});
