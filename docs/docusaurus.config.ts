// Copyright (c) 2021-2026 Littleton Robotics
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

import type * as Preset from "@docusaurus/preset-classic";
import type { Config } from "@docusaurus/types";
import { themes as prismThemes } from "prism-react-renderer";

const config: Config = {
  title: "SolversScope",
  favicon: "img/favicon.ico",

  // Set the production url of your site here
  url: "http://localhost",
  // Set the /<baseUrl>/ pathname under which your site is served
  // For GitHub pages deployment, it is often '/<projectName>/'
  baseUrl: "/",

  onBrokenLinks: "throw",
  markdown: {
    hooks: { onBrokenMarkdownLinks: "throw", onBrokenMarkdownImages: "throw" },
    mdx1Compat: {
      comments: true,
      admonitions: true,
      headingIds: true
    }
  },
  future: {
    v4: true,
    faster: true
  },

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: "en",
    locales: ["en"]
  },

  presets: [
    [
      "classic",
      {
        docs: {
          routeBasePath: "/",
          sidebarPath: "./sidebars.ts",
          sidebarCollapsed: true,
          editLocalizedFiles: true
        },
        blog: false,
        theme: {
          customCss: "./src/css/custom.css"
        }
      } satisfies Preset.Options
    ]
  ],

  plugins: [
    [
      "@docusaurus/plugin-client-redirects",
      {
        redirects: [
          {
            to: "/more-features/ftc-compatibility",
            from: "/ftc"
          },
          {
            to: "/overview/navigation",
            from: "/getting-started/navigation"
          },
          {
            to: "/overview/navigation/keyboard",
            from: "/getting-started/keyboard"
          },
          {
            to: "/overview/log-files",
            from: "/getting-started/manage-files"
          },
          {
            to: "/overview/log-files/export",
            from: "/more-features/export"
          },
          {
            to: "/overview/live-sources",
            from: "/getting-started/connect-live"
          },
          {
            to: "/tab-reference/2d-field",
            from: "/tab-reference/odometry"
          },
          {
            to: "/more-features/custom-assets/gltf-convert",
            from: "/more-features/gltf-convert"
          }
        ]
      }
    ]
  ],

  themeConfig: {
    image: "img/social.png",
    navbar: {
      title: "SolversScope Documentation",
      logo: {
        alt: "SolversScope Logo",
        src: "img/logo.png"
      },
      items: [
      ]
    },
    footer: {
      copyright: "Copyright © 2021-2026 Littleton Robotics",
      links: []
    },
    docs: {
      sidebar: {
        hideable: true
      }
    },
    colorMode: {
      disableSwitch: false,
      respectPrefersColorScheme: true
    },
    announcementBar: {
      id: "offline_info",
      content:
        "This documentation is available <b>offline</b> by clicking the 📖 icon in the tab bar of SolversScope.",
      backgroundColor: "#446ce3",
      textColor: "#ffffff",
      isCloseable: true
    },
    prism: {
      theme: prismThemes.jettwaveLight,
      darkTheme: prismThemes.jettwaveDark,
      additionalLanguages: ["java"]
    },
    algolia: {
      appId: "GBP8QKXFZG",
      apiKey: "a9a4c90f61d9bb34e8d54e71acaccd60",
      indexName: "solversscope"
    }
  } satisfies Preset.ThemeConfig
};

export default config;
