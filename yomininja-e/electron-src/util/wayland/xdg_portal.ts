/*
 * Minimal XDG Desktop Portal client (org.freedesktop.portal.*) used on Wayland sessions.
 *
 * Wayland deliberately prevents applications from grabbing global keys or reading the
 * screen directly. The supported way to do it is through the XDG desktop portals:
 *  - org.freedesktop.portal.GlobalShortcuts  -> system wide hotkeys (KDE Plasma 5.27+, GNOME 48+, Hyprland, ...)
 *  - org.freedesktop.portal.Screenshot       -> screen capture without the screencast picker
 *
 * A GlobalShortcuts session lives as long as the D-Bus connection that created it,
 * so this client keeps a single persistent connection for the lifetime of the app.
 */

import type * as DBusNext from 'dbus-next';
import { EventEmitter } from 'events';
import { fileURLToPath } from 'url';

const PORTAL_BUS_NAME = 'org.freedesktop.portal.Desktop';
const PORTAL_OBJECT_PATH = '/org/freedesktop/portal/desktop';
const REQUEST_IFACE = 'org.freedesktop.portal.Request';
const SESSION_IFACE = 'org.freedesktop.portal.Session';
const GLOBAL_SHORTCUTS_IFACE = 'org.freedesktop.portal.GlobalShortcuts';
const SCREENSHOT_IFACE = 'org.freedesktop.portal.Screenshot';
const HOST_REGISTRY_IFACE = 'org.freedesktop.host.portal.Registry';

// Portal response codes
const RESPONSE_SUCCESS = 0;
const RESPONSE_CANCELLED = 1;

export type PortalShortcut = {
    id: string;
    description: string;
    preferredTrigger?: string;
};

export type BoundPortalShortcut = {
    id: string;
    description: string;
    triggerDescription: string;
};

type PortalResponse = {
    response: number;
    results: Record< string, DBusNext.Variant >;
};

/**
 * dbus-next connects to unix sockets through an optional native module (usocket), which isn't
 * bundled. Unix addresses are rewritten to its "socket" form, which uses Node's net module
 * (abstract sockets are supported by Node on Linux through a leading NUL byte).
 */
export function resolveSessionBusAddress(): string | undefined {

    const address = process.env.DBUS_SESSION_BUS_ADDRESS ||
        ( process.env.XDG_RUNTIME_DIR ? `unix:path=${process.env.XDG_RUNTIME_DIR}/bus` : undefined );

    if ( !address ) return;

    // D-Bus addresses escape bytes as %XX
    const unescape = ( value: string ) => value.replace(
        /%([0-9a-fA-F]{2})/g,
        ( _, hex ) => String.fromCharCode( parseInt( hex, 16 ) )
    );

    return address
        .split(';')
        .map( entry => {
            const [ family, rest = '' ] = entry.split( /:(.*)/s );
            if ( family !== 'unix' ) return entry;

            const params = Object.fromEntries(
                rest.split(',').map( pair => {
                    const [ key, ...value ] = pair.split('=');
                    return [ key, unescape( value.join('=') ) ];
                })
            );

            if ( params.path ) return `unix:socket=${params.path}`;
            if ( params.abstract ) return `unix:socket=\u0000${params.abstract}`;

            return entry;
        })
        .join(';');
}

let dbusModule: typeof DBusNext | null | undefined;

function loadDBus(): typeof DBusNext | null {
    if ( dbusModule !== undefined )
        return dbusModule;

    try {
        // Lazy require: the module is only needed (and only guaranteed to work) on Linux.
        dbusModule = require('dbus-next') as typeof DBusNext;
    } catch ( error ) {
        console.error('[xdg-portal] dbus-next is not available:', error);
        dbusModule = null;
    }

    return dbusModule;
}

export class XdgPortal extends EventEmitter {

    private bus: DBusNext.MessageBus | undefined;
    private connecting: Promise< boolean > | undefined;
    private tokenCounter = 0;
    private interfaceVersions = new Map< string, number >();
    private pendingRequests = new Map< string, ( response: PortalResponse ) => void >();

    private globalShortcutsSession: string | undefined;

    readonly appId: string | undefined;

    constructor( input?: { appId?: string } ) {
        super();
        this.appId = input?.appId;
    }

    connect(): Promise< boolean > {

        if ( this.bus )
            return Promise.resolve( true );

        if ( !this.connecting ) {
            this.connecting = this._connect()
                .finally( () => this.connecting = undefined );
        }

        return this.connecting;
    }

