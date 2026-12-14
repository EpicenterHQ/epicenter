# TypeScript API review

Start with a real call. Pick the questions that explain where the caller has
to do extra work. A clear answer can be a reason to keep the design.

| When you see | Ask |
| --- | --- |
| A boolean flag | Does the caller know which operation it wants? Would naming it make the call clearer? |
| An optional property | What does leaving it out mean? Is that different from passing `undefined`? |
| A discriminator | If you removed the tag, which cases would become indistinguishable? |
| Mutually exclusive inputs | Could callers supply one operation that covers both cases? |
| A generic parameter | Which values must agree on a type? What inference would you lose without it? |
| A type assertion | Where did the information get lost? If the value came from outside, who checked it? |
| A wrapper | What responsibility would fall to each caller if you removed it? |
| A repeated switch | Are callers making the same decision or using the same cases for different purposes? |
| A utility type | What would drift if you wrote the types by hand? Can you still read the result on hover? |
