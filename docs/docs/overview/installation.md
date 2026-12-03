---
sidebar_position: 1
---

# 📦 Installation

The officially supported version of SolversScope is available directly from FTC Team 23511 Seattle Solvers or through the WPILib installer. Several unofficial distributions are also available.

## Seattle Solvers

### Downloads: Stable, Prerelease {#solvers-downloads}

Downloading SolversScope directly from FTC Team 23511 Seattle Solvers provides:

- The latest features and bug fixes before they are available through other channels.
- In-app alerts when a new version is available to download.
- A built-in collection of Seattle Solvers robot models for use on the 👀 [3D Field](/tab-reference/3d-field) tab.

:::note
Before running AppImage builds on Ubuntu 23.10 or later, you must download the AppArmor profile from the releases page and copy it to /etc/apparmor.d.
:::

:::info
Each major version of SolversScope is released in January before the FRC kickoff, with a version number corresponding to the year (e.g. v26.0.0 was released in January 2026). Beta and alpha versions of SolversScope may be available in the months leading up to each release, for teams who wish to experiment with new features and provide feedback. **Teams using these prelease versions should expect to see issues and bugs not present in stable releases.**
:::

## WPILib

### Installation: [WPILib Docs](https://docs.wpilib.org/en/stable/docs/zero-to-robot/step-2/wpilib-setup.html) {#wpilib-installation}

The WPILib installer includes a recent release of SolversScope, but may lag behind the latest version available for direct download. Documentation for launching SolversScope from the WPILib version of VSCode can be found here.

## Unofficial Distributions

Unofficial distributions of SolversScope are available from several sources, which are not officially supported by the SolversScope/WPILib developers. These distributions may lag behind the latest version of SolversScope available from official sources. Please contact the maintainers directly in case of issues.

- [**SolversScope Lite for REV Control System:**](https://github.com/j5155/SolversScope-Lite-FTC) A modification of [SolversScope Lite](/more-features/solversscope-lite) for use on the existing (pre-Systemcore) FTC control system.
- **Homebrew Installer:** A Homebrew cask for installing SolversScope from the command line on macOS.
- **Arch User Repository:** An alternative distribution method for use with the pacman package manager (an official Arch distribution of SolversScope is available [here](#solvers-downloads)).
