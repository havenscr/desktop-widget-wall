# Ridgeline

<img src="docs/readme/desk.webp" width="830" alt="A desk with a wide, low screen under the main monitor. On it, Ridgeline shows the day going by from dawn to night.">

Ridgeline is a Windows app for the wide, low screen that sits under your main monitor. It keeps your day in one place: meetings, tasks, music, lights and the coding agents you have running.

[Download for Windows](../../releases) · [What works, and when](#what-works-and-when) · [Privacy](PRIVACY.md)

## The tabs

<table align="left"><tr><td>
<img src="docs/readme/work.webp" width="380" alt="The Work tab: a task due today is ticked off, above a row of shortcut keys"><br>
<b>Work.</b> Tasks due today, shortcut keys<br>and what each coding agent is doing.
</td></tr></table>
<table align="left"><tr><td>
<img src="docs/readme/home.webp" width="380" alt="The Home tab: the Evening mood is picked while the sun sets over the skyline"><br>
<b>Home.</b> Room moods, speakers and lights,<br>with the sun going down behind them.
</td></tr></table>
<br clear="all">

<table align="left"><tr><td>
<img src="docs/readme/unwind.webp" width="380" alt="The Unwind tab: a concert plays on a drive-in cinema screen at night"><br>
<b>Unwind.</b> Music, or a video on Watt<br>the sheep's drive-in screen.
</td></tr></table>
<table align="left"><tr><td>
<img src="docs/readme/meet.webp" width="380" alt="The Meet tab: Do Not Disturb is switched on for a meeting, next to its Join key"><br>
<b>Meet.</b> Join the call, see who said yes<br>and stay undisturbed until it ends.
</td></tr></table>
<br clear="all">

<table align="left"><tr><td>
<img src="docs/readme/on-air.webp" width="380" alt="The On Air tab: the studio view changes to two people and a moment is marked"><br>
<b>On Air.</b> Switch views, mark a moment<br>and set the lights during a show.
</td></tr></table>
<table align="left"><tr><td>
<img src="docs/readme/shelf.webp" width="380" alt="The Shelf tab: two recent screenshots are opened one after the other"><br>
<b>Shelf.</b> Recent files and screenshots,<br>ready to copy or open.
</td></tr></table>
<br clear="all">

<table align="left"><tr><td>
<img src="docs/readme/tasks.webp" width="380" alt="The Tasks tab: the pointer moves over the Important lane and it grows to show more tasks"><br>
<b>Tasks.</b> Every open task in four lanes.<br>Point at a lane and it grows.
</td></tr></table>
<table align="left"><tr><td>
<img src="docs/readme/zen.webp" width="380" alt="The Zen tab: Breathe in and Breathe out count down under a full moon"><br>
<b>Zen.</b> A breathing timer<br>over the mountains at night.
</td></tr></table>
<br clear="all">

Every picture on this page shows made-up sample data.

## What works, and when

Nothing has to be connected. Home, Meet and Tasks stay hidden until you connect something they show.

| Works at once | After you connect it |
|---|---|
| Clock, sun and weather for your town | Meetings and the day line: a Microsoft 365 calendar |
| Focus timer and Zen | Playlists and search: Spotify or YouTube |
| What is playing on the PC, with pause and skip | Live chat on On Air: YouTube |
| A YouTube or Twitch link that you paste, on the drive-in screen | Key lights: Elgato, by their address |
| Processor, graphics and memory use | Room moods, speakers and room lights: your own home service |
| Recent files, and screenshots if you use [ShareX](https://getsharex.com) | Tasks, coding agents and meeting briefs: your own services |

- **Calendar, Spotify and YouTube** need a client ID that you register once with Microsoft, Spotify or Google. YouTube is set up inside the app (**Tools**, **Accounts**). Calendar and Spotify each use a small settings file.
- **"Your own service"** means a web service that you run. This repository holds the Ridgeline side only, not those services.

The settings files are described in [Developing Ridgeline](docs/DEVELOPING.md#architecture-in-brief).

## What you need

- Windows 10 or 11, 64-bit (x64).
- A strip display of 2560 by 720. That is the size it is drawn for. Without one, Ridgeline opens on the monitor that is least tall and scales to fit.

## Install

1. Download the setup file from [Releases](../../releases) and run it. It installs for you only and needs no administrator rights.
2. Windows may show a warning the first time, because the setup file has no paid signing certificate. Choose **More info**, then **Run anyway**.
3. Press **Tools** on the wall, open **Location** and pick your town, so the sun and the weather match your sky.

To close Ridgeline, right-click its icon beside the Windows clock and choose **Quit**.

## Privacy

Ridgeline runs on your own PC. The project has no server and no accounts. Sign-ins are kept in Windows Credential Manager. [PRIVACY.md](PRIVACY.md) says what is read, kept and sent.

## Build from source

You need Node.js 22, the Rust stable toolchain and the Visual Studio C++ build tools.

```bash
npm ci                  # the Tauri CLI
npm --prefix wall ci    # front end dependencies
npm run dev             # run in development
npm run build           # build the installers (MSI and NSIS)
```

Ridgeline is built with Tauri (Rust) and a Vite, React and TypeScript front end. Tests, the sample data gallery and the release steps are in [Developing Ridgeline](docs/DEVELOPING.md).

## Archive

Widget Wall 1, the first version, is retired and gets no updates. Its last source is under the tag [widget-wall-1-final](../../tree/widget-wall-1-final).

## Licence

MIT, see [LICENSE](LICENSE). Third-party notices: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
