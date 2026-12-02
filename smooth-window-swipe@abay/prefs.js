import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const THEME_VALUES = ['auto', 'dark', 'light'];
const THEME_LABELS = ['Follow system', 'Dark frosted glass', 'Light frosted glass'];

export default class SmoothWindowSwipePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(560, 640);

        const page = new Adw.PreferencesPage({
            title: 'Gestures',
            icon_name: 'input-touchpad-symbolic',
        });
        window.add(page);

        const gesturesGroup = new Adw.PreferencesGroup({
            title: 'Windows 11 Touchpad Gestures',
            description: 'Configure multi-finger gestures to match Windows Precision Touchpad behavior.',
        });
        page.add(gesturesGroup);

        this._addSwitchRow(
            gesturesGroup,
            settings,
            'enable-window-swipe',
            '3-finger horizontal window switcher',
            'Slide 3 fingers left or right for a live Windows-style preview strip'
        );
        this._addSwitchRow(
            gesturesGroup,
            settings,
            'enable-vertical-gestures',
            '3-finger up/down for Overview and Show Desktop',
            'Swipe up for Overview (or restore minimized windows) and down to minimize all'
        );
        this._addSwitchRow(
            gesturesGroup,
            settings,
            'enable-workspace-gesture',
            '4-finger horizontal workspace switching',
            'Swipe 4 fingers left or right to switch workspaces'
        );

        const switcherGroup = new Adw.PreferencesGroup({
            title: 'Window Switcher Behavior',
        });
        page.add(switcherGroup);

        this._addSwitchRow(
            switcherGroup,
            settings,
            'all-workspaces',
            'Include windows from all workspaces',
            'Show windows across every workspace instead of only the active workspace'
        );
        this._addSwitchRow(
            switcherGroup,
            settings,
            'wrap-around',
            'Wrap around strip edges',
            'Loop between the first and last windows when swiping past the edges'
        );
        this._addSwitchRow(
            switcherGroup,
            settings,
            'show-workspace-badge',
            'Show status badges on cards',
            'Display Min or workspace badges on minimized and cross-workspace cards'
        );
        this._addSwitchRow(
            switcherGroup,
            settings,
            'invert-window-swipe',
            'Invert 3-finger horizontal direction',
            'Reverse left/right selection movement inside the window switcher'
        );

        this._addSwitchRow(
            switcherGroup,
            settings,
            'enable-latch',
            'Latch onto window cards',
            'Highlight resists near each card and flows smoothly between cards'
        );

        const themeModel = new Gtk.StringList();
        for (const label of THEME_LABELS)
            themeModel.append(label);

        const themeRow = new Adw.ComboRow({
            title: 'Switcher appearance',
            subtitle: 'Frosted glass surface theme for the overlay',
            model: themeModel,
        });
        const currentTheme = settings.get_string('theme-mode');
        const initialIdx = Math.max(0, THEME_VALUES.indexOf(currentTheme));
        themeRow.set_selected(initialIdx);
        themeRow.connect('notify::selected', () => {
            const selected = THEME_VALUES[themeRow.get_selected()] ?? 'auto';
            settings.set_string('theme-mode', selected);
        });
        switcherGroup.add(themeRow);

        const tuningGroup = new Adw.PreferencesGroup({
            title: 'Sensitivity & Workspace Direction',
        });
        page.add(tuningGroup);

        this._addSpinRow(
            tuningGroup,
            settings,
            'step-distance',
            'Swipe distance per window card',
            'Lower values make 3-finger scrubbing faster across cards (logical px)',
            60,
            320,
            5
        );
        this._addSpinRow(
            tuningGroup,
            settings,
            'latch-strength',
            'Latch strength',
            'How strongly the highlight sticks to each card before flowing on (higher = stickier)',
            10,
            90,
            5
        );
        this._addSpinRow(
            tuningGroup,
            settings,
            'vertical-threshold',
            'Vertical trigger distance',
            'Distance required before 3-finger Overview or Show Desktop triggers',
            20,
            120,
            2
        );
        this._addSpinRow(
            tuningGroup,
            settings,
            'workspace-threshold',
            '4-finger workspace trigger distance',
            'Distance required before 4-finger swipe switches workspaces',
            20,
            140,
            2
        );
        this._addSwitchRow(
            tuningGroup,
            settings,
            'follow-natural-scroll-workspaces',
            'Follow touchpad natural scrolling for workspaces',
            'Use GNOME touchpad natural-scroll setting for 4-finger workspace direction'
        );
        this._addSwitchRow(
            tuningGroup,
            settings,
            'invert-workspace-swipe',
            'Invert 4-finger workspace direction',
            'Flip left/right direction for 4-finger workspace switching'
        );
    }

    _addSwitchRow(group, settings, key, title, subtitle) {
        const row = new Adw.SwitchRow({
            title,
            subtitle,
        });
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(row);
    }

    _addSpinRow(group, settings, key, title, subtitle, lower, upper, stepIncrement) {
        const adjustment = new Gtk.Adjustment({
            lower,
            upper,
            step_increment: stepIncrement,
            page_increment: stepIncrement * 2,
            value: settings.get_int(key),
        });
        const row = new Adw.SpinRow({
            title,
            subtitle,
            adjustment,
            digits: 0,
        });
        settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(row);
    }
}
