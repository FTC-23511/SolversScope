# 📸 Taking Cinematic Robot Shots with Claude Code & the SolversScope MCP Bridge

SolversScope includes a built-in **Model Context Protocol (MCP)** server bridge in `tools/solverscope-mcp`. It lets an AI assistant such as **Claude Code** direct SolversScope's cinematic renderer: set up camera shots, look at preview frames, revise them, and render the final clip to an `.mp4`. It reads replays you already have (for example a robot-code sim log) and renders them offline; it does not run your robot code.

The full reference (setup, security model, every tool, coordinate conventions, known limits) is in [`tools/solverscope-mcp/README.md`](https://github.com/theBestJavaDev/SolversScope/blob/main/tools/solverscope-mcp/README.md).

---

## 🛠️ 1. Set it up

From the repository root:

```bash
cd tools/solverscope-mcp && npm install && npm run build      # build the bridge (once)
cd ../..
claude mcp add --scope project --transport stdio solverscope -- node tools/solverscope-mcp/dist/index.js
npm run compile
npx electron bundles/main.js --cinematic-server <path to a .rlog>   # start SolversScope with the command server on
```

The log must produce a 3D Field tab (BioBuzz sim logs add one automatically). You also need **ffmpeg with libx264** to render clips; previews work without it. The command server only listens on `127.0.0.1` and needs a per-launch token.

---

## 🎬 2. Ask for shots

Once connected, describe the shot in plain language:

- *"Load AutoMax.rlog and give me an establishing wide shot, then a follow-chase of the robot starting at 8 seconds."*
- *"Show me a contact sheet of 6 frames between 8 and 12 seconds, then render the best two seconds at 1280x720, 30 fps, with motion blur."*
- *"Orbit the robot at a low angle for 4 seconds starting at the first shot."*

The assistant uses these tools: `get_scene`, `list_replays`, `load_replay`, `set_shot`, `preview_frame`, `preview_contact_sheet`, `render_clip`, `render_status`, `record_start`, `record_stop`. Shot types are static, dolly, crane, orbit and follow, plus presets (`establishing_wide`, `follow_chase`, `low_angle_hero`, `top_down`, `orbit_robot`, `crane_reveal`).

---

## ⚠️ 3. Good to know

- Renders are deterministic: frame `k` is drawn at exactly `start + k / fps`, and a preview matches the rendered frame.
- Game pieces do not roll or spin in offline renders (positions are exact).
- With the flag off, nothing listens and SolversScope behaves normally.
