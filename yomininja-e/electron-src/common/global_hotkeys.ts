/*
 * System wide keyboard hotkeys.
 *
 * X11, Windows and macOS: Electron's globalShortcut.
 * Wayland: Electron's globalShortcut (X11 key grabs through XWayland) only fires while an
 * XWayland window has focus, so hotkeys are bound through the XDG GlobalShortcuts portal
 * instead (KDE Plasma 5.27+, GNOME 48+, Hyprland, ...). When the portal isn't available,
 * it falls back to globalShortcut. The remote control HTTP API and the command line
 * flags (e.g. `yomininja --ocr`) can be bound to compositor shortcuts as an alternative.
 */

import { globalShortcut } from 'electron';
import { join } from 'path';
import { isWaylandSession } from '../util/environment.util';
import { getXdgPortal, XdgPortal } from '../util/wayland/xdg_portal';
import { electronAcceleratorToXdgTrigger } from '../util/wayland/accelerator';
import { ensureDesktopEntry } from '../util/wayland/desktop_entry';
import { detectCompositor } from '../util/wayland/wayland_compositor';
import { runCommand } from '../util/wayland/commands';
import { ICONS_DIR } from '../util/directories.util';

export type HotkeyOwner = 'app' | 'overlay';

type HotkeyRegistration = {
    key: string;
    owner: HotkeyOwner;
    name: string;
    accelerator: string;
    description: string;
    handler: () => void;
};

type Backend = 'electron' | 'portal';

class GlobalHotkeys {

    private registrations = new Map< string, HotkeyRegistration >();
    private portalIds = new Map< string, string >(); // portal shortcut id -> registration key
    private electronAccelerators = new Map< string, string >(); // registration key -> accelerator

    private backend: Backend = (
        isWaylandSession && process.env.YOMININJA_DISABLE_SHORTCUTS_PORTAL !== '1'
    ) ? 'portal' : 'electron';

    private portal: XdgPortal | undefined;
    private portalAppId: string | undefined;
    private syncTimer: NodeJS.Timeout | undefined;
    private syncing: Promise< void > | undefined;
    private syncRequested = false;
    private lastBoundSignature: string | undefined;

    get activeBackend(): Backend {
        return this.backend;
    }

    register( input: {
        owner: HotkeyOwner;
        name: string;
        accelerator: string;
        description: string;
        handler: () => void;
    }) {

        if ( !input.accelerator ) return;

        const key = `${input.owner}:${input.name}`;

        const registration: HotkeyRegistration = { ...input, key };
        this.registrations.set( key, registration );

        if ( this.backend === 'electron' )
            this.registerWithElectron( registration );
        else
            this.scheduleSync();
    }

    unregisterOwner( owner: HotkeyOwner ) {

        for ( const [ key, registration ] of this.registrations ) {

            if ( registration.owner !== owner ) continue;

            this.registrations.delete( key );
            this.unregisterFromElectron( key );
        }

        if ( this.backend === 'portal' )
            this.scheduleSync();
    }

    unregisterAll() {
        globalShortcut.unregisterAll();
        this.electronAccelerators.clear();
        this.registrations.clear();
        this.portal?.closeGlobalShortcutsSession();
    }

    /** Opens the desktop's shortcut settings, when supported (GlobalShortcuts portal v2). */
    async openSystemShortcutSettings(): Promise< boolean > {
        if ( this.backend !== 'portal' || !this.portal ) return false;
        return this.portal.configureGlobalShortcuts();
    }

    private registerWithElectron( registration: HotkeyRegistration ) {

        this.unregisterFromElectron( registration.key );

        try {
            const success = globalShortcut.register(
                registration.accelerator,
                registration.handler
            );

            if ( success )
                this.electronAccelerators.set( registration.key, registration.accelerator );
            else
                console.warn(`[hotkeys] "${registration.accelerator}" is already in use by another application`);

        } catch ( error ) {
            console.error(`[hotkeys] Invalid hotkey "${registration.accelerator}":`, error);
        }
    }

    private unregisterFromElectron( key: string ) {

        const accelerator = this.electronAccelerators.get( key );
        if ( !accelerator ) return;

        this.electronAccelerators.delete( key );

        // The same accelerator might still be used by another registration
        const stillUsed = [ ...this.electronAccelerators.values() ].includes( accelerator );
        if ( !stillUsed )
            globalShortcut.unregister( accelerator );
    }

