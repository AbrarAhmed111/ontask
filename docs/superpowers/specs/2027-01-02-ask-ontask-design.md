# A better Ask OnTask

Date: 2027-01-02. Status: approved and built on 2027-01-02. The scope (all six parts, actions last) was chosen by
the user on 2027-01-02.

## Why

The user asked for big improvements to the AI and its UX after two bad answers:

| Asked | Answered | Cause |
|---|---|---|
| "how are you?" | A report of open tasks | The instructions treat every message as a question about workspace data. |
| "how can i leave?" | "I cannot see that in this workspace." | The model is told nothing about the app, and is told to say this when the facts lack an answer. |

The answer also arrives all at once after "Looking…", is plain text, sits in a small dialog reached
only through search or Reports, and is gone after a reload.

**Goal:** people can type anything a colleague who knows OnTask could answer, and get a useful reply
with a next step.

**It has failed if** it states something untrue about the work, describes a button that does not
exist, or changes anything without a click.

**Not part of this:** reading messages, notes files or code; questions across workspaces; chats saved
on the server or shared; voice; deleting, blocking or editing anything beyond the four actions below;
several actions from one request.

## Approaches

1. **Improve the instructions only.** Small and fast to ship. It fixes small talk, but the model still
   knows nothing about the app, and the experience stays the same.
2. **Give the model tools and let it search in rounds.** Most flexible. Every round adds a wait, and
   the small fallback models call tools less reliably.
3. **One call, with better material and a structured ending (chosen).** The database still picks the
   facts. The model also gets a guide to the app, writes its answer as text, and ends with a short
   block for follow-up questions or a proposed action. It keeps today's speed and checks, and works
   with every provider already set up.

## 1. Natural replies

- Greetings, thanks and small talk get one or two friendly sentences and an offer to help. No tasks
  are listed unless asked for.
- The answer matches the size of the question: one line for a simple fact, a short list for several.
- When a question could mean two things, it gives the likelier answer and names the other. "How can I
  leave?" means leaving the workspace.
- "I cannot see that" is only for facts about the work that are really missing. It then says what is
  known and who or which page could help.
- Questions unrelated to work get a short, polite answer that leads back to OnTask. It does not give
  medical, legal or financial advice.
- It answers in the language of the question.

## 2. App help

- A new guide, `web/src/lib/ai/appGuide.ts`, holds about 40 short entries: what it is, the steps, who
  may do it, and where it is. It covers every page and the common settings.
- The server sends only what fits the asker's role and the workspace's switches. A Member is not told
  how to delete the workspace. An Owner who wants to leave is told to hand it over first.
- Each place has a reference (`[[a3]]`), like tasks do today. The page turns it into a button such as
  **Open settings**, so a model cannot invent a link.
- The guide goes at the start of the request and is the same for everybody with the same role, so
  providers that cache can reuse it. Limit: 1,800 tokens.
- A test checks that every place leads to a real page or settings tab. Changing a menu name means
  changing the guide; the README will say so.

## 3. Better thinking

- **Quick questions** use today's order of models, the fast one first.
- **Harder questions** (why, what first, compare, plan, summarise, risk) try the larger Groq model
  (`openai/gpt-oss-120b`) first, then the normal order. The slow Gemini model stays last: it was
  measured at 13 to 27 seconds.
- Simple word rules choose, which costs no extra call. If the fast model finds a question too hard, or
  it is in a language the rules miss, it can answer with one marker that passes it to the larger one.
- A fixed set of about 40 questions over a made-up workspace is run against both models before
  release: small talk, app help per role, facts, priorities, missing facts, follow-ups, other
  languages, instructions hidden in task titles, and actions. If the larger model is not clearly
  better on the hard ones, everything stays on the fast one.
- No new provider account is needed.

## 4. Useful answers

- A list line that is about one task shows as a row: title, status, due date, people. Late is marked.
  What the line says besides the title, such as why it comes first, stands under it.
  The details come from the same facts the database returned, never from the model.
- Clicking a row opens the task in the side panel of the Tasks page. The chat stays open.
- Tasks, Goals and Projects named inside a sentence remain links.
- Two or three follow-up questions show under the newest answer only. Clicking one asks it. None show
  after small talk or a proposed action.

## 5. Better chat

```
Desktop                                       Phone
+--------------------------+---------------+  +------------------+
| page, still usable       | Ask OnTask  x |  | <  Ask OnTask    |
|                          |  how can I    |  |                  |
|                          |       leave?  |  |  (whole screen)  |
|                          | Open Settings |  |                  |
|                          | and choose... |  |                  |
|                          | [Open settings]|  |                  |
|                          | Copy  Again   |  |                  |
|                          | (What is late?)|  |                  |
|                          | [Ask more...] |  | [Ask more...]    |
+--------------------------+---------------+  +------------------+
```

