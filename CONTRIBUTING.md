# Contributing to SolversScope

Thank you for your interest in contributing to **SolversScope**! This project is custom-developed for **FTC Team 23511 Seattle Solvers**. To ensure that SolversScope remains reliable for all team members and simulations, we have established a set of guidelines for contributions.

Please remember to behave with **Gracious Professionalism** in all interactions.

## General Contribution Rules

- **Reliability is Paramount:** SolversScope is a critical diagnostic and simulation tool. Changes must not break existing visualization capabilities or log parsing.
- **Backward Compatibility:** Changes should support existing log formats and configurations where possible.
- **Platform Parity:** SolversScope runs as a desktop application (Windows and macOS; the last Linux build is v1.1.0).
- **Documentation:** Most code changes require corresponding updates.

## Development Setup

SolversScope is a Node.js application using Electron and TypeScript, featuring a 6-DoF physics engine and the Drive Competition driving game (WASD to move, arrow keys to turn), and a Drive Sim that runs your own TeleOp code for FTC Team 23511 Seattle Solvers.

1. **Node.js Version:** Ensure you have Node.js installed (LTS version recommended).
2. **Clone the Repository:**
```bash
# clone the SolversScope repository, then:
cd SolversScope
```
3. **Install Dependencies & Start:**
```bash
npm install
npm run ask:engine
npm run compile
npm start
```

## License

By contributing, you agree that your work is shared under SolversScope's license, the [GNU AGPL, version 3 or later](LICENSE).
