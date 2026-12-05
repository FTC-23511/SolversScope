---
sidebar_position: 1
---

# 📦 Installation

SolversScope is published by FTC Team 23511 Seattle Solvers on the project's [Releases page](https://github.com/theBestJavaDev/SolversScope/releases). Everything is inside the installer: the fields, the sim field with tipping HIVEs, the stock robots, joysticks, layouts and textures. Nothing else needs to be downloaded or set up.

## Mac (Apple Silicon)

1. Download [`SolversScope-Mac.dmg`](https://github.com/theBestJavaDev/SolversScope/releases/latest/download/SolversScope-Mac.dmg).
2. Open it and drag SolversScope to **Applications**.
3. The first time, **right-click SolversScope and choose Open**. The app is not notarized, so a normal double-click is blocked.

Intel Macs are not supported by the published DMG.

## Windows (64-bit)

1. Download [`SolversScope-Windows.exe`](https://github.com/theBestJavaDev/SolversScope/releases/latest/download/SolversScope-Windows.exe).
2. Run it. If SmartScreen warns, click **More info**, then **Run anyway** (the installer is not code-signed).
3. It installs for your user only and needs no administrator rights.

## Updates

SolversScope does not check for updates. To update, download the newest installer from the Releases page and install it over the old one. Your settings and any robots you added are kept.

## Run from source

For development, or to build your own installer, see the project README (Node.js and Git are required). The official FTC field and the sim field are FIRST CAD and are not in the repository: copy the `lite/static/bundledAssets` folder from a teammate before running.

## Your robot

The Seattle Solvers robot CAD is included. To use a different robot, add its `.glb` with **File → Import Robot CAD…**; the setup guide (`setup.md`) walks through exporting it.

:::note
Linux installers are not published.
:::