- **Opening:** an Ask button in the top bar of every workspace page. Search (Ctrl+K) and Reports open
  the same panel. It is hidden when AI features are off.
- **Desktop:** a panel on the right, 420 px wide. The page beside it stays usable and the panel stays
  open from page to page. The page narrows where there is room (1280 px and up); below that the panel
  lies over it. The floating chat buttons move left of it.
- **Phone:** the whole screen, above the keyboard. The Android Back button closes it. Opening a link
  closes it, and the conversation is there on return.
- **Writing:** text appears line by line. Each line is checked before it is shown, so nothing visible
  is taken back. The send button becomes **Stop** meanwhile; what is already there stays.
- **Under an answer:** Copy (with real titles) and, on the newest one, Try again.
- **Empty chat:** four example questions. Two are about the work, one about the app, one is an action.
- **Kept on the device:** the last 30 turns for each person and workspace, for 30 days, in the
  existing local store. Signing out, switching account or losing the workspace removes them. "Start
  over" deletes them at once. Nothing is stored on the server.
- Works by keyboard and screen reader, in dark mode, and without movement for those who turned that
  off. A screen reader hears the finished answer once, not every line.

## 6. Actions with your OK (built last)

| Asked | The card shows | Button |
|---|---|---|
| "Remind me to call Sara Friday" | Title, due date, time, reminder, people, priority, Goal | **Add task** |
| "Move the report to Monday" | Task, old date and new date | **Change date** |
| "Give the report to Sara" | Task, people now and people after | **Assign** |
| "I finished the report" | Task, and who else still has a part | **Mark done** |

- The model only proposes. **Nothing is saved until the button is pressed.** Cancel drops the card.
- A new task is for the asker unless somebody else is named. In the personal workspace it is theirs.
- Every field of a new task can be changed on the card. Dates show the weekday and the full date.
- "Remind me" sets a due date and a reminder: on the day, or at the time if one was given.
- Assigning adds people. It replaces them only when the person asks for that ("instead of Omar").
- Mark done finishes the asker's own part, as it does elsewhere. The card says so when others are on
  the task. A blocked task cannot be finished, and the answer says why instead.
- When it is unclear which task or person is meant, it asks and shows no card.
- Saving uses the person's own session and the same database functions as the rest of the app, so their
  permissions decide. If the database refuses, the card shows the reason.
- The card reads the task again before saving. If it changed since, it shows the new state and asks
  again. A button works once; after a reload, a card that was not used is shown as expired.
- A saved card says what was done and links to the task. The next question knows it, so "make it
  Monday instead" works.
- Anything else it is asked to do gets the steps from the app guide.

## How it works

1. `POST /api/ask` reads the facts with the asker's session, as today, adds the guide for their role,
   and calls a new service address, `/api/ask/stream`.
2. The model writes plain text, then a line `===` and a small JSON block: `follow_ups` and `action`.
3. The service passes on each finished line that holds no unknown reference or number. A bad line
   stops the output and the model gets one chance to go on from the last good line. If that fails too,
   the good lines stay; with none, the person sees the "not available" message and Try again.
4. A broken JSON block is dropped and the answer stays. An action is checked twice, in the service and
   on the site: known kind, known task and people, a real date, a title of sensible length.
5. The site sends the browser one JSON message per line: `text`, `rows`, `follow_ups`, `action`,
   `done` or `error`.

- **No database change.** `ask_facts` already holds what the rows need, and the limit of 40 questions
  an hour stays. Try again and a follow-up count as questions.
- The old `/api/ask` of the service stays for one release, so the two Vercel projects can go live in
  either order.
- **Hidden instructions** in a task title stay data. They cannot do harm by themselves, because only
  a click saves, and the card shows everything that will be saved.
- **Privacy:** people still reach the model as references. What is sent does not widen. The privacy
  page gets one line about the chat kept on the device and about proposed tasks.

## Order of building

1. Check that text streams through the deployed Python service. If Vercel holds it back, answers
   arrive whole and everything else here stays as designed.
2. Parts 1 to 3 with the question set.
3. Part 4, then part 5.
4. Part 6.

Each step works by itself. The work starts from the current branch. It has unsaved page changes in 16
files, two of which (the top bar and the Reports page) this also changes; they stay as they are and are
committed separately.

## Done when

- Both questions from the screenshot get the answers described here.
- In the question set: no untrue fact, no invented button, and no card without a request for one.
- First words: about 2 seconds for quick and 4 for harder questions. This is a target; today's whole
  answer was measured at 2.7 to 3.1 seconds in a small workspace.
- Every action is tried as Owner, Member without permission, and in the personal workspace.
- Service, unit and type checks pass, and a real browser run covers desktop, phone size and dark mode.
  Real phones are not covered by that.

## Left to the builder

Wording, icons, spacing, file layout, and the exact word rules for harder questions.
