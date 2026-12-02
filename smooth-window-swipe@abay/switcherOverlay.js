import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const BASE_CARD_W = 236;
const BASE_CARD_H = 166;
const BASE_CARD_GAP = 12;
const BASE_PAD_X = 18;
const BASE_PAD_Y = 16;
const BASE_HEADER_H = 32;
const BASE_CARD_INSET = 10;
const BASE_SCROLLBAR_H = 4;
const BASE_SCROLLBAR_GAP = 10;

const FLICK_PROJECTION_MS = 95;
const FLICK_MIN_PX = 24;
const FLICK_MIN_VELOCITY = 0.24;
const FLICK_MAX_CARDS = 0.65;
const VELOCITY_STALE_MS = 85;
const WRAP_THRESHOLD = 0.32;

const LATCH_RESPONSE = 32;   // spring stiffness (rad/s) of the highlight follower; higher = snappier, lower = silkier

/**
 * Asymptotic rubber-band curve for dragging past strip bounds when wrap-around is off.
 *
 * @param {number} overscroll Non-negative normalized overscroll amount.
 * @param {number} limit Maximum asymptotic stretch in normalized card units.
 * @returns {number} Damped overscroll offset.
 */
function rubberBand(overscroll, limit) {
    if (overscroll <= 0)
        return 0;
    return (overscroll * limit) / (overscroll + limit);
}

/**
 * Soft-detent mapping: slows the highlight near each card and speeds it up between cards.
 * It is continuous, monotonic and periodic, so there are no jumps: detent(n) === n for
 * every integer n, and detent(n + 0.5) === n + 0.5.
 *
 * @param {number} x Continuous position in card units.
 * @param {number} strength 0 (no latching) to just under 1 (very sticky).
 * @returns {number} Latched position in card units.
 */
function detent(x, strength) {
    return x - (strength * Math.sin(2 * Math.PI * x)) / (2 * Math.PI);
}

/**
 * Query whether GNOME Shell currently prefers reduced motion.
 *
 * @returns {boolean} True when animations should be minimized.
 */
function prefersReducedMotion() {
    try {
        const stSettings = St.Settings.get();
        if (stSettings.enable_animations === false)
            return true;
        if (St.ReducedMotion !== undefined &&
            stSettings.reduced_motion === St.ReducedMotion.REDUCE)
            return true;
    } catch {
        // Ignore if reduced_motion is unavailable on older Shell builds.
    }
    return false;
}

/**
 * Windows 11-style centered frosted switcher strip with live 1:1 finger tracking.
 */
export class SwitcherOverlay {
    constructor(settings) {
        this._settings = settings;
        this._interfaceSettings = null;
        try {
            this._interfaceSettings = new Gio.Settings({
                schema_id: 'org.gnome.desktop.interface',
            });
        } catch {
            this._interfaceSettings = null;
        }

        this._windows = [];
        this._cards = [];
        this._clones = [];
        this._actorSignalIds = [];
        this._stageKeyId = null;

        this._root = null;
        this._panel = null;
        this._viewport = null;
        this._track = null;
        this._highlightPill = null;
        this._scrollThumb = null;
        this._scrollTrackW = 0;

        this._scaleFactor = 1;
        this._cardW = BASE_CARD_W;
        this._cardH = BASE_CARD_H;
        this._gap = BASE_CARD_GAP;
        this._stride = BASE_CARD_W + BASE_CARD_GAP;
        this._viewportW = 0;
        this._totalTrackW = 0;

        this._rawProgress = 0;
        this._displayProgress = 0;
        this._totalDelta = 0;
        this._lastEventTimeMs = 0;
        this._useEventClock = false;
        this._velocity = 0;
        this._isClosing = false;
        this._onFinished = null;

        this._latchTarget = 0;
        this._smoothCur = 0;
        this._smoothLastUs = 0;
        this._smoothVel = 0;
        this._smoothTimeline = null;
    }

    /**
     * Whether the overlay is currently visible and tracking a swipe.
     *
     * @returns {boolean}
     */
    get isOpen() {
        return this._root !== null && !this._isClosing;
    }

