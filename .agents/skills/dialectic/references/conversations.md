# Example conversations

These illustrative conversations show how the agent and user agree on an
intent, articulate a vision, and work backward from it.

## Database settings: reconsider a stable handle

This conversation and app are hypothetical.

**User:** Changing the database settings means opening a new handle. Components
keep references to the old one. I'm thinking of a permanent wrapper that swaps
the underlying handle and reattaches subscriptions.

**Agent:** Here's how I understand the intent.

> Make changed settings take effect correctly while preserving the user's work.

**User:** Say “saved work.” These settings live on a separate page, and
the user will have finished editing before they get there. Their saved
data is what matters.

**Agent:** Here's the intent with that clarified.

> Make changed settings take effect while preserving the user's saved work.

**User:** That's right.

**Agent:** Here's what I picture.

> The user applies the settings. The app briefly reloads and opens with
> the new settings and all their saved work.

**User:** That's right. A brief reload is fine here. How would we make that
work?

**Agent:** We can use the app's normal startup path. It already opens the
database and gives components their handle.

```text
Save the settings
→ wait for saving to succeed
→ reload the page
→ normal startup opens the database with the new settings
```

To check the result, change the settings and verify that the app comes back
with the new settings and the same saved work.

## Blog writing: compare the rendered openings

This illustrative exchange draws on the blog-opening comparison discussed in
conversation `01a0c8c6-13fa-7903-9877-946764e5e8d3`. The wording and
follow-up are illustrative. The italicized actions stand in for screenshots.

> **Human:** We've revised the opening several times and I can't tell whether
> it's getting better. Can I see the versions side by side?
>
> **Agent:** Here's how I understand the intent.
>
> > Choose the opening that gives readers the clearest way into the idea.
>
> **Human:** That's right.
>
> **Agent:** Here's what I'd want you to see.
>
> > Three versions of the opening side by side as they'd appear on the blog,
> > each with the transition into the next section. You can read them the way
> > a reader would and see where each one lands you.
>
> **Human:** That's right. Show me that.
>
> *The agent renders all three openings on the blog and shows labeled previews
> together, including the transition into the next section.*
>
> **Agent:** The code-first version gets to a concrete example sooner. The
> ASCII-first version shows the whole chain before asking readers to follow
> the code. I'd start with code-first for someone skimming, but its longer
> code block pushes the explanation farther down the page.
>
> **Human:** Code-first is clearer, but now I see why the quote underneath
> feels repetitive. Keep the opening sentence and code. Try a shorter quote.
>
> *The agent changes only the quote, renders it in place, and shows the previous
> and revised previews together.*
>
> **Agent:** Here's the shorter quote in place. It explains the change from
> returning a result to acting on it, without repeating the opening rule.

The rendered comparison lets the user judge how the prose, code, quotation,
and spacing work together. Once the user chooses the opening sentence and code,
the next revision carries both forward.

## Wedding toast: find the crux when the user can't say what's wrong

This conversation is hypothetical.

**User:** I'm giving the toast at my sister's wedding. I have a lot of
stories but no idea what the toast is about.

**Agent:** Here's my first guess at the intent.

> You want to tell the room how far your sister has come.

**User:** Close, but that's not it. I can't tell you what's off.

**Agent:** So something in there is close, but it isn't the center. A few
questions to help find what is. Answer however it comes out; no need to go
in order.

1. Which matters more to you: how far she's come, or who she is with him?
2. What do you want the room to feel at the end?
3. If she said one thing to you afterward, what would you want it to be?

**User:** Hmm. Everyone's going to say how far she's come, that's kind of
the obvious one. I guess it's more like she's different around him?
Softer. She laughs more, like actually laughs. And I don't think she knows
I've noticed. I don't really care if people cry. I just want her to feel
like somebody saw it. If she came up after and said "I didn't know you saw
that," that would be it.

**Agent:** The crux sounds like this: you noticed something about her that
she doesn't know you noticed. So:

> You want your sister to know you've seen who she becomes around him.

**User:** Yes. That's it.

The user answered all three questions at once and out of order. The agent
didn't match answers to numbers. It found the crux in what the user said
("I don't think she knows I've noticed") and wrote the intent from the
user's own words.
