# Smooth Window Swipe (`smooth-window-swipe@abay`)

Windows 11-style Precision Touchpad gestures for **Fedora 45 / GNOME 51** (compatible with GNOME 48–51 on Wayland).

## Gestures

- **3-finger Left / Right**: Opens a Windows 11-style frosted window switcher strip with live `Clutter.Clone` thumbnails, app icons, and titles. A glowing selection frame tracks your fingers 1:1 continuously, supports fast flicks as well as slow scrubbing, and activates the selected window immediately on finger release.
- **3-finger Up**: Opens GNOME Overview (Task View), opens App Grid if already in Overview, or restores minimized windows right after using Show Desktop.
- **3-finger Down**: Minimizes all active workspace windows (Show Desktop), or closes Overview if Overview is open.
- **4-finger Left / Right**: Switches virtual workspaces (follows touchpad natural scroll by default).

## Install on Fedora 45

1. Make the installer executable and run it from this repository folder:

```bash
chmod +x install.sh
./install.sh
```

2. **Log out and log back in** (GNOME 51 runs exclusively on Wayland, so newly installed extensions load on a fresh login session).

3. Configure sensitivity, wrap-around, theme (`Auto` / `Dark` / `Light`), direction inversion, or cross-workspace switching via Extension Manager or:

```bash
gnome-extensions prefs smooth-window-swipe@abay
```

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