    /**
     * Build and display the switcher strip for the given MRU window list.
     *
     * @param {import('gi://Meta').Window[]} windows Ordered list of candidate windows.
     * @param {object} callbacks Optional lifecycle callbacks.
     * @param {Function} [callbacks.onCancel] Invoked if user presses Escape.
     * @returns {boolean} True if opened, false if fewer than 2 windows exist.
     */
    open(windows, callbacks = {}) {
        this.destroyImmediate();

        if (!windows || windows.length < 2)
            return false;

        this._windows = windows;
        this._onCancelCallback = callbacks.onCancel ?? null;
        this._isClosing = false;
        this._rawProgress = 0;
        this._displayProgress = 0;
        this._totalDelta = 0;
        this._lastEventTimeMs = 0;
        this._useEventClock = false;
        this._velocity = 0;
        this._latchTarget = 0;
        this._smoothCur = 0;
        this._smoothVel = 0;

        const monitor = Main.layoutManager.currentMonitor ?? Main.layoutManager.primaryMonitor;
        if (!monitor)
            return false;

        const themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._scaleFactor = Math.max(1, themeContext?.scale_factor ?? 1);
        const sf = this._scaleFactor;

        const padX = Math.round(BASE_PAD_X * sf);
        const padY = Math.round(BASE_PAD_Y * sf);
        const gap = Math.round(BASE_CARD_GAP * sf);

        // Fit cards cleanly even on compact screens while preserving 16:10 proportions.
        const maxPanelW = Math.floor(monitor.width * 0.90);
        const targetCardW = Math.round(BASE_CARD_W * sf);
        const cardW = Math.min(targetCardW, Math.max(Math.round(140 * sf), maxPanelW - padX * 2));
        const cardH = Math.round(cardW * (BASE_CARD_H / BASE_CARD_W));
        const stride = cardW + gap;

        const totalTrackW = windows.length * cardW + (windows.length - 1) * gap;
        const maxViewportW = Math.max(cardW, maxPanelW - padX * 2);
        const fitCount = Math.max(1, Math.floor((maxViewportW + gap) / stride));
        const needsScroll = totalTrackW > maxViewportW;
        const viewportW = needsScroll
            ? Math.min(totalTrackW, fitCount * cardW + (fitCount - 1) * gap)
            : totalTrackW;

        this._cardW = cardW;
        this._cardH = cardH;
        this._gap = gap;
        this._stride = stride;
        this._viewportW = viewportW;
        this._totalTrackW = totalTrackW;

        const scrollGap = needsScroll ? Math.round(BASE_SCROLLBAR_GAP * sf) : 0;
        const scrollH = needsScroll ? Math.round(BASE_SCROLLBAR_H * sf) : 0;
        const panelW = viewportW + padX * 2;
        const panelH = cardH + padY * 2 + scrollGap + scrollH;

        const lightMode = this._shouldUseLightTheme();

        this._root = new St.Widget({
            x: monitor.x,
            y: monitor.y,
            width: monitor.width,
            height: monitor.height,
            reactive: false,
        });

        this._panel = new St.Widget({
            style_class: lightMode ? 'sws-overlay-panel sws-light' : 'sws-overlay-panel',
            x: Math.round((monitor.width - panelW) / 2),
            y: Math.round((monitor.height - panelH) / 2),
            width: panelW,
            height: panelH,
            opacity: 0,
        });
        this._panel.set_pivot_point(0.5, 0.5);
        this._panel.set_scale(0.96, 0.96);

        this._viewport = new St.Widget({
            x: padX,
            y: padY,
            width: viewportW,
            height: cardH,
            clip_to_allocation: true,
        });

        this._track = new St.Widget({
            x: 0,
            y: 0,
            width: totalTrackW,
            height: cardH,
        });

        this._highlightPill = new St.Widget({
            style_class: 'sws-highlight-pill',
            x: 0,
            y: 0,
            width: cardW,
            height: cardH,
        });
        this._track.add_child(this._highlightPill);

        const activeWs = global.workspace_manager.get_active_workspace();
        const showBadges = this._settings.get_boolean('show-workspace-badge');
        const windowTracker = Shell.WindowTracker.get_default();

        for (let i = 0; i < windows.length; i++) {
            const win = windows[i];
            const card = this._buildCard(win, i, cardW, cardH, activeWs, showBadges, windowTracker);
            card.set_position(i * stride, 0);
            this._track.add_child(card);
            this._cards.push(card);
        }

        this._viewport.add_child(this._track);
        this._panel.add_child(this._viewport);

        if (needsScroll) {
            this._scrollTrackW = viewportW;
            const thumbW = Math.max(
                Math.round(36 * sf),
                Math.round((viewportW / totalTrackW) * viewportW)
            );
            this._scrollThumb = new St.Widget({
                style_class: 'sws-scroll-hint',
                x: padX,
                y: padY + cardH + scrollGap,
                width: thumbW,
                height: scrollH,
            });
            this._panel.add_child(this._scrollThumb);
        }

        this._root.add_child(this._panel);
        Main.uiGroup.add_child(this._root);

        this._stageKeyId = global.stage.connect('captured-event::key', (_actor, event) => {
            if (event.type() === Clutter.EventType.KEY_PRESS &&
                event.get_key_symbol() === Clutter.KEY_Escape) {
                if (this._onCancelCallback)
                    this._onCancelCallback();
                else
                    this.cancel();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._applyVisualProgress(0);

        const reduced = prefersReducedMotion();
        this._panel.ease({
            opacity: 255,
            scale_x: 1.0,
            scale_y: 1.0,
            duration: reduced ? 0 : 95,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });

        return true;
    }

    /**
     * Feed incremental horizontal touchpad delta into the continuous switcher strip.
     *
     * @param {number} dx Signed horizontal delta (already adjusted for direction setting).
     * @param {number} timestampMs Event timestamp in milliseconds.
     */
    update(dx, timestampMs) {
        if (!this.isOpen)
            return;

        if (this._lastEventTimeMs === 0)
            this._useEventClock = timestampMs > 0;

        const nowMs = (this._useEventClock && timestampMs > 0)
            ? timestampMs
            : Math.round(GLib.get_monotonic_time() / 1000);

        if (this._lastEventTimeMs > 0) {
            const dt = nowMs - this._lastEventTimeMs;
            if (dt >= 0 && dt < 200) {
                const clampedDt = Math.max(4, dt);
                const instVel = dx / clampedDt;
                const alpha = 1 - Math.exp(-clampedDt / 25);
                this._velocity = this._velocity * (1 - alpha) + instVel * alpha;
            } else if (dt >= 200 || dt < 0) {
                this._velocity = 0;
            }
        }
        this._lastEventTimeMs = nowMs;

        this._totalDelta += dx;
        const stepDist = Math.max(40, this._settings.get_int('step-distance')) * this._scaleFactor;
        const n = this._windows.length;
        const maxIdx = n - 1;
        const wrapAround = this._settings.get_boolean('wrap-around');

        const raw = this._totalDelta / stepDist;
        let visualProgress = raw;

        if (wrapAround) {
            const loopLen = maxIdx + WRAP_THRESHOLD * 2;
            const pos = ((raw % loopLen) + loopLen) % loopLen;
            if (pos <= maxIdx)
                visualProgress = pos;
            else if (pos <= maxIdx + WRAP_THRESHOLD)
                visualProgress = maxIdx + rubberBand(pos - maxIdx, 0.16);
            else
                visualProgress = -rubberBand(loopLen - pos, 0.16);
        } else {
            if (raw < 0)
                visualProgress = -rubberBand(-raw, 0.18);
            else if (raw > maxIdx)
                visualProgress = maxIdx + rubberBand(raw - maxIdx, 0.18);
        }

        this._rawProgress = raw;

        if (this._latchEnabled()) {
            this._setLatchTarget(detent(visualProgress, this._latchStrength()));
            return;
        }

        this._displayProgress = visualProgress;
        this._applyVisualProgress(visualProgress);
    }

    /**
     * Resolve the target window from position + flick velocity, animate settle, and close.
     *
     * @param {Function} onSelect Called immediately with the chosen Meta.Window when switching.
     * @param {number} [timestampMs=0] Event timestamp in milliseconds from END phase.
     */
    finish(onSelect, timestampMs = 0) {
        if (!this.isOpen)
            return;

        this._isClosing = true;
        this._disconnectStageKey();
        this._stopSmoothing();

        const n = this._windows.length;
        const maxIdx = n - 1;
        const wrapAround = this._settings.get_boolean('wrap-around');
        const stepDist = Math.max(40, this._settings.get_int('step-distance')) * this._scaleFactor;

        const sameClock = !this._useEventClock || timestampMs > 0;
        let stale = false;
        if (sameClock && this._lastEventTimeMs > 0) {
            const nowMs = this._useEventClock
                ? timestampMs
                : Math.round(GLib.get_monotonic_time() / 1000);
            const dtSinceUpdate = nowMs - this._lastEventTimeMs;
            stale = dtSinceUpdate < 0 || dtSinceUpdate > VELOCITY_STALE_MS;
        }
        const effectiveVel = stale ? 0 : this._velocity;

        const velCards = Math.max(
            -FLICK_MAX_CARDS,
            Math.min(FLICK_MAX_CARDS, (effectiveVel * FLICK_PROJECTION_MS) / stepDist)
        );
        const projected = this._rawProgress + velCards;

        let targetIndex;
        if (wrapAround) {
            const loopLen = maxIdx + WRAP_THRESHOLD * 2;
            const posEnd = ((projected % loopLen) + loopLen) % loopLen;
            if (posEnd <= maxIdx + WRAP_THRESHOLD)
                targetIndex = Math.min(maxIdx, Math.round(posEnd));
            else
                targetIndex = 0;

            // Quick deliberate flick from start should reliably advance at least 1 step.
            if (targetIndex === 0 &&
                Math.abs(this._totalDelta) >= FLICK_MIN_PX * this._scaleFactor &&
                Math.abs(effectiveVel) >= FLICK_MIN_VELOCITY) {
                targetIndex = this._totalDelta > 0 ? 1 : maxIdx;
            }
        } else {
            targetIndex = Math.round(projected);
            if (targetIndex === 0 &&
                this._totalDelta >= FLICK_MIN_PX * this._scaleFactor &&
                effectiveVel >= FLICK_MIN_VELOCITY) {
                targetIndex = 1;
            }
            targetIndex = Math.max(0, Math.min(maxIdx, targetIndex));
        }

        const chosenWindow = this._windows[targetIndex] ?? null;

        // Activate right away so switching feels instantaneous on finger lift.
        if (chosenWindow && onSelect) {
            try {
                onSelect(chosenWindow, targetIndex);
            } catch (e) {
                console.error(`SmoothWindowSwipe activate error: ${e}`);
            }
        }

        this._animateOut(targetIndex);
    }

    /**
     * Abort the active switcher gesture without changing window focus.
     */
    cancel() {
        if (!this._root)
            return;
        if (this._isClosing)
            return;

        this._isClosing = true;
        this._disconnectStageKey();
        this._stopSmoothing();
        this._animateOut(0);
    }

    /**
     * Synchronously release all actors and signal handlers (safe for disable()).
     */
    destroyImmediate() {
        this._isClosing = false;
        this._disconnectStageKey();
        this._stopSmoothing();

        for (const { actor, id } of this._actorSignalIds) {
            try {
                if (actor && id)
                    actor.disconnect(id);
            } catch {
                // Actor may already be finalized.
            }
        }
        this._actorSignalIds = [];

        for (const clone of this._clones) {
            try {
                clone.source = null;
            } catch {
                // Ignore finalized clone.
            }
        }
        this._clones = [];

        if (this._panel)
            this._panel.remove_all_transitions();
        if (this._highlightPill)
            this._highlightPill.remove_all_transitions();
        if (this._track)
            this._track.remove_all_transitions();
        if (this._scrollThumb)
            this._scrollThumb.remove_all_transitions();

        if (this._root) {
            this._root.destroy();
            this._root = null;
        }

        this._panel = null;
        this._viewport = null;
        this._track = null;
        this._highlightPill = null;
        this._scrollThumb = null;
        this._cards = [];
        this._windows = [];
        this._onCancelCallback = null;
    }

    _latchEnabled() {
        return this._settings.get_boolean('enable-latch');
    }

    _latchStrength() {
        return Math.max(0, Math.min(0.9, this._settings.get_int('latch-strength') / 100));
    }

    /**
     * Set where the highlight should be; a per-frame exponential follower glides it there
     * so touchpad event jitter and card boundaries never produce visible jumps.
     *
     * @param {number} progress Target position in card units.
     */
    _setLatchTarget(progress) {
        // A wrap-around jump across the whole strip should not be glided through.
        if (Math.abs(progress - this._latchTarget) > 1.5) {
            this._smoothCur = progress;
            this._smoothVel = 0;
        }
        this._latchTarget = progress;

        if (this._smoothTimeline)
            return;

        if (prefersReducedMotion() || !this._panel) {
            this._smoothCur = progress;
            this._displayProgress = progress;
            this._applyVisualProgress(progress);
            return;
        }

        try {
            this._smoothLastUs = GLib.get_monotonic_time();
            const timeline = new Clutter.Timeline({
                actor: this._panel,
                duration: 1000,
                repeat_count: -1,
            });
            timeline.connect('new-frame', () => this._tickSmoothing());
            this._smoothTimeline = timeline;
            timeline.start();
        } catch (e) {
            console.error(`SmoothWindowSwipe smoothing error: ${e}`);
            this._smoothTimeline = null;
            this._smoothCur = progress;
            this._displayProgress = progress;
            this._applyVisualProgress(progress);
        }
    }

    _tickSmoothing() {
        if (!this._panel)
            return;

        const nowUs = GLib.get_monotonic_time();
        const dt = Math.min(0.064, Math.max(0.001, (nowUs - this._smoothLastUs) / 1e6));
        this._smoothLastUs = nowUs;

        // Critically damped spring toward the target, solved exactly so it is stable for
        // any frame time and keeps velocity continuous when the target moves.
        const w = LATCH_RESPONSE;
        const c1 = this._smoothCur - this._latchTarget;
        const c2 = this._smoothVel + w * c1;
        const decay = Math.exp(-w * dt);
        let cur = this._latchTarget + (c1 + c2 * dt) * decay;
        let vel = (c2 - w * (c1 + c2 * dt)) * decay;

        let settled = false;
        if (Math.abs(this._latchTarget - cur) < 0.0005 && Math.abs(vel) < 0.02) {
            cur = this._latchTarget;
            vel = 0;
            settled = true;
        }

        this._smoothCur = cur;
        this._smoothVel = vel;
        this._displayProgress = cur;
        this._applyVisualProgress(cur);

        if (settled)
            this._stopSmoothing();
    }

    _stopSmoothing() {
        if (!this._smoothTimeline)
            return;
        try {
            this._smoothTimeline.stop();
        } catch {
            // Timeline may already be stopped.
        }
        this._smoothTimeline = null;
    }

    _shouldUseLightTheme() {
        const mode = this._settings.get_string('theme-mode');
        if (mode === 'light')
            return true;
        if (mode === 'dark')
            return false;

        try {
            const scheme = this._interfaceSettings?.get_string('color-scheme');
            return scheme === 'prefer-light';
        } catch {
            return false;
        }
    }

    _buildCard(win, _index, cardW, cardH, activeWs, showBadges, windowTracker) {
        const sf = this._scaleFactor;
        const inset = Math.round(BASE_CARD_INSET * sf);
        const headerH = Math.round(BASE_HEADER_H * sf);
        const headerGap = Math.round(6 * sf);
        const innerW = Math.max(40, cardW - inset * 2);
        const previewH = Math.max(40, cardH - inset * 2 - headerH - headerGap);

        const card = new St.BoxLayout({
            style_class: 'sws-card-surface',
            orientation: Clutter.Orientation.VERTICAL,
            width: cardW,
            height: cardH,
            style: `padding: ${BASE_CARD_INSET}px;`,
        });
        card.set_pivot_point(0.5, 0.5);

        const header = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            height: headerH,
            x_expand: true,
            style: 'spacing: 8px; margin-bottom: 6px;',
        });

        const app = windowTracker.get_window_app(win);
        const smallIcon = this._createAppIcon(app, 18);
        smallIcon.set_y_align(Clutter.ActorAlign.CENTER);
        header.add_child(smallIcon);

        const titleLabel = new St.Label({
            text: win.get_title() || app?.get_name() || 'Window',
            style_class: 'sws-card-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        header.add_child(titleLabel);

        if (showBadges) {
            let badgeText = null;
            if (win.minimized) {
                badgeText = 'Min';
            } else if (!win.is_on_all_workspaces() && win.get_workspace() !== activeWs) {
                const wsIndex = win.get_workspace()?.index?.();
                if (typeof wsIndex === 'number' && wsIndex >= 0)
                    badgeText = `WS ${wsIndex + 1}`;
            }

            if (badgeText) {
                const badge = new St.Label({
                    text: badgeText,
                    style_class: 'sws-badge',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                header.add_child(badge);
            }
        }

        card.add_child(header);

        const previewBox = new St.Widget({
            style_class: 'sws-preview-frame',
            layout_manager: new Clutter.BinLayout(),
            width: innerW,
            height: previewH,
            x_expand: true,
            y_expand: true,
            clip_to_allocation: true,
        });

        const fallbackIcon = this._createAppIcon(app, 48);
        fallbackIcon.set_x_align(Clutter.ActorAlign.CENTER);
        fallbackIcon.set_y_align(Clutter.ActorAlign.CENTER);
        fallbackIcon.set_x_expand(true);
        fallbackIcon.set_y_expand(true);
        fallbackIcon.opacity = 185;
        previewBox.add_child(fallbackIcon);

        const windowActor = win.get_compositor_private();
        if (!win.minimized && windowActor) {
            const [actorW, actorH] = windowActor.get_size();
            if (actorW > 0 && actorH > 0) {
                const cloneScale = Math.min(1.0, innerW / actorW, previewH / actorH);
                const clone = new Clutter.Clone({
                    source: windowActor,
                    width: Math.max(1, Math.round(actorW * cloneScale)),
                    height: Math.max(1, Math.round(actorH * cloneScale)),
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                    x_expand: true,
                    y_expand: true,
                });
                fallbackIcon.visible = false;
                previewBox.add_child(clone);
                this._clones.push(clone);

                const destroyId = windowActor.connect('destroy', () => {
                    try {
                        clone.source = null;
                        clone.visible = false;
                        fallbackIcon.visible = true;
                    } catch {
                        // Overlay may already be tearing down.
                    }
                });
                this._actorSignalIds.push({ actor: windowActor, id: destroyId });
            }
        }

        card.add_child(previewBox);
        return card;
    }

    _createAppIcon(app, size) {
        if (app && typeof app.create_icon_texture === 'function') {
            try {
                const texture = app.create_icon_texture(size);
                if (texture)
                    return texture;
            } catch {
                // Fallback to St.Icon below.
            }
        }
        const gicon = app?.get_icon?.() ?? null;
        return new St.Icon({
            gicon,
            icon_name: gicon ? undefined : 'application-x-executable-symbolic',
            icon_size: size,
        });
    }

    _applyVisualProgress(progress) {
        if (!this._highlightPill || !this._track)
            return;

        const n = this._cards.length;
        if (n === 0)
            return;

        // Move with paint-time translations, not x/y. Setting x forces a relayout of the
        // whole strip every frame, which is what makes the motion look jagged.
        const pillX = progress * this._stride;
        this._highlightPill.translation_x = pillX;

        const trackX = this._computeTrackX(pillX);
        this._track.translation_x = trackX;

        if (this._scrollThumb && this._totalTrackW > this._viewportW) {
            const maxTrackShift = this._totalTrackW - this._viewportW;
            const ratio = maxTrackShift > 0 ? Math.max(0, Math.min(1, -trackX / maxTrackShift)) : 0;
            const maxThumbTravel = this._scrollTrackW - this._scrollThumb.width;
            this._scrollThumb.translation_x = ratio * maxThumbTravel;
        }

        for (let i = 0; i < n; i++) {
            const card = this._cards[i];
            const dist = Math.min(1.0, Math.abs(i - progress));
            // Scale only: per-frame opacity forces an offscreen pass per card.
            const scale = 1.02 - dist * 0.045;
            card.set_scale(scale, scale);
        }
    }

    _computeTrackX(pillX) {
        if (this._totalTrackW <= this._viewportW)
            return 0;
        const pillCenter = pillX + this._cardW / 2;
        const desired = (this._viewportW / 2) - pillCenter;
        const minTrackX = this._viewportW - this._totalTrackW;
        return Math.max(minTrackX, Math.min(0, desired));
    }

    _animateOut(targetIndex) {
        if (!this._panel || !this._highlightPill || !this._track) {
            this.destroyImmediate();
            return;
        }

        const reduced = prefersReducedMotion();
        const settleMs = reduced ? 0 : 120;
        const targetPillX = targetIndex * this._stride;
        const targetTrackX = Math.round(this._computeTrackX(targetPillX));

        for (let i = 0; i < this._cards.length; i++) {
            const card = this._cards[i];
            const selected = i === targetIndex;
            card.ease({
                opacity: selected ? 255 : 195,
                scale_x: selected ? 1.02 : 0.975,
                scale_y: selected ? 1.02 : 0.975,
                duration: settleMs,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        }

        this._highlightPill.ease({
            translation_x: targetPillX,
            duration: settleMs,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });

        this._track.ease({
            translation_x: targetTrackX,
            duration: settleMs,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });

        this._panel.ease({
            opacity: 0,
            scale_x: 0.97,
            scale_y: 0.97,
            duration: settleMs,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            onComplete: () => {
                this.destroyImmediate();
            },
        });
    }

    _disconnectStageKey() {
        if (this._stageKeyId) {
            try {
                global.stage.disconnect(this._stageKeyId);
            } catch {
                // Ignore if stage already disconnected.
            }
            this._stageKeyId = null;
        }
    }
}
