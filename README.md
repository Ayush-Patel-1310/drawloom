<img src="public/img/mark.svg" width="56" alt="">

# Drawloom

**A design tool that runs on your own server. Draw screens, build components, click through the prototype and collect feedback, all in the browser.**

![The Drawloom editor with a four-screen mobile app open](docs/editor.png)

A drawloom is a hand loom for weaving patterned cloth: a few threads, repeated and combined, become something detailed. Components work the same way.

## Try it

You need Node 22.13 or newer. There is nothing to install and nothing to build.

```bash
git clone https://github.com/Ayush-Patel-1310/drawloom.git
cd drawloom
node server/index.js
```

Open http://localhost:4400 and enter the setup code printed in your terminal. That creates the first admin account. Then make a new file from the **Mobile app** template, which already has components, a dark mode and a linked prototype to poke at.

## What you can do with it

**Draw.** Frames, shapes, a pen tool, text, images, masks and boolean shapes. Auto layout with hug and fill, constraints, layout grids and snapping.

**Reuse.** Components with variants and per-instance overrides. Colour variables with modes, so one screen can be shown in light and dark.

**Prototype.** Click, hover, press and timed links, overlays, scrolling frames and smart animate. Share it with a view-only link that needs no account.

**Review.** Pin comments to a layer, mark a frame as ready or approved, and keep a list of decisions. Open comments can be turned into one prompt for an AI coding tool.

**Hand over.** Export PNG, JPG, SVG, PDF or a zip of everything. Inspect spacing and CSS. You can also bring in HTML screens and review them next to drawn ones.

Several people can edit the same file at once. `Ctrl K` searches every action.

| Prototype player | Dark theme |
|---|---|
| ![A prototype playing in the browser](docs/player.png) | ![The editor in its dark theme](docs/editor-dark.png) |

## How live editing works

When two people change the same thing in the same moment, they must not end up looking at different designs.

```mermaid
flowchart LR
  A[You drag a layer] --> P[Small patch]
  P --> S[Server puts all edits in one order]
  S --> Y[Your browser]
  S --> C[Everyone else]
```

A file is a flat list of layers, and every change is a small patch such as `{ "layer1": { "x": 40 } }`. Undo, saving and live updates all use that same patch.

Each browser keeps the server's copy, with its own unconfirmed edits applied on top. When someone else's edit arrives, it goes into the server's copy first and the affected layers are rebuilt. The server decides the order, so everybody lands on the same result.

| It could go wrong when… | What happens instead |
|---|---|
| The connection drops mid-edit | Edits wait in the open tab and are sent when it's back |
| The same save is sent twice | Each save has an ID, and repeats are ignored |
| Two people drag two frames into each other | The server undoes the move that would make a loop |
| Two people delete the last two pages | One page always stays |

One of the tests simulates three people editing at random with delayed messages and checks that they all finish with the same document.

## Choices and what they cost

| Choice | Why | Cost |
|---|---|---|
| No dependencies, no build step | It runs with one command, and there is little to keep updated | More code to maintain by hand |
| SVG for the canvas | The canvas, the player and the exports share one renderer | Very large files will probably slow down sooner than with WebGL |
| SQLite in a single process | A backup is one folder | It can't be spread over several servers |

## Run it for a team

With Docker:

```bash
docker build -t drawloom .
docker run -p 4400:4400 -v drawloom:/data drawloom
```

| Setting | Default | What it does |
|---|---|---|
| `PORT` | `4400` | Port to listen on |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` to accept other machines |
| `DATA_DIR` | `./data` | Where files, comments, images and accounts are stored |
| `PUBLIC_URL` | | Full address, needed behind a domain or proxy |
| `SETUP_CODE` | random | Code for creating the first admin |

Put it behind HTTPS before opening it to the internet. To back it up, stop the server and copy `DATA_DIR`. Invite people from the **People** page: you get a link to send them, because Drawloom doesn't send email.

## Finding your way around the code

```text
server/               pages, accounts, live updates, storage
public/js/model.js    the document: reading, editing, undo, components
public/js/patch.js    how changes are applied and merged
public/js/sync.js     sending and receiving live edits
public/js/layout.js   text size, auto layout, constraints
public/js/render.js   turns a document into SVG
public/js/canvas.js   drawing, selecting, dragging, zooming
public/js/play.js     the prototype player
test/                 run with: node --test
```

## Limits

- It can't open `.fig` files. Export SVG from the other tool and import that.
- One text layer has one style. There is no background blur, and variables hold colours only.
- There are no plugins and no whiteboard.
- It's made for a desktop browser. A narrow window leaves little room for the canvas.
- It hasn't been used by a team in production yet, and the Docker image hasn't been tested.

## Licence

There is no open-source licence yet, so please ask before reusing the code. The Inter font is included under the [SIL Open Font License](public/fonts/LICENCE.txt).

Built by [Ayush Patel](https://ayushpatel.co.in) with Claude Code.
