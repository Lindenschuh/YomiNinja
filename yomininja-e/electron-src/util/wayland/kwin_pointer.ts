/*
 * Global cursor position on KDE Plasma (Wayland).
 *
 * Wayland doesn't tell apps where the cursor is outside their own windows, but KWin's scripting API
 * does. A small KWin script reports every cursor move to a D-Bus object exported here. Coordinates are
 * KWin's logical ones, which match Electron's screen coordinates (DIPs).
 */

import { EventEmitter } from 'events';
import fs from 'fs';
import { resolveSessionBusAddress } from './xdg_portal';
import { loadKWinScript, unloadKWinScript, unloadKWinScriptSync } from './kwin_script';

const SERVICE_NAME = 'org.yomininja.PointerFeed';
const OBJECT_PATH = '/PointerFeed';
const INTERFACE_NAME = 'org.yomininja.PointerFeed';
// Fixed name: loading it again replaces a script left behind by a crashed instance
const KWIN_PLUGIN_NAME = 'yomininja_pointer_feed';

export function buildKWinPointerScript(): string {
    // callDBus passes whole numbers as int32, matching the "ii" signature
    return `
        function report() {
            const position = workspace.cursorPos;
            callDBus(
                ${JSON.stringify( SERVICE_NAME )}, ${JSON.stringify( OBJECT_PATH )},
                ${JSON.stringify( INTERFACE_NAME )}, "Position",
                Math.round( position.x ), Math.round( position.y )
            );
        }
        workspace.cursorPosChanged.connect( report );
        report();
    `;
}

export class KWinPointerFeed extends EventEmitter {

    private bus: any;
    private running = false;
    private scriptPath: string | undefined;

    get isRunning(): boolean {
        return this.running;
    }

    async start(): Promise< boolean > {

        if ( this.running ) return true;

        try {
            const dbus = require('dbus-next');
            const { Interface } = dbus.interface;

            const feed = this;
            class PointerFeedInterface extends Interface {
                Position( x: number, y: number ) {
                    feed.emit( 'position', { x, y } );
                }
            }
            // Must come after the method is defined
            PointerFeedInterface.configureMembers({
                methods: { Position: { inSignature: 'ii', outSignature: '' } }
            });

            this.bus = dbus.sessionBus({ busAddress: resolveSessionBusAddress() });
            this.bus.on( 'error', ( error: Error ) => console.error( '[pointer] D-Bus error:', error.message ) );

            // DBUS_NAME_FLAG_DO_NOT_QUEUE: fail instead of waiting if another instance owns it
            const reply = await this.bus.requestName( SERVICE_NAME, 4 );
            if ( reply !== 1 && reply !== 4 ) // primary owner / already owner
                throw new Error(`the D-Bus name ${SERVICE_NAME} is taken`);

            this.bus.export( OBJECT_PATH, new ( PointerFeedInterface as any )( INTERFACE_NAME ) );

            await this.loadKWinScript();

            this.running = true;
            console.log('[pointer] Following the cursor through KWin');
            return true;
        }
        catch ( error: any ) {
            console.error( '[pointer] Unable to follow the cursor through KWin:', error?.message || error );
            await this.stop();
            return false;
        }
    }

    private async loadKWinScript() {
        // Replaces a script left behind by a crashed instance
        await unloadKWinScript( KWIN_PLUGIN_NAME );
        this.scriptPath = await loadKWinScript( buildKWinPointerScript(), KWIN_PLUGIN_NAME );
    }

    async stop() {

        const wasRunning = this.running;
        this.running = false;

        if ( wasRunning || this.scriptPath )
            await unloadKWinScript( KWIN_PLUGIN_NAME );

        if ( this.scriptPath ) {
            fs.promises.unlink( this.scriptPath ).catch( () => {} );
            this.scriptPath = undefined;
        }

        if ( this.bus ) {
            try { this.bus.disconnect(); } catch {}
            this.bus = undefined;
        }
    }

    /** Synchronous cleanup for process exit: the script would otherwise keep calling a missing service. */
    stopSync() {
        if ( !this.running ) return;
        this.running = false;
        unloadKWinScriptSync( KWIN_PLUGIN_NAME );
        if ( this.scriptPath ) {
            try { fs.unlinkSync( this.scriptPath ); } catch {}
        }
    }
}
