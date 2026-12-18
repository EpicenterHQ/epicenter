# What can the browser already do?

Trace one interaction through these questions in order. Keep the user's
constraint in view. For example, someone wants to read a passage while
dictating. Their recording, draft and reply destination must survive a
slow load, a failed request and Back.

1. **Start with web standards.** Ask what became broadly available since
   the last time you solved this problem. Look up the capability in primary
   documentation and verify it on the target browsers when support matters.
   Could a function take a `File` or a `Request` and return a `Response`?
   Could HTTP validation replace a cache of your own, or CSS Grid place
   two views in one cell without measuring either? Name the code that can
   go and check what the browser still leaves to the app.
2. **Prefer small, independently useful pieces.** Show how two real callers
   could use the same function or component through ordinary arguments,
   props or slots. For instance, a recorder can hand a file to a composer
   while the reader changes documents. Keep the decision about where to
   send it with the caller. Reconsider a split that needs a flag for every
   new screen.
3. **Let agents construct the exceptional cases.** Ask what an agent can
   assemble from those pieces for this occasion. Comparing three openings
   may take one HTML document. Saving the chosen opening needs the editor's
   revision checks. Preserve the original and the decision in their durable
   home, even when the comparison is disposable.

Check the cost of the simpler design. A smaller implementation might ask
for an extra tap, download the same bytes twice or lose a draft. Show the
tradeoff and the smallest test that could change your recommendation.