    private async _connect(): Promise< boolean > {

        const dbus = loadDBus();
        if ( !dbus ) return false;

        try {
            const busAddress = resolveSessionBusAddress();
            if ( !busAddress )
                throw new Error('DBUS_SESSION_BUS_ADDRESS is not set');

            const bus = dbus.sessionBus({ busAddress });

            await new Promise< void >( ( resolve, reject ) => {
                bus.once( 'connect', () => resolve() );
                bus.once( 'error', reject );
            });

            bus.on( 'error', ( error: unknown ) => console.error( '[xdg-portal] D-Bus error:', error ) );
            bus.on( 'message', this.handleMessage );

            this.bus = bus;

            await this.addMatch(
                `type='signal',sender='${PORTAL_BUS_NAME}',interface='${REQUEST_IFACE}',member='Response'`
            );
            await this.addMatch(
                `type='signal',sender='${PORTAL_BUS_NAME}',interface='${GLOBAL_SHORTCUTS_IFACE}'`
            );

            if ( this.appId )
                await this.registerHostApp( this.appId );

            return true;
        } catch ( error ) {
            console.error( '[xdg-portal] Unable to connect to the session bus:', error );
            this.disconnect();
            return false;
        }
    }

    disconnect() {
        try {
            this.bus?.disconnect();
        } catch {}
        this.bus = undefined;
        this.globalShortcutsSession = undefined;
        this.interfaceVersions.clear();
        this.pendingRequests.clear();
    }

    /**
     * Non sandboxed apps have no app id. Registering one lets the portal backend
     * associate shortcuts and permissions with this app (xdg-desktop-portal >= 1.19).
     * It must be done before any other portal call on this connection.
     */
    private async registerHostApp( appId: string ) {
        try {
            await this.callMethod({
                path: PORTAL_OBJECT_PATH,
                interface: HOST_REGISTRY_IFACE,
                member: 'Register',
                signature: 'sa{sv}',
                body: [ appId, {} ],
            });
            console.log(`[xdg-portal] Registered host app id "${appId}"`);
        } catch ( error: any ) {
            // Expected when the portal is older or no matching .desktop file is installed.
            console.log(`[xdg-portal] Host app registration skipped (${error?.message || error})`);
        }
    }

    async getInterfaceVersion( iface: string ): Promise< number > {

        if ( !await this.connect() ) return 0;

        const cached = this.interfaceVersions.get( iface );
        if ( cached !== undefined ) return cached;

        let version = 0;
        try {
            const reply = await this.callMethod({
                path: PORTAL_OBJECT_PATH,
                interface: 'org.freedesktop.DBus.Properties',
                member: 'Get',
                signature: 'ss',
                body: [ iface, 'version' ],
            });
            version = Number( reply?.[0]?.value ) || 0;
        } catch {
            version = 0;
        }

        this.interfaceVersions.set( iface, version );
        return version;
    }

    async isGlobalShortcutsSupported(): Promise< boolean > {
        return ( await this.getInterfaceVersion( GLOBAL_SHORTCUTS_IFACE ) ) > 0;
    }

    async isScreenshotSupported(): Promise< boolean > {
        return ( await this.getInterfaceVersion( SCREENSHOT_IFACE ) ) > 0;
    }

