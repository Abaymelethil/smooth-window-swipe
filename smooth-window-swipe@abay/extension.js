import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {SwitcherOverlay} from './switcherOverlay.js';

const FINGERS_WINDOW = 3;
const FINGERS_WORKSPACE = 4;
const BASE_AXIS_LOCK_PX = 6;

const ALLOWED_WINDOW_MODES = Shell.ActionMode.NORMAL;
const ALLOWED_GLOBAL_MODES = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;

export default class SmoothWindowSwipeExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._touchpadSettings = null;
        try {
            this._touchpadSettings = new Gio.Settings({
                schema_id: 'org.gnome.desktop.peripherals.touchpad',
            });
        } catch {
            this._touchpadSettings = null;
        }

        this._overlay = new SwitcherOverlay(this._settings);
        this._disabledTrackers = new Map();
        this._showDesktopWindows = [];
        this._minimizingDesktop = false;
        this._gesture = null;
        this._settingsSignalIds = [];
        this._displayFocusId = null;
        this._stageTouchpadId = null;

        this._syncBuiltInTrackers();

        this._settingsSignalIds.push(
            this._settings.connect('changed::enable-window-swipe', () => this._syncBuiltInTrackers()),
            this._settings.connect('changed::enable-vertical-gestures', () => this._syncBuiltInTrackers())
        );

        // If user manually opens/activates a window after Show Desktop, clear stale restore list.
        this._displayFocusId = global.display.connect('notify::focus-window', () => {
            if (this._minimizingDesktop)
                return;
            const focused = global.display.focus_window;
            if (focused && !focused.minimized && !focused.skip_taskbar)
                this._showDesktopWindows = [];
        });

        this._stageTouchpadId = global.stage.connect(
            'captured-event::touchpad',
            (_actor, event) => this._onTouchpadEvent(event)
        );
    }

    disable() {
        this._resetGestureState();

        if (this._stageTouchpadId) {
            global.stage.disconnect(this._stageTouchpadId);
            this._stageTouchpadId = null;
        }

        if (this._displayFocusId) {
            global.display.disconnect(this._displayFocusId);
            this._displayFocusId = null;
        }

        for (const id of this._settingsSignalIds)
            this._settings?.disconnect(id);
        this._settingsSignalIds = [];

        this._restoreAllTrackers();

        if (this._overlay) {
            this._overlay.destroyImmediate();
            this._overlay = null;
        }

        this._showDesktopWindows = [];
        this._touchpadSettings = null;
        this._settings = null;
    }

    _syncBuiltInTrackers() {
        const wantWindowSwipe = this._settings.get_boolean('enable-window-swipe');
        const wantVertical = this._settings.get_boolean('enable-vertical-gestures');

        // Disable horizontal desktop workspace SwipeTracker whenever our 3-finger window swipe is active.
        const wsTracker = Main.wm?._workspaceAnimation?._swipeTracker ?? null;
        if (wantWindowSwipe)
            this._disableTracker(wsTracker);
        else
            this._enableTracker(wsTracker);

        // Disable GNOME's vertical Overview SwipeTracker when our 3-finger vertical gestures are active,
        // preventing diagonal wobble from opening Overview mid-window-swipe and enabling Show Desktop.
        const ovTracker = Main.overview?._swipeTracker ?? null;
        if (wantVertical)
            this._disableTracker(ovTracker);
        else
            this._enableTracker(ovTracker);
    }

    _disableTracker(tracker) {
        if (!tracker || this._disabledTrackers.has(tracker))
            return;

        const gesture = tracker._touchpadGesture ?? null;
        this._disabledTrackers.set(tracker, {
            prevEnabled: tracker.enabled,
            gesture,
            prevGestureEnabled: gesture ? gesture.enabled : undefined,
        });

        tracker.enabled = false;
        if (gesture)
            gesture.enabled = false;
    }

    _enableTracker(tracker) {
        if (!tracker || !this._disabledTrackers.has(tracker))
            return;

        const state = this._disabledTrackers.get(tracker);
        tracker.enabled = state.prevEnabled;
        if (state.gesture && state.prevGestureEnabled !== undefined)
            state.gesture.enabled = state.prevGestureEnabled;
        this._disabledTrackers.delete(tracker);
    }

    _restoreAllTrackers() {
        for (const [tracker, state] of this._disabledTrackers.entries()) {
            try {
                tracker.enabled = state.prevEnabled;
                if (state.gesture && state.prevGestureEnabled !== undefined)
                    state.gesture.enabled = state.prevGestureEnabled;
            } catch {
                // Ignore if shell is shutting down.
            }
        }
        this._disabledTrackers.clear();
    }

    _onTouchpadEvent(event) {
        try {
            if (event.type() !== Clutter.EventType.TOUCHPAD_SWIPE)
                return Clutter.EVENT_PROPAGATE;

            const fingers = event.get_touchpad_gesture_finger_count();
            const isThree = fingers === FINGERS_WINDOW;
            const isFour = fingers === FINGERS_WORKSPACE;
            if (!isThree && !isFour)
                return Clutter.EVENT_PROPAGATE;

            if (isFour && !this._settings.get_boolean('enable-workspace-gesture'))
                return Clutter.EVENT_PROPAGATE;

            if (isThree) {
                const winEnabled = this._settings.get_boolean('enable-window-swipe');
                const vertEnabled = this._settings.get_boolean('enable-vertical-gestures');
                if (!winEnabled && !vertEnabled)
                    return Clutter.EVENT_PROPAGATE;
            }

            // Never intercept gestures on lock screen, login screen, or system modal dialogs.
            if (Main.sessionMode.isLocked)
                return Clutter.EVENT_PROPAGATE;

            const phase = event.get_gesture_phase();

            switch (phase) {
            case Clutter.TouchpadGesturePhase.BEGIN: {
                if ((Main.actionMode & ALLOWED_GLOBAL_MODES) === 0)
                    return Clutter.EVENT_PROPAGATE;
                this._beginGesture(fingers);
                return Clutter.EVENT_STOP;
            }
            case Clutter.TouchpadGesturePhase.UPDATE: {
                if (!this._gesture)
                    return Clutter.EVENT_PROPAGATE;
                if (this._gesture.fingers !== fingers)
                    return Clutter.EVENT_STOP;
                const [dx, dy] = event.get_gesture_motion_delta();
                const timestamp = event.get_time();
                return this._updateGesture(dx, dy, timestamp);
            }
            case Clutter.TouchpadGesturePhase.END: {
                if (!this._gesture)
                    return Clutter.EVENT_PROPAGATE;
                this._endGesture(event.get_time());
                return Clutter.EVENT_STOP;
            }
            case Clutter.TouchpadGesturePhase.CANCEL: {
                if (!this._gesture)
                    return Clutter.EVENT_PROPAGATE;
                this._cancelGesture();
                return Clutter.EVENT_STOP;
            }
            default:
                return Clutter.EVENT_PROPAGATE;
            }
        } catch (e) {
            console.error(`SmoothWindowSwipe error: ${e}`);
            this._cancelGesture();
            return Clutter.EVENT_PROPAGATE;
        }
    }

    _beginGesture(fingers) {
        this._cancelGesture();
        const themeContext = St.ThemeContext.get_for_stage(global.stage);
        const scaleFactor = Math.max(1, themeContext?.scale_factor ?? 1);

        this._gesture = {
            fingers,
            scaleFactor,
            accDx: 0,
            accDy: 0,
            axis: null,
            triggered: false,
            switcherActive: false,
        };
    }

    _updateGesture(dx, dy, timestamp) {
        const g = this._gesture;
        if (!g)
            return Clutter.EVENT_PROPAGATE;

        g.accDx += dx;
        g.accDy += dy;

        if (!g.axis) {
            const lockThreshold = BASE_AXIS_LOCK_PX * g.scaleFactor;
            if (Math.hypot(g.accDx, g.accDy) < lockThreshold)
                return Clutter.EVENT_STOP;

            if (g.fingers === FINGERS_WORKSPACE) {
                if (Math.abs(g.accDx) >= Math.abs(g.accDy))
                    g.axis = 'workspace-h';
                else
                    g.axis = 'ignore';
            } else {
                const absX = Math.abs(g.accDx);
                const absY = Math.abs(g.accDy);
                const wantWin = this._settings.get_boolean('enable-window-swipe');
                const wantVert = this._settings.get_boolean('enable-vertical-gestures');

                if (absX >= absY && wantWin && (Main.actionMode & ALLOWED_WINDOW_MODES) !== 0) {
                    g.axis = 'window-h';
                    this._startWindowSwitcher(g.accDx, timestamp);
                    return Clutter.EVENT_STOP;
                } else if (absY > absX && wantVert && (Main.actionMode & ALLOWED_GLOBAL_MODES) !== 0) {
                    g.axis = 'vertical';
                } else {
                    g.axis = 'ignore';
                }
            }
        }

        if (g.axis === 'window-h') {
            if (g.switcherActive && this._overlay.isOpen) {
                const sign = this._settings.get_boolean('invert-window-swipe') ? -1 : 1;
                this._overlay.update(dx * sign, timestamp);
            }
            return Clutter.EVENT_STOP;
        }

        if (g.axis === 'vertical' && !g.triggered) {
            const threshold = this._settings.get_int('vertical-threshold') * g.scaleFactor;
            if (Math.abs(g.accDy) >= threshold) {
                g.triggered = true;
                this._triggerVerticalAction(g.accDy < 0 ? 'up' : 'down');
            }
            return Clutter.EVENT_STOP;
        }

        if (g.axis === 'workspace-h' && !g.triggered) {
            const threshold = this._settings.get_int('workspace-threshold') * g.scaleFactor;
            if (Math.abs(g.accDx) >= threshold) {
                g.triggered = true;
                this._triggerWorkspaceSwitch(g.accDx);
            }
            return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_STOP;
    }

    _endGesture(timestamp = 0) {
        const g = this._gesture;
        this._gesture = null;
        if (!g)
            return;

        if (g.axis === 'window-h' && g.switcherActive && this._overlay.isOpen) {
            this._overlay.finish((chosenWindow) => {
                this._activateWindow(chosenWindow);
            }, timestamp);
        }
    }

    _cancelGesture() {
        const g = this._gesture;
        this._gesture = null;
        if (g && g.switcherActive && this._overlay?.isOpen)
            this._overlay.cancel();
    }

    _resetGestureState() {
        this._gesture = null;
    }

    _startWindowSwitcher(initialDx, timestamp) {
        const windows = this._getSwitchableWindows();
        if (windows.length < 2) {
            if (this._gesture)
                this._gesture.axis = 'ignore';
            return;
        }

        const opened = this._overlay.open(windows, {
            onCancel: () => {
                if (this._gesture)
                    this._gesture.switcherActive = false;
                this._overlay.cancel();
            },
        });

        if (!opened) {
            if (this._gesture)
                this._gesture.axis = 'ignore';
            return;
        }

        if (this._gesture)
            this._gesture.switcherActive = true;

        const sign = this._settings.get_boolean('invert-window-swipe') ? -1 : 1;
        this._overlay.update(initialDx * sign, timestamp);
    }

    _getSwitchableWindows() {
        const allWorkspaces = this._settings.get_boolean('all-workspaces');
        const activeWs = global.workspace_manager.get_active_workspace();
        const raw = global.display.get_tab_list(
            allWorkspaces ? Meta.TabList.NORMAL_ALL : Meta.TabList.NORMAL,
            allWorkspaces ? null : activeWs
        );

        return raw.filter(w => w && !w.skip_taskbar);
    }

    _activateWindow(metaWindow) {
        if (!metaWindow)
            return;

        this._showDesktopWindows = [];
        if (metaWindow === global.display.focus_window && !metaWindow.minimized)
            return;

        const activeWs = global.workspace_manager.get_active_workspace();
        if (!metaWindow.is_on_all_workspaces() && metaWindow.get_workspace() !== activeWs)
            metaWindow.get_workspace()?.activate(global.get_current_time());

        if (metaWindow.minimized)
            metaWindow.unminimize();

        Main.activateWindow(metaWindow);
    }

    _triggerVerticalAction(direction) {
        if (direction === 'up') {
            if (Main.overview.visible) {
                Main.overview.showApps();
                return;
            }

            const restored = this._tryRestoreShowDesktop();
            if (!restored)
                Main.overview.show();
            return;
        }

        // Direction === 'down'
        if (Main.overview.visible) {
            Main.overview.hide();
            return;
        }

        this._showDesktop();
    }

    _showDesktop() {
        const activeWs = global.workspace_manager.get_active_workspace();
        const windows = global.display
            .get_tab_list(Meta.TabList.NORMAL, activeWs)
            .filter(w => w && !w.minimized && !w.skip_taskbar);

        if (windows.length === 0)
            return;

        this._showDesktopWindows = windows;
        this._minimizingDesktop = true;
        try {
            for (const win of windows)
                win.minimize();
        } finally {
            this._minimizingDesktop = false;
        }
    }

    _tryRestoreShowDesktop() {
        if (this._showDesktopWindows.length === 0)
            return false;

        const activeWs = global.workspace_manager.get_active_workspace();
        const currentlyVisible = global.display
            .get_tab_list(Meta.TabList.NORMAL, activeWs)
            .filter(w => w && !w.minimized && !w.skip_taskbar);

        // Only restore if the desktop is still clean (user didn't open/focus another window).
        if (currentlyVisible.length > 0) {
            this._showDesktopWindows = [];
            return false;
        }

        const toRestore = this._showDesktopWindows.filter(w => {
            try {
                return w && w.minimized && w.get_workspace() === activeWs;
            } catch {
                return false;
            }
        });
        this._showDesktopWindows = [];

        if (toRestore.length === 0)
            return false;

        // Unminimize oldest first, then activate the previously top MRU window last.
        for (let i = toRestore.length - 1; i >= 0; i--)
            toRestore[i].unminimize();

        Main.activateWindow(toRestore[0]);
        return true;
    }

    _triggerWorkspaceSwitch(accDx) {
        let natural = true;
        if (this._settings.get_boolean('follow-natural-scroll-workspaces') && this._touchpadSettings) {
            try {
                natural = this._touchpadSettings.get_boolean('natural-scroll');
            } catch {
                natural = true;
            }
        }
        if (this._settings.get_boolean('invert-workspace-swipe'))
            natural = !natural;

        // With natural scroll enabled, swiping fingers left (accDx < 0) moves to the workspace on the right.
        const moveRight = natural ? (accDx < 0) : (accDx > 0);
        const dir = moveRight ? Meta.MotionDirection.RIGHT : Meta.MotionDirection.LEFT;

        const activeWs = global.workspace_manager.get_active_workspace();
        const targetWs = activeWs.get_neighbor(dir);
        if (targetWs && targetWs !== activeWs)
            Main.wm.actionMoveWorkspace(targetWs);
    }
}
