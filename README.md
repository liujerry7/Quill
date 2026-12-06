# Quill

Handwritten notes on a drawing tablet. Claude reads the ink, and Quill saves the
transcription to Lifeline, filed on the thing in your World it is about. Electron + Vite +
React + TypeScript, with a tldraw canvas.

## Install

Download `Quill-Setup-<version>.exe` from the latest
[release](https://github.com/liujerry7/Quill/releases/latest) and run it. Windows may warn about
an unknown publisher the first time, since the installer isn't code-signed: choose "More info",
then "Run anyway".

On first launch Quill asks for its keys: **Open .env** opens `%APPDATA%\quill\.env`; fill it in,
save, and press **Restart**.

**Updates are automatic.** Every push to `main` builds a new release (GitHub Actions,
`.github/workflows/release.yml`). When Quill opens it checks for one, downloads it in the
background and offers **Restart to update**; ignore that and it installs the next time Quill quits.

## Develop

```
npm install      # postinstall fetches the Electron binary
npm run dev      # the app, with hot reload; keys come from this folder's .env
npm run check    # typecheck + build
npm run dist     # build the installer locally into dist/ (publishes nothing)
```

Only one Quill runs per data folder, so with the installed app open, `npm run dev` just brings
it to the front. Close it first (or use `QUILL_USER_DATA`, below) to run from source.

## Where notes live

Pages autosave (400 ms after the last change, and again before the window closes) to
`%APPDATA%\quill\pages\`:

- `index.json` — page names and the page that was open last
- `<id>.json` — that page's ink (a tldraw document snapshot)
- `<id>.md` — that page's transcript
- `trash\<id>.json` — deleted pages, kept in case of a slip

**Writing:** Quill reads the whole page by itself about 4 seconds after the pen rests, and the
read becomes the page's transcript (the **Transcript** button shows it; it's hidden by default).
Edit the transcript by hand and auto-read pauses for that page so it never overwrites your
corrections; **File ▸ Read page now** replaces it with a fresh read and resumes. Each read sends
the page image to Claude, so it costs a little per pause. **File ▸ Paper** sets plain, lined or
graph paper per page (new pages take the last one chosen); the lines aren't part of what Claude
reads. Pen strokes are thinner than tldraw's at every size (S is a fine tip). The **brush eraser**
(first in the toolbar, Shift+E) rubs out only the ink under its circle, cutting a stroke in two
where it passes through; tldraw's own eraser (E) still deletes whole strokes. **Check work** (the ✓ in a dashed box, first in the toolbar, or Shift+C) checks a problem you've
worked: drag a box over the problem and your working, with your final answer boxed by hand.
Claude solves it itself first (up to textbook calculus and differential equations, checking its
own answer and counting equivalent forms as right), then marks your work in red pen (a dashed
box round each mistake with a short note, a green tick by a correct answer) and puts each
correction under its line in the transcript preview. What it found sits under that preview — a
verdict, what went right, the first mistake and why, and a correct solution — so a check opens
the **Transcript** panel. Stuck? Write **?** under a problem instead of working and check that:
Claude walks you through it step by step there and leaves a blue note by the ?. Each problem
keeps its own check (checking the same area again replaces it, and **×** on a check removes it
and its marks). Claude never reads the marks
as your writing, and the transcript itself, and what's saved to Lifeline, stay as you wrote them.
Checks are kept with the page (`pages/<id>.check.json`).

**Snip a problem** (the [?] button in the toolbar, or **Ctrl+Alt+Q** from any app) solves a problem
straight from your textbook on screen: a PDF, a web page, an e-book. From the toolbar Quill
minimizes so the textbook shows; drag a box over the problem (Esc cancels). A small window opens
beside it, on top, with Claude's worked solution as it's written (the method, the steps and why,
the answer boxed, and how it was checked). **Add to notes** puts the problem and the solution, as
pictures, at the bottom of the page open in Quill and brings Quill back; **Copy** copies the
solution as Markdown with LaTeX. The screenshot goes to Claude only after you've drawn the box,
and only that box.

The page scrolls with the bar down the canvas's right edge (drag it, or tap the track for a screen
at a time), where the sidebar's and the transcript's bars are; they all look the same. New pages
come from the **+** on any thing's row or **File ▸ New page**; **✎** renames a page and **×**
deletes it (into Quill's trash folder). The **«** at the top of the sidebar hides it to a rail.

Markdown files can sit in a folder beside pages (drop `.md` files onto the window). They're labelled **MD** and open read-only in the content window, read fresh from disk
each time. Quill only remembers where they are (`%APPDATA%\quill\markdown.json`); removing one
from Quill leaves the file alone.

## Lifeline

Quill is an MCP client of Lifeline's own `/mcp` endpoint. It needs Lifeline's `list_things` tool
(the World's things, with their kind, where each sits, and the projects it is linked to); an older
Lifeline says so in the sidebar instead of showing folders. Put
`LIFELINE_URL` and `LIFELINE_TOKEN` in Quill's `.env` (Settings ▸ AI access in Lifeline gives both;
the token needs read-and-write). Then:

- **The sidebar is Lifeline's World.** Lifeline is organised around objects and verbs, and its
  World page lists its **things** — noun entities, one per particular object (Home, a course, a
  piece of software), each sitting inside another. Those are Quill's folders, nested the same way.
  Each opens (tap the row) to the Quill pages filed on it and the things inside it, with a **+**
  on the right for a new page there. Search finds any thing. Quill only reads the World; it never
  renames, moves or deletes anything in it. The list is cached, so it still shows offline.
  Pages filed before this — when folders were Lifeline projects — show on whichever thing owns
  that project; if none does, they sit in **Unfiled**, the page bar says "Not on a thing yet",
  and saving still updates their old doc until you move them onto one (**File ▸ Move to a
  thing…**).
- **Context:** on launch Quill opens the thing the clock running in Lifeline is on, through that
  clock's project.
- **File ▸ Save to Lifeline** makes a doc from the page's transcript, and later saves update that
  same doc. A Lifeline doc lives in a *project*, so the page's thing lends its own: the doc is
  filed in the first project linked to that thing (`set_project_words things` in Lifeline links
  them). A thing with no project can't take a doc yet, and Quill says so. Ink colour carries meaning when Claude reads a page: black is notes and practice problems,
  **green** is to-dos, and **red** is your own questions, ideas, guesses and thoughts (written as
  quotes labelled Question, Idea, Guess or Thought). Green ink, or anything labelled **TODO** (`TODO: email the TA`, or a
  `TODO` heading over a list) also becomes a to-do in that project. A to-do already added from
  the page, or already in the project under the same name, isn't added again. If the doc was edited in Lifeline since, Quill asks
  before replacing it. (Lifeline has no uploads, so the ink stays local.)

## Testing

Point a test run at a scratch data folder so it never touches real notes:
`QUILL_USER_DATA=<some temp dir> npm run dev`.

## Status

- [x] Step 1: canvas, pen pressure, autosave, page list
- [x] Step 2: Read handwriting with Claude (main process holds the key)
- [x] Step 3: Lifeline's World things as folders, docs view, Save to Lifeline
- [x] Windows installer with automatic updates from GitHub Releases

`npm run dev` has tldraw fully unlocked. Release builds read a tldraw license key (a free hobby
key is fine) from the `TLDRAW_LICENSE_KEY` repository secret; without one the canvas runs
unlicensed.