    /**
     * Replaces every shortcut bound by this app.
     * The portal only allows binding once per session, so a new session is created on every call.
     * The desktop may show a confirmation dialog, and the user stays in control of the final key combination.
     */
    async bindGlobalShortcuts( shortcuts: PortalShortcut[] ): Promise< BoundPortalShortcut[] > {

        if ( !await this.isGlobalShortcutsSupported() )
            throw new Error('GlobalShortcuts portal is not available');

        await this.closeGlobalShortcutsSession();

        if ( shortcuts.length === 0 )
            return [];

        const variant = this.variantFactory();

        const sessionResponse = await this.portalRequest({
            interface: GLOBAL_SHORTCUTS_IFACE,
            member: 'CreateSession',
            signature: 'a{sv}',
            buildBody: handleToken => [{
                handle_token: variant( 's', handleToken ),
                session_handle_token: variant( 's', this.nextToken('session') ),
            }],
        });

        if ( sessionResponse.response !== RESPONSE_SUCCESS )
            throw new Error(`GlobalShortcuts CreateSession failed (response ${sessionResponse.response})`);

        const sessionHandle = String( sessionResponse.results.session_handle?.value || '' );
        if ( !sessionHandle )
            throw new Error('GlobalShortcuts CreateSession returned no session handle');

        this.globalShortcutsSession = sessionHandle;

        const shortcutsBody = shortcuts.map( shortcut => {
            const options: Record< string, DBusNext.Variant > = {
                description: variant( 's', shortcut.description ),
            };
            if ( shortcut.preferredTrigger )
                options.preferred_trigger = variant( 's', shortcut.preferredTrigger );

            return [ shortcut.id, options ];
        });

        const bindResponse = await this.portalRequest({
            interface: GLOBAL_SHORTCUTS_IFACE,
            member: 'BindShortcuts',
            signature: 'oa(sa{sv})sa{sv}',
            buildBody: handleToken => [
                sessionHandle,
                shortcutsBody,
                '', // parent window
                { handle_token: variant( 's', handleToken ) },
            ],
            // The user may take a while to confirm the dialog
            timeoutMs: 5 * 60_000,
        });

        if ( bindResponse.response === RESPONSE_CANCELLED )
            throw new Error('Global shortcuts were rejected by the user');

        if ( bindResponse.response !== RESPONSE_SUCCESS )
            throw new Error(`GlobalShortcuts BindShortcuts failed (response ${bindResponse.response})`);

        return this.parseShortcutList( bindResponse.results.shortcuts?.value );
    }

    /** Opens the desktop's shortcut settings for this app (GlobalShortcuts v2+). */
    async configureGlobalShortcuts(): Promise< boolean > {

        if ( !this.globalShortcutsSession ) return false;

        if ( ( await this.getInterfaceVersion( GLOBAL_SHORTCUTS_IFACE ) ) < 2 )
            return false;

        try {
            await this.callMethod({
                path: PORTAL_OBJECT_PATH,
                interface: GLOBAL_SHORTCUTS_IFACE,
                member: 'ConfigureShortcuts',
                signature: 'osa{sv}',
                body: [ this.globalShortcutsSession, '', {} ],
            });
            return true;
        } catch ( error ) {
            console.error( '[xdg-portal] ConfigureShortcuts failed:', error );
            return false;
        }
    }

    async closeGlobalShortcutsSession() {

        const session = this.globalShortcutsSession;
        this.globalShortcutsSession = undefined;

        if ( !session || !this.bus ) return;

        try {
            await this.callMethod({
                path: session,
                interface: SESSION_IFACE,
                member: 'Close',
            });
        } catch ( error ) {
            console.error( '[xdg-portal] Failed to close the shortcuts session:', error );
        }
    }

    /**
     * Takes a screenshot of all monitors without user interaction.
     * Depending on the desktop, a permission dialog may be shown the first time.
     */
    async takeScreenshot(): Promise< string > {

        if ( !await this.isScreenshotSupported() )
            throw new Error('Screenshot portal is not available');

        const variant = this.variantFactory();

        const response = await this.portalRequest({
            interface: SCREENSHOT_IFACE,
            member: 'Screenshot',
            signature: 'sa{sv}',
            buildBody: handleToken => [
                '',
                {
                    handle_token: variant( 's', handleToken ),
                    modal: variant( 'b', false ),
                    interactive: variant( 'b', false ),
                },
            ],
            timeoutMs: 60_000,
        });

        if ( response.response !== RESPONSE_SUCCESS )
            throw new Error(`Screenshot portal request failed (response ${response.response})`);

        const uri = String( response.results.uri?.value || '' );
        if ( !uri )
            throw new Error('Screenshot portal returned no image');

        return uri.startsWith('file://') ? fileURLToPath( uri ) : uri;
    }

    private handleMessage = ( message: DBusNext.Message ) => {

        if ( message.type !== 4 /* SIGNAL */ ) return;

        if ( message.interface === REQUEST_IFACE && message.member === 'Response' ) {

            const resolve = this.pendingRequests.get( message.path );
            if ( !resolve ) return;

            this.pendingRequests.delete( message.path );

            const [ response, results ] = message.body;
            resolve({
                response: Number( response ),
                results: results || {},
            });
            return;
        }

        if ( message.interface === GLOBAL_SHORTCUTS_IFACE ) {

            const [ sessionHandle, ...args ] = message.body;
            if ( sessionHandle !== this.globalShortcutsSession ) return;

            if ( message.member === 'Activated' )
                this.emit( 'shortcut-activated', String( args[0] ) );

            else if ( message.member === 'Deactivated' )
                this.emit( 'shortcut-deactivated', String( args[0] ) );

            else if ( message.member === 'ShortcutsChanged' )
                this.emit( 'shortcuts-changed', this.parseShortcutList( args[0] ) );
        }
    }

