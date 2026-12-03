---
sidebar_position: 1
title: Welcome
slug: /
---

import DocCardList from "@theme/DocCardList";
import BannerLight from "./img/banner-ltr-light.png";
import BannerDark from "./img/banner-ltr-dark.png";
import ScreenshotLight from "./img/screenshot-light.png";
import ScreenshotDark from "./img/screenshot-dark.png";

#

<img src={BannerLight} className="light-only" />
<img src={BannerDark} className="dark-only" />

SolversScope is a robot diagnostics, log review/analysis, and data visualization application for FIRST teams developed by FTC Team 23511 Seattle Solvers. It reads logs in WPILOG, Hoot (CTRE), REVLOG (REV Robotics), Road Runner, CSV, NI DS log, and RLOG file formats, plus live robot data viewing using NT4, Phoenix, RLOG, or FTC Dashboard streaming. SolversScope can be used with any WPILib project, but is also optimized for use with our [AdvantageKit](https://docs.advantagekit.org) log replay framework. Note that **AdvantageKit is not required to use SolversScope**.

<DocCardList
items={[
{
type: "category",
label: "Overview",
href: "/category/overview"
},
{
type: "category",
label: "Tab Reference",
href: "/category/tab-reference"
},
{
type: "category",
label: "More Features",
href: "/category/more-features"
}
]}
/>

SolversScope includes the following tools:

- A wide selection of flexible graphs and charts
- 2D and 3D field visualizations of pose data, with customizable CAD-based robots
- Synchronized video playback from a separately loaded match video
- Joystick visualization, showing driver actions on customizable controller representations
- Swerve drive module vector displays
- Console message review
- Log statistics analysis
- Flexible export options, with support for CSV and WPILOG


For feedback, feature requests, or bug reports, send a message to software@seattlesolvers.com.

<img src={ScreenshotLight} className="light-only" />
<img src={ScreenshotDark} className="dark-only" />
