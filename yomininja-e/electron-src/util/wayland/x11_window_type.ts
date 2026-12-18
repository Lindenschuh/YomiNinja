/*
 * Keeping an XWayland window above fullscreen windows on KDE Plasma.
 *
 * KWin stacks the focused fullscreen window above "keep above" windows, so an always-on-top
 * overlay ends up behind a focused fullscreen game. On-screen-display windows (like the volume
 * indicator) are stacked above it, and can still be focused. The type is a plain X11 property,
 * which Electron doesn't expose, so it's set with xprop.
 */

import { execFile } from 'child_process';

const ON_SCREEN_DISPLAY = '_KDE_NET_WM_WINDOW_TYPE_ON_SCREEN_DISPLAY';
const NORMAL = '_NET_WM_WINDOW_TYPE_NORMAL';

export function buildWindowTypeArgs( xWindowId: number, aboveFullscreen: boolean ): string[] {
    return [
        '-id', String( xWindowId ),
        '-f', '_NET_WM_WINDOW_TYPE', '32a',
        '-set', '_NET_WM_WINDOW_TYPE', aboveFullscreen ? ON_SCREEN_DISPLAY : NORMAL
    ];
}

/**
 * Sets the window type. KWin only moves the window to its new layer once its stacking is
 * re-evaluated, which `refreshStacking` should trigger (e.g. by toggling always-on-top).
 */
export function setX11WindowAboveFullscreen(
    xWindowId: number,
    aboveFullscreen: boolean,
    refreshStacking: () => void
): Promise< boolean > {
    return new Promise( resolve => {
        execFile( 'xprop', buildWindowTypeArgs( xWindowId, aboveFullscreen ), { timeout: 3000 }, error => {
            if ( error ) {
                console.error( '[wayland] Unable to set the overlay window type (is xprop installed?):', error.message );
                return resolve( false );
            }
            refreshStacking();
            resolve( true );
        });
    });
}