    private fallbackToElectron( reason: string ) {

        if ( this.backend === 'electron' ) return;

        console.warn(`[hotkeys] ${reason}. Falling back to Electron's globalShortcut: hotkeys will only work while a YomiNinja (XWayland) window is focused. Bind the remote control API or "yomininja --ocr" to a desktop shortcut instead.`);

        this.backend = 'electron';
        this.portal?.closeGlobalShortcutsSession();

        this.registrations.forEach( registration => this.registerWithElectron( registration ) );
    }

    private scheduleSync() {
        // Both controllers register several hotkeys in a row, bind them all at once
        clearTimeout( this.syncTimer );
        this.syncTimer = setTimeout( () => this.syncPortal(), 300 );
    }

    private async syncPortal() {

        if ( this.syncing ) {
            this.syncRequested = true;
            return;
        }

        this.syncing = this._syncPortal()
            .catch( error => console.error( '[hotkeys] Portal sync failed:', error ) )
            .finally( () => {
                this.syncing = undefined;
                if ( this.syncRequested ) {
                    this.syncRequested = false;
                    this.syncPortal();
                }
            });
    }

    private async initPortal(): Promise< XdgPortal > {

        if ( this.portal ) return this.portal;

        this.portalAppId = ensureDesktopEntry( join( ICONS_DIR, 'icon_512x512.png' ) );
        this.portal = getXdgPortal( this.portalAppId );

        this.portal.on( 'shortcut-activated', ( shortcutId: string ) => {

            const key = this.portalIds.get( shortcutId );
            const registration = key ? this.registrations.get( key ) : undefined;

            registration?.handler();
        });

        this.portal.on( 'shortcuts-changed', shortcuts => {
            console.log( '[hotkeys] Shortcuts changed in the system settings:', shortcuts );
        });

        return this.portal;
    }

    private async _syncPortal() {

        if ( this.backend !== 'portal' ) return;

        const portal = await this.initPortal();

        if ( !await portal.isGlobalShortcutsSupported() )
            return this.fallbackToElectron('The GlobalShortcuts portal is not available on this desktop');

        const shortcuts = [ ...this.registrations.values() ]
            .map( registration => {

                const trigger = electronAcceleratorToXdgTrigger( registration.accelerator );

                // The trigger is part of the id: portals only use the preferred trigger the first
                // time an id is seen, so a hotkey changed in YomiNinja's settings needs a new id
                const id = `${registration.key}:${trigger || registration.accelerator}`
                    .replace( /[^A-Za-z0-9_:+-]/g, '_' );

                return {
                    id,
                    key: registration.key,
                    description: registration.description,
                    preferredTrigger: trigger,
                };
            })
            .sort( ( a, b ) => a.id.localeCompare( b.id ) );

        const signature = JSON.stringify( shortcuts );
        if ( signature === this.lastBoundSignature ) return;

        this.portalIds = new Map( shortcuts.map( shortcut => [ shortcut.id, shortcut.key ] ) );

        try {
            const bound = await portal.bindGlobalShortcuts( shortcuts );
            this.lastBoundSignature = signature;

            console.log('[hotkeys] Global shortcuts bound through the XDG portal:');
            bound.forEach( shortcut => {
                console.log(`  ${shortcut.description}: ${shortcut.triggerDescription || '(not assigned, set it in the system settings)'}`);
            });

            this.cleanUpStaleKdeShortcuts();
        } catch ( error: any ) {
            this.lastBoundSignature = undefined;
            this.fallbackToElectron(`Unable to bind global shortcuts through the portal (${error?.message || error})`);
        }
    }

    /**
     * KDE keeps every shortcut id ever bound, and inactive ones still reserve their keys.
     * Removing the ones from previous hotkey settings keeps the system settings tidy.
     */
    private cleanUpStaleKdeShortcuts() {

        if ( detectCompositor() !== 'kde' || !this.portalAppId ) return;

        const componentPath = '/component/' + this.portalAppId.replace( /[^A-Za-z0-9]/g, '_' );

        runCommand( 'gdbus', [
            'call', '--session',
            '--dest', 'org.kde.kglobalaccel',
            '--object-path', componentPath,
            '--method', 'org.kde.kglobalaccel.Component.cleanUp'
        ], 5000 ).catch( () => {} ); // Best effort
    }
}

export const globalHotkeys = new GlobalHotkeys();
