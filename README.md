# Smooth Window Swipe (`smooth-window-swipe@abay`)

**Windows 11-like Precision Touchpad gestures for Fedora 45 / GNOME 51** (compatible with GNOME 48–51 on Wayland).

Stock GNOME uses 3-finger horizontal swipes for workspaces and has no live 3-finger window switcher or Show Desktop gesture. **Smooth Window Swipe** remaps GNOME's multi-finger touchpad gestures to match **Windows 11 Precision Touchpad** behavior 1:1 — complete with a live, finger-tracking frosted switcher strip, soft card latching, Show Desktop + restore, and 4-finger virtual desktop switching.

![Smooth Window Swipe on Fedora — Windows 11-style 3-finger window switcher](assets/preview.jpg)

---

## Windows 11 Gesture Mapping

| Touchpad Gesture | Windows 11 Behavior | Smooth Window Swipe on GNOME |
| --- | --- | --- |
| **3-finger Left / Right** | Live window switcher (`Alt+Tab` preview strip following your fingers) | Opens a Windows 11-style frosted-glass preview strip with live `Clutter.Clone` thumbnails, app icons, titles, and status badges; tracks fingers 1:1 and switches on release |
| **3-finger Up** | Open Task View / restore minimized windows after Show Desktop | Opens GNOME **Overview** (or **App Grid** if already in Overview), or restores minimized windows right after Show Desktop |
| **3-finger Down** | Show Desktop (minimize all windows) | Minimizes all open windows on the active workspace, or closes Overview if open |
| **4-finger Left / Right** | Switch Virtual Desktops | Switches GNOME workspaces (follows touchpad natural scrolling by default) |

---

## Why It Feels Like Windows 11

- **1:1 Continuous Finger Tracking**: Unlike jump-cut `Alt+Tab` trigger extensions, the selection highlight moves in real time with your fingertips (`translation_x` GPU transforms with zero relayout jitter) and supports both slow scrubbing and fast flicks.
- **Soft Card Latching & Spring Smoothing**: By default, the highlight subtly resists near each window card (`enable-latch`, `latch-strength`) and glides smoothly between cards using a continuous detent curve and spring follower — just like Windows 11's window strip.
- **Windows-Style Show Desktop & Restore**: Swipe 3 fingers down to clear the desktop, then swipe 3 fingers up to bring your windows back in MRU order (unless you focus/open another window in between).
- **Cancel Anytime**: Drag back to the active card or press `Esc` to cancel without switching windows.
- **Auto Dark / Light Frosted Glass**: Matches your GNOME color scheme automatically (`Auto`, `Dark`, or `Light` frosted glass in preferences).

---

## Install on Fedora 45

1. Make the installer executable (if needed) and run it from this repository folder:

```bash
chmod +x install.sh
./install.sh
```

2. **Log out and log back in** (GNOME 51 runs exclusively on Wayland, so newly installed extensions load on a fresh login session).

3. Customize sensitivity, card latching, wrap-around, appearance, or direction inversion via **Extension Manager** or:

```bash
gnome-extensions prefs smooth-window-swipe@abay
```

### Key Preferences

- **Gestures**: Toggle 3-finger window switcher, 3-finger up/down (Overview / Show Desktop), and 4-finger workspace switching individually.
- **Window Switcher Behavior**: Latch onto window cards, wrap around strip edges, include windows from all workspaces, status badges (`Min` / workspace), invert 3-finger direction, and theme (`Follow system`, `Dark frosted glass`, `Light frosted glass`).
- **Tuning**: Swipe distance per card (`step-distance`), latch strength (`10%–90%`), vertical/workspace trigger distances, and 4-finger natural scroll / inversion options.

---

## Nested Testing (Optional, Without Logging Out)

If `mutter-devkit` is available in Fedora 45:

```bash
sudo dnf install mutter-devkit
dbus-run-session gnome-shell --devkit
```

## Debugging & Safe Recovery

Watch live GNOME Shell logs in a terminal:

```bash
journalctl -f -o cat /usr/bin/gnome-shell
```

If you ever need to disable the extension from a TTY (`Ctrl+Alt+F3`):

```bash
gnome-extensions disable smooth-window-swipe@abay
```

## Contributing / Pushing Updates

New to Git? See [`GITHUB_PUSH_GUIDE.md`](GITHUB_PUSH_GUIDE.md) for a step-by-step beginner guide.
