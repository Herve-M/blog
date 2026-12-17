---
title: "Upgrading my OptiPlex 7090 to 2.5GbE – And getting Ubuntu to recognize it"
subtitle: ""
slug: "optiplex-7090-2-5gbe-upgrade"
date: 2025-06-21
lastmod: 2025-06-21
draft: false
authors: [herve-m]
description: ""

tags: ["hardware"]
categories: []
series: []

hiddenFromHomePage: false
hiddenFromSearch: false

toc:
  enable: false
math:
  enable: false
lightgallery: true

featuredImage: "overview.png"
featuredImagePreview: "overview.png"
---

Upgrading my DELL OptiPlex 7090 to 2.5Gb using an M.2 A+E based Intel I226 2.5GbE network card.

<!--more-->

## Hardware

- DELL OptiPlex 7090
- `M2 M.2 NGFF E A Key 2.5 Gigabit RJ45 LAN Ethernet 10 100 1000 1G 2.5G. with I226 SRKTV Chipset`

### About the network adapter / card

{{< image src="aliexpress-bill.png" caption="Bought from ALE-TEC Store on AliExpress" alt="AliExpress order showing the network adapter and its price" optimise=false linked=false >}}

## Installing

Nothing really hard, the goal is to use the M.2 WLAN card connector, see below:

{{< image src="setup-001.png" caption="Inside the OptiPlex, showing the adapter and cable routing" >}}

{{< image src="setup-002.png" caption="Testing the fit with the drive caddy installed" >}}

{{< image src="setup-003.png" caption="Testing the fit with the SSD in the drive caddy" >}}

But Ubuntu was not really ready yet, `6.11.0-28-generic` / `linux-headers-6.8.0-62` didn't detect it:

```console {open=true}
sudo dmesg | grep '03:00'
[    0.242824] pci 0000:03:00.0: [8086:125c] type 00 class 0x020000 PCIe Endpoint
[    0.242881] pci 0000:03:00.0: BAR 0 [mem 0x70800000-0x708fffff]
[    0.242887] pci 0000:03:00.0: BAR 3 [mem 0x70900000-0x70903fff]
[    0.242893] pci 0000:03:00.0: ROM [mem 0xfff00000-0xffffffff pref]
[    0.242958] pci 0000:03:00.0: PME# supported from D0 D3hot D3cold
[    0.256370] pci 0000:03:00.0: ROM [mem 0xfff00000-0xffffffff pref]: can't claim; no compatible bridge window
[    0.256526] pci 0000:03:00.0: ROM [mem size 0x00100000 pref]: can't assign; no space
[    0.256529] pci 0000:03:00.0: ROM [mem size 0x00100000 pref]: failed to assign
```

```console {open=true}
sudo lshw -C network
  *-network UNCLAIMED
       description: Ethernet controller
       product: Ethernet Controller I226-V
       vendor: Intel Corporation
       physical id: 0
       bus info: pci@0000:03:00.0
       version: 04
       width: 32 bits
       clock: 33MHz
       capabilities: pm msi msix pciexpress cap_list
       configuration: latency=0
       resources: memory:70800000-708fffff memory:70900000-70903fff
```

With some research, a simple `sudo apt install linux-modules-extra-6.11.0-28-generic` did the trick:

```console {open=true}
 sudo lshw -C network
*-network
       description: Ethernet interface
       product: Ethernet Controller I226-V
       vendor: Intel Corporation
       physical id: 0
       bus info: pci@0000:03:00.0
       logical name: enp3s0
       version: 04
       serial: c4:62:37:06:64:44
       capacity: 1Gbit/s
       width: 32 bits
       clock: 33MHz
       capabilities: pm msi msix pciexpress bus_master cap_list rom ethernet physical tp 10bt 10bt-fd 100bt 100bt-fd 1000bt-fd autonegotiation
       configuration: autonegotiation=on broadcast=yes driver=igc driverversion=6.11.0-29-generic firmware=2017:888d latency=0 link=no multicast=yes port=twisted pair
       resources: irq:19 memory:70800000-708fffff memory:70900000-70903fff
```

## References

- <https://bugzilla.kernel.org/show_bug.cgi?id=218499>
- <https://github.com/fenrus75/powertop/issues/143>
- <https://www.kernel.org/doc/html/v6.11/admin-guide/kernel-parameters.html>
- <https://wiki.archlinux.org/title/Power_management>
- <https://www.reddit.com/r/debian/comments/y4ahsh/solution_cant_disable_aspm_os_doesnt_have_aspm/>