    private parseShortcutList( value: any ): BoundPortalShortcut[] {

        if ( !Array.isArray( value ) ) return [];

        return value.map( ([ id, options ]: [ string, Record< string, DBusNext.Variant > ]) => ({
            id,
            description: String( options?.description?.value || '' ),
            triggerDescription: String( options?.trigger_description?.value || '' ),
        }));
    }

    /**
     * Performs a portal call that answers through a org.freedesktop.portal.Request object.
     * The expected request path is computed beforehand so the Response signal can't be missed.
     */
    private async portalRequest( input: {
        interface: string;
        member: string;
        signature: string;
        buildBody: ( handleToken: string ) => any[];
        timeoutMs?: number;
    }): Promise< PortalResponse > {

        const connected = await this.connect();

        // Unique connection name (e.g. ":1.42"), set at runtime but missing from dbus-next's typings
        const uniqueName: string | undefined = ( this.bus as any )?.name;

        if ( !connected || !uniqueName )
            throw new Error('Not connected to the session bus');

        const handleToken = this.nextToken('request');
        const sender = uniqueName.replace( /^:/, '' ).replace( /\./g, '_' );
        const requestPath = `${PORTAL_OBJECT_PATH}/request/${sender}/${handleToken}`;

        // Registered before the call is made, so a Response arriving right after the method reply can't be missed
        let timeout: NodeJS.Timeout | undefined;
        const responsePromise = new Promise< PortalResponse >( ( resolve, reject ) => {

            timeout = setTimeout( () => {
                this.pendingRequests.delete( requestPath );
                reject( new Error(`${input.member} timed out`) );
            }, input.timeoutMs || 30_000 );

            this.pendingRequests.set( requestPath, response => {
                clearTimeout( timeout );
                resolve( response );
            });
        });

        try {
            const reply = await this.callMethod({
                path: PORTAL_OBJECT_PATH,
                interface: input.interface,
                member: input.member,
                signature: input.signature,
                body: input.buildBody( handleToken ),
            });

            // Old portal versions may use a different request path
            const returnedPath = reply?.[0];
            if ( returnedPath && returnedPath !== requestPath ) {
                const resolve = this.pendingRequests.get( requestPath );
                this.pendingRequests.delete( requestPath );
                if ( resolve )
                    this.pendingRequests.set( returnedPath, resolve );
            }
        } catch ( error ) {
            clearTimeout( timeout );
            this.pendingRequests.delete( requestPath );
            responsePromise.catch( () => {} );
            throw error;
        }

        return responsePromise;
    }

    private async callMethod( input: {
        path: string;
        interface: string;
        member: string;
        signature?: string;
        body?: any[];
    }): Promise< any[] > {

        const dbus = loadDBus();
        if ( !dbus || !this.bus )
            throw new Error('Not connected to the session bus');

        const reply = await this.bus.call( new dbus.Message({
            destination: PORTAL_BUS_NAME,
            path: input.path,
            interface: input.interface,
            member: input.member,
            signature: input.signature,
            body: input.body || [],
        }));

        return reply?.body || [];
    }

    private async addMatch( rule: string ) {

        const dbus = loadDBus();
        if ( !dbus || !this.bus ) return;

        await this.bus.call( new dbus.Message({
            destination: 'org.freedesktop.DBus',
            path: '/org/freedesktop/DBus',
            interface: 'org.freedesktop.DBus',
            member: 'AddMatch',
            signature: 's',
            body: [ rule ],
        }));
    }

    private variantFactory() {
        const dbus = loadDBus();
        if ( !dbus ) throw new Error('dbus-next is not available');
        return ( signature: string, value: any ) => new dbus.Variant( signature, value );
    }

    private nextToken( prefix: string ): string {
        this.tokenCounter++;
        return `yomininja_${prefix}_${process.pid}_${this.tokenCounter}`;
    }
}

let portalInstance: XdgPortal | undefined;

/**
 * Shared portal connection. The app id must match an installed .desktop file
 * (see desktop_entry.ts), and it's only used the first time this is called.
 */
export function getXdgPortal( appId?: string ): XdgPortal {
    if ( !portalInstance )
        portalInstance = new XdgPortal({ appId });
    return portalInstance;
}
