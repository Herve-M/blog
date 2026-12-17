---
title: "Blaming Radeon drivers – Until Memtest86+ proved me wrong"
subtitle: ""
slug: "radeon-game-crashes-expo-ram"
date: 2026-10-05
lastmod: 2026-10-05
draft: false
authors: [herve-m]
description: ""

tags: []
categories: []
series: []

hiddenFromHomePage: false
hiddenFromSearch: false

toc:
  enable: false
math:
  enable: false
lightgallery: true

featuredImage: ""
featuredImagePreview: "memtest86-faulty-ram.png"
---

My gaming AM5 setup got unstable, I blamed AMD Radeon RX 9000 series drivers for all timeouts and game crashes but I was wrong..

<!--more-->

## Context

My current gaming rig could be summarized under this config.:

- ASUS B650M-Plus with Trident Z5 Neo RGB (2x 16B)
- AMD Ryzen 5 9600X
- AMD RX 9070 XT
- Windows 11 25H2 (26200.9457)

## Issues

- Game crashes, especially Unreal Engine 5.x based games
- Radeon ReLive output having visual artefacts

<!-- rumdl-disable-next-line MD036 -->
_None ended in blue screens or even a frozen black screen_

## Root cause

While doomscrolling over Reddit, I stumbled upon [Turning off DDR5 EXPO solved all my problems](https://www.reddit.com/r/radeon/s/8XFSsGdGd8) which created doubt and curiosity, after all, I tried fighting with Windows driver updates, Windows updates _(notably KB5124008 & KB5129195)_, AMD Radeon drivers _(26.3 to 26.8.1 and rollbacks)_ and Windows tweaks _(Disabling HAGS, Game Optimization, removing AMD Audio devices etc.)_ without success for a good month of unstable specific limited Unreal Engine suffering.

Testing with [memtest86+](https://memtest.org/) was an easy task and actually showed the real issue:

{{< image src="memtest86-faulty-ram.png" caption="" >}}

## Solving

Before going crazy about thinking to buy a new kit of 2x 16 GB DDR5 at the high RAMageddon price, I tried another test by switching to `Expo I` with the default (SPD speed) target of 4800 MT/s instead of the overclocked target at 6000 MT/s.

<!-- rumdl-disable-next-line MD036 -->
**\~\~WORKS\~\~**

{{< image src="bios-asus-ai-taeker-tab.png" caption="" >}}

With the _Praise of the Omnissiah_, I decided to update my motherboard bios from 3827 (ComboAM5 PI_Pre1.3.0.0) to 3881 (ComboAM5 PI 1.3.0.1b) which solved the RAM issue, while making my processor 10°C hotter..

{{< image src="bios-update-3827-3881.png" caption="" >}}

{{< image src="memtest86-post-update-good.png" caption="" >}}

According to my ASUS motherboard manual:

- `Expo I`: Load the DIMM’s default EXPO memory timings (CL, TRCD, TRP, TRAS) and other memory parameters optimized by ASUS.
- `Expo II`: Load the DIMM’s complete default EXPO profile. Load the memory parameters profile optimized by ASUS if no DIMM profiles detected.

Funny enough AGESA changelog for ComboAM5PI from PI_Pre1.3.0.0 to PI 1.3.0.1b according to [Wikipedia](https://en.wikipedia.org/wiki/AGESA#Version_history):

{{< image src="AGESA-changelog-wikipedia.png" caption="AGESA version history from Wikipedia" optimise=false linked=false >}}

At the end, nothing really explains how this happened without any hardware changes; suddenly one day you can wake up and find out your RAM configuration is unstable and creates random crashes..
