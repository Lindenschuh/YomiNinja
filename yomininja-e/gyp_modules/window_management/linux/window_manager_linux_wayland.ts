/*
 * Window management for Wayland sessions.
 *
 * Wayland doesn't let clients inspect or activate other windows, so:
 *  - YomiNinja's own windows are handled through Electron.
 *  - Other windows are handled through the compositor: KWin scripting (KDE Plasma),
 *    hyprctl (Hyprland), swaymsg (Sway) or niri msg (niri).
 *  - XWayland windows can still be reached with xdotool as a last resort.
 */

import { BrowserWindow, screen } from 'electron';
import { Position, Rectangle, TaskbarProperties, WindowManagerNativeInterface, WindowProperties } from '../window_manager';
import { WindowManagerLinuxXDoTool } from './window_manager_linux_xdotool';
import { detectCompositor, getFocusedDisplay } from '../../../electron-src/util/wayland/wayland_compositor';
import { commandExists, runCommand as run } from '../../../electron-src/util/wayland/commands';
import { KWinScriptRunner } from '../../../electron-src/util/wayland/kwin_script';
import { getBrowserWindowHandle } from '../../../electron-src/util/browserWindow.util';
import { isNativeWayland } from '../../../electron-src/util/environment.util';

type ExternalWindowRef =
    { kind: 'hyprland', address: string } |
    { kind: 'sway', id: number } |
    { kind: 'niri', id: number } |
    { kind: 'kwin', title: string, matchId: string } |
    { kind: 'xwayland', id: number };

/**
 * Parses the reply of KWin's window search (org.kde.krunner1.Match on /WindowsRunner), as printed by gdbus:
 * ([('0_{uuid}', 'Window title', 'icon', 100, 0.8, {...}), ...],)
 */
export function parseKWinWindowMatches( reply: string ): { matchId: string, title: string }[] {
    const results: { matchId: string, title: string }[] = [];
    const pattern = /\((['"])(\d+_\{[^}]+\})\1, (?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)")/g;
    let match: RegExpExecArray | null;
    while ( ( match = pattern.exec( reply ) ) ) {
        const rawTitle = match[3] ?? match[4] ?? '';
        results.push({ matchId: match[2], title: rawTitle.replace( /\\(.)/g, '$1' ) });
    }
    return results;
}

export class WindowManagerLinuxWayland implements WindowManagerNativeInterface {

    // Compositor window ids aren't always numeric, they are mapped to synthetic handles
    private externalWindows = new Map< number, ExternalWindowRef >();
    private nextHandle = 1_000_000_000;

    private kwinScripts = new KWinScriptRunner();

    private xdotool = process.env.DISPLAY && commandExists('xdotool') ?
        new WindowManagerLinuxXDoTool() :
        undefined;

    private getOwnWindow( handle: number ): BrowserWindow | undefined {
        return BrowserWindow.getAllWindows().find( window => {
            if ( window.isDestroyed() ) return false;
            try {
                return getBrowserWindowHandle( window ) === handle;
            } catch {
                return false;
            }
        });
    }

    private ownWindowProperties( window: BrowserWindow ): WindowProperties {
        const bounds = window.getBounds();
        return {
            handle: getBrowserWindowHandle( window ),
            title: window.getTitle(),
            size: { width: bounds.width, height: bounds.height },
            position: { x: bounds.x, y: bounds.y },
        };
    }

    private registerExternalWindow( ref: ExternalWindowRef ): number {

        for ( const [ handle, existing ] of this.externalWindows ) {
            if ( JSON.stringify( existing ) === JSON.stringify( ref ) )
                return handle;
        }

        const handle = this.nextHandle++;
        this.externalWindows.set( handle, ref );
        return handle;
    }

    async searchWindowByTitle( title: string ): Promise< WindowProperties[] > {

        const results: WindowProperties[] = BrowserWindow.getAllWindows()
            .filter( window => !window.isDestroyed() && window.getTitle().includes( title ) )
            .map( window => this.ownWindowProperties( window ) );

        if ( results.length > 0 ) return results;

        try {
            results.push( ...await this.searchCompositorWindows( title ) );
        } catch ( error ) {
            console.error( '[wayland] Window search failed:', error );
        }

        if ( results.length > 0 || !this.xdotool ) return results;

        // XWayland windows
        try {
            const xWindows = await this.xdotool.searchWindowByTitle( title );
            return xWindows.map( window => ({
                ...window,
                handle: this.registerExternalWindow({ kind: 'xwayland', id: window.handle }),
            }));
        } catch {
            return [];
        }
    }

    private async searchCompositorWindows( title: string ): Promise< WindowProperties[] > {

        const matches = ( value?: string ) => Boolean( value?.includes( title ) );

        switch ( detectCompositor() ) {

            case 'hyprland': {
                if ( !commandExists('hyprctl') ) return [];

                const clients = JSON.parse( await run( 'hyprctl', [ '-j', 'clients' ] ) );

                return clients
                    .filter( ( client: any ) => matches( client.title ) )
                    .map( ( client: any ) => ({
                        handle: this.registerExternalWindow({ kind: 'hyprland', address: client.address }),
                        title: client.title,
                        position: { x: client.at?.[0] || 0, y: client.at?.[1] || 0 },
                        size: { width: client.size?.[0] || 0, height: client.size?.[1] || 0 },
                    }));
            }

            case 'sway': {
                if ( !commandExists('swaymsg') ) return [];

                const tree = JSON.parse( await run( 'swaymsg', [ '-t', 'get_tree', '-r' ] ) );
                const found: WindowProperties[] = [];

                const walk = ( node: any ) => {
                    if ( node.pid && matches( node.name ) ) {
                        found.push({
                            handle: this.registerExternalWindow({ kind: 'sway', id: node.id }),
                            title: node.name,
                            position: { x: node.rect?.x || 0, y: node.rect?.y || 0 },
                            size: { width: node.rect?.width || 0, height: node.rect?.height || 0 },
                        });
                    }
                    [ ...( node.nodes || [] ), ...( node.floating_nodes || [] ) ].forEach( walk );
                };
                walk( tree );

                return found;
            }

            case 'niri': {
                if ( !commandExists('niri') ) return [];

                const windows = JSON.parse( await run( 'niri', [ 'msg', '-j', 'windows' ] ) );

                return windows
                    .filter( ( window: any ) => matches( window.title ) )
                    .map( ( window: any ) => ({
                        handle: this.registerExternalWindow({ kind: 'niri', id: window.id }),
                        title: window.title,
                        position: { x: 0, y: 0 },
                        size: { width: 0, height: 0 },
                    }));
            }

            case 'kde': {
                // KWin's window search, the one KRunner uses. It matches titles and app names.
                if ( !commandExists('gdbus') ) return [];

                const reply = await run( 'gdbus', [
                    'call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/WindowsRunner',
                    '--method', 'org.kde.krunner1.Match', title
                ]);

                return parseKWinWindowMatches( reply )
                    .filter( window => matches( window.title ) )
                    .map( window => ({
                        handle: this.registerExternalWindow({ kind: 'kwin', title: window.title, matchId: window.matchId }),
                        title: window.title,
                        position: { x: 0, y: 0 },
                        size: { width: 0, height: 0 },
                    }));
            }
        }

        return [];
    }

    async setForegroundWindow( windowHandle: number ): Promise< void > {

        const ownWindow = this.getOwnWindow( windowHandle );

        // Unfocusable windows (the overlay without focus) can't be activated, only shown
        if ( ownWindow && !ownWindow.isFocusable() ) {
            if ( !ownWindow.isVisible() ) ownWindow.showInactive();
            return;
        }

        if ( ownWindow ) {

            // Through XWayland the handle is an X11 window id. Activation requests from xdotool
            // are less likely to be blocked by focus stealing prevention than the app's own.
            if ( !isNativeWayland && this.xdotool ) {
                this.xdotool.activateWindow( windowHandle );
                return;
            }

            if ( !ownWindow.isVisible() ) ownWindow.showInactive();
            ownWindow.focus();
            return;
        }

        const ref = this.externalWindows.get( windowHandle );

        try {
            if ( !ref ) {
                // Probably an X11 window id from a capture source
                if ( this.xdotool ) this.xdotool.activateWindow( windowHandle );
                return;
            }

            switch ( ref.kind ) {
                case 'hyprland':
                    await run( 'hyprctl', [ 'dispatch', 'focuswindow', `address:${ref.address}` ] );
                    break;
                case 'sway':
                    await run( 'swaymsg', [ `[con_id=${ref.id}]`, 'focus' ] );
                    break;
                case 'niri':
                    await run( 'niri', [ 'msg', 'action', 'focus-window', '--id', String( ref.id ) ] );
                    break;
                case 'kwin':
                    try {
                        await run( 'gdbus', [
                            'call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/WindowsRunner',
                            '--method', 'org.kde.krunner1.Run', ref.matchId, ''
                        ]);
                    } catch {
                        await this.activateKWinWindow( ref.title );
                    }
                    break;
                case 'xwayland':
                    this.xdotool?.activateWindow( ref.id );
                    break;
            }
        } catch ( error ) {
            console.error( '[wayland] Unable to activate window:', error );
        }
    }

    /** Activates the first window whose title contains `title` through a temporary KWin script. */
    private async activateKWinWindow( title: string ) {
        await this.kwinScripts.run(`
            const title = ${JSON.stringify( title )};
            const windows = workspace.windowList ? workspace.windowList() : workspace.clientList();
            const target = windows.find( w => w.normalWindow && w.caption.includes( title ) );
            if ( target ) {
                if ( target.minimized ) target.minimized = false;
                if ( "activeWindow" in workspace ) workspace.activeWindow = target;
                else workspace.activeClient = target;
            }
        `);
    }

    /**
     * Native Wayland clients can't move their own windows or keep them above others,
     * so it's done through the compositor for YomiNinja's windows (matched by pid and title).
     */
    private async placeOwnWindowThroughCompositor(
        window: BrowserWindow,
        options: { bounds?: Partial< Rectangle >, keepAbove?: boolean }
    ) {
        const title = window.getTitle();
        const { bounds, keepAbove } = options;
        const current = window.getBounds();
        const target = {
            x: Math.round( bounds?.x ?? current.x ),
            y: Math.round( bounds?.y ?? current.y ),
            width: Math.round( bounds?.width ?? current.width ),
            height: Math.round( bounds?.height ?? current.height ),
        };

        switch ( detectCompositor() ) {

            case 'kde':
                return this.kwinScripts.run(`
                    const windows = workspace.windowList ? workspace.windowList() : workspace.clientList();
                    const target = windows.find( w => w.pid === ${process.pid} && w.caption === ${JSON.stringify( title )} );
                    if ( target ) {
                        ${ bounds ? `
                        const wasFullScreen = target.fullScreen;
                        if ( wasFullScreen ) target.fullScreen = false;
                        target.frameGeometry = {
                            x: ${target.x}, y: ${target.y},
                            width: ${target.width}, height: ${target.height}
                        };
                        if ( wasFullScreen ) target.fullScreen = true;` : '' }
                        ${ keepAbove !== undefined ? `target.keepAbove = ${keepAbove};` : '' }
                    }
                `);

            case 'hyprland': {
                if ( !commandExists('hyprctl') ) return;
                const selector = `title:^(${title.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' )})$`;
                const commands = [ `dispatch setfloating ${selector}` ];
                if ( bounds ) {
                    commands.push(
                        `dispatch resizewindowpixel exact ${target.width} ${target.height},${selector}`,
                        `dispatch movewindowpixel exact ${target.x} ${target.y},${selector}`,
                    );
                }
                if ( keepAbove !== undefined )
                    commands.push(`dispatch setprop ${selector} pin ${keepAbove ? 1 : 0}`);
                await run( 'hyprctl', [ '--batch', commands.join(' ; ') ] );
                return;
            }

            case 'sway': {
                if ( !commandExists('swaymsg') ) return;
                const criteria = `[pid=${process.pid} title="^${title.replace( /["\\]/g, '\\$&' ).replace( /[.*+?^${}()|[\]]/g, '\\$&' )}$"]`;
                const commands = [ 'floating enable' ];
                if ( bounds ) {
                    commands.push(
                        `resize set ${target.width} ${target.height}`,
                        `move absolute position ${target.x} ${target.y}`,
                    );
                }
                await run( 'swaymsg', [ `${criteria} ${commands.join(', ')}` ] );
                return;
            }
        }
    }

    setWindowAlwaysOnTop = ( windowHandle: number, alwaysOnTop: boolean ) => {
        const ownWindow = this.getOwnWindow( windowHandle );
        if ( !ownWindow || !isNativeWayland ) return;

        this.placeOwnWindowThroughCompositor( ownWindow, { keepAbove: alwaysOnTop } )
            .catch( error => console.error( '[wayland] Unable to keep the window on top:', error ) );
    }

    async getWindowProperties( windowHandle: number ): Promise< WindowProperties | undefined > {

        const ownWindow = this.getOwnWindow( windowHandle );
        if ( ownWindow ) return this.ownWindowProperties( ownWindow );

        const ref = this.externalWindows.get( windowHandle );

        if ( ref?.kind === 'xwayland' && this.xdotool ) {
            const properties = await this.xdotool.getWindowProperties( ref.id ).catch( () => undefined );
            return properties && { ...properties, handle: windowHandle };
        }

        if ( !ref && this.xdotool )
            return this.xdotool.getWindowProperties( windowHandle ).catch( () => undefined );
    }

    async getAllWindows(): Promise< WindowProperties[] > {
        return BrowserWindow.getAllWindows()
            .filter( window => !window.isDestroyed() )
            .map( window => this.ownWindowProperties( window ) );
    }

    getTaskBarProps(): TaskbarProperties {
        return {
            auto_hide: true,
            position: { x: 0, y: 0 },
            size: { width: 0, height: 0 },
        };
    }

    setWindowBounds = ( windowHandle: number, bounds: Partial< Rectangle > ) => {

        // Only possible for YomiNinja's own windows
        const ownWindow = this.getOwnWindow( windowHandle );
        if ( !ownWindow ) return;

        if ( !isNativeWayland )
            return ownWindow.setBounds( bounds );

        this.placeOwnWindowThroughCompositor( ownWindow, { bounds } )
            .catch( error => console.error( '[wayland] Unable to move the window:', error ) );
    }

    /**
     * Wayland doesn't expose the global cursor position.
     * The center of the compositor's focused monitor is used instead, which is
     * what callers need to pick the display to capture and to place the overlay on.
     */
    async getCursorPosition(): Promise< Position > {

        const display = await getFocusedDisplay();

        if ( display ) {
            return {
                x: Math.round( display.bounds.x + display.bounds.width / 2 ),
                y: Math.round( display.bounds.y + display.bounds.height / 2 ),
            };
        }

        return screen.getCursorScreenPoint();
    }
}
