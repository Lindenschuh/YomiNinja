/*
 * Compositor specific helpers for Wayland sessions.
 *
 * On Wayland an app can't read the global cursor position or capture the screen by itself.
 * These helpers ask the compositor (KWin, Hyprland, Sway, niri) which monitor is focused,
 * and take screenshots through the tools each desktop provides, falling back to the
 * XDG Screenshot portal (GNOME and others).
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { screen } from 'electron';
import { getXdgPortal } from './xdg_portal';
import { commandExists, runCommand as run } from './commands';

export type WaylandCompositor = 'kde' | 'gnome' | 'hyprland' | 'sway' | 'niri' | 'unknown';

export type WaylandOutput = {
    name: string;
    // Logical position, in the same coordinate space as Electron's display bounds
    x: number;
    y: number;
};

export type WaylandScreenshot = {
    image: Buffer;
    display?: Electron.Display;
    method: string;
};

let compositor: WaylandCompositor | undefined;

export function detectCompositor(): WaylandCompositor {

    if ( compositor ) return compositor;

    const desktop = ( process.env.XDG_CURRENT_DESKTOP || '' ).toLowerCase();

    if ( process.env.HYPRLAND_INSTANCE_SIGNATURE || desktop.includes('hyprland') )
        compositor = 'hyprland';

    else if ( process.env.SWAYSOCK || desktop.includes('sway') )
        compositor = 'sway';

    else if ( process.env.NIRI_SOCKET || desktop.includes('niri') )
        compositor = 'niri';

    else if ( desktop.includes('kde') )
        compositor = 'kde';

    else if ( desktop.includes('gnome') )
        compositor = 'gnome';

    else
        compositor = 'unknown';

    return compositor;
}

function parseJson( text: string ): any {
    // Some tools print warnings before the JSON payload
    const start = text.search( /[\[{]/ );
    return JSON.parse( start > 0 ? text.slice( start ) : text );
}

// KDE output positions rarely change, no need to query them on every hotkey press
let kdeOutputsCache: { at: number, outputs: WaylandOutput[] } | undefined;

async function getKdeOutputs(): Promise< WaylandOutput[] > {

    if ( kdeOutputsCache && Date.now() - kdeOutputsCache.at < 10_000 )
        return kdeOutputsCache.outputs;

    const json = parseJson( await run( 'kscreen-doctor', [ '-j' ] ) );

    const outputs: WaylandOutput[] = ( json?.outputs || [] )
        .filter( ( output: any ) => output.enabled !== false )
        .map( ( output: any ) => ({
            name: String( output.name ),
            x: Number( output.pos?.x ) || 0,
            y: Number( output.pos?.y ) || 0,
        }));

    kdeOutputsCache = { at: Date.now(), outputs };
    return outputs;
}

async function queryFocusedOutput(): Promise< WaylandOutput | undefined > {

    switch ( detectCompositor() ) {

        case 'kde': {
            if ( !commandExists('gdbus') || !commandExists('kscreen-doctor') ) return;

            const reply = await run( 'gdbus', [
                'call', '--session',
                '--dest', 'org.kde.KWin',
                '--object-path', '/KWin',
                '--method', 'org.kde.KWin.activeOutputName'
            ]);
            // Reply format: ('DP-2',)
            const name = reply.match( /'([^']+)'/ )?.[1];
            if ( !name ) return;

            return ( await getKdeOutputs() ).find( output => output.name === name );
        }

        case 'hyprland': {
            if ( !commandExists('hyprctl') ) return;

            const monitors = parseJson( await run( 'hyprctl', [ '-j', 'monitors' ] ) );
            const focused = monitors?.find( ( monitor: any ) => monitor.focused );
            if ( !focused ) return;

            return { name: focused.name, x: focused.x, y: focused.y };
        }

        case 'sway': {
            if ( !commandExists('swaymsg') ) return;

            const outputs = parseJson( await run( 'swaymsg', [ '-t', 'get_outputs', '-r' ] ) );
            const focused = outputs?.find( ( output: any ) => output.focused );
            if ( !focused ) return;

            return { name: focused.name, x: focused.rect?.x || 0, y: focused.rect?.y || 0 };
        }

        case 'niri': {
            if ( !commandExists('niri') ) return;

            const focused = parseJson( await run( 'niri', [ 'msg', '-j', 'focused-output' ] ) );
            if ( !focused?.name ) return;

            return {
                name: focused.name,
                x: focused.logical?.x || 0,
                y: focused.logical?.y || 0
            };
        }
    }
}

let focusedOutputCache: { at: number, output: WaylandOutput | undefined } | undefined;

/** The monitor the compositor considers active (usually the one with the cursor or the focused window). */
export async function getFocusedOutput(): Promise< WaylandOutput | undefined > {

    // Several callers ask for it while handling the same hotkey press
    if ( focusedOutputCache && Date.now() - focusedOutputCache.at < 300 )
        return focusedOutputCache.output;

    let output: WaylandOutput | undefined;

    try {
        output = await queryFocusedOutput();
    } catch ( error ) {
        console.error( '[wayland] Unable to get the focused output:', error );
    }

    focusedOutputCache = { at: Date.now(), output };
    return output;
}

export function findDisplayForOutput( output: WaylandOutput ): Electron.Display | undefined {

    const displays = screen.getAllDisplays();

    // Electron's display bounds share the compositor's logical coordinate space
    const exactMatch = displays.find( display =>
        Math.abs( display.bounds.x - output.x ) <= 2 &&
        Math.abs( display.bounds.y - output.y ) <= 2
    );
    if ( exactMatch ) return exactMatch;

    return displays.find( display =>
        output.x >= display.bounds.x &&
        output.y >= display.bounds.y &&
        output.x < display.bounds.x + display.bounds.width &&
        output.y < display.bounds.y + display.bounds.height
    );
}

/** The Electron display that corresponds to the compositor's focused monitor. */
export async function getFocusedDisplay(): Promise< Electron.Display | undefined > {

    const displays = screen.getAllDisplays();
    if ( displays.length === 1 ) return displays[0];

    const output = await getFocusedOutput();
    if ( !output ) return;

    return findDisplayForOutput( output );
}

function createTempFilePath(): string {
    return path.join(
        os.tmpdir(),
        `yomininja-screenshot-${process.pid}-${Date.now()}.png`
    );
}

async function readAndRemove( filePath: string, waitMs = 0 ): Promise< Buffer | undefined > {

    // Some tools (e.g. Spectacle when already running) write the file after the command returns
    const deadline = Date.now() + waitMs;
    while ( !fs.existsSync( filePath ) && Date.now() < deadline )
        await new Promise( resolve => setTimeout( resolve, 50 ) );

    if ( !fs.existsSync( filePath ) ) return;

    try {
        return await fs.promises.readFile( filePath );
    } finally {
        fs.promises.unlink( filePath ).catch( () => {} );
    }
}

/**
 * Crops a screenshot covering every monitor down to a single display.
 * Only applied when the image maps uniformly onto the logical layout; with mixed
 * scale factors the composition is compositor specific, so the image is kept whole.
 */
async function cropDesktopImageToDisplay( image: Buffer, display: Electron.Display ): Promise< Buffer > {

    const displays = screen.getAllDisplays();
    if ( displays.length <= 1 ) return image;

    const metadata = await sharp( image ).metadata();
    if ( !metadata.width || !metadata.height ) return image;

    const left = Math.min( ...displays.map( d => d.bounds.x ) );
    const top = Math.min( ...displays.map( d => d.bounds.y ) );
    const right = Math.max( ...displays.map( d => d.bounds.x + d.bounds.width ) );
    const bottom = Math.max( ...displays.map( d => d.bounds.y + d.bounds.height ) );

    const scale = metadata.width / ( right - left );
    const expectedHeight = ( bottom - top ) * scale;

    if ( Math.abs( expectedHeight - metadata.height ) > Math.max( 2, scale * 2 ) ) {
        console.log('[wayland] Unable to map the desktop screenshot onto the displays, using the whole image');
        return image;
    }

    const region = {
        left: Math.round( ( display.bounds.x - left ) * scale ),
        top: Math.round( ( display.bounds.y - top ) * scale ),
        width: Math.round( display.bounds.width * scale ),
        height: Math.round( display.bounds.height * scale ),
    };
    region.width = Math.min( region.width, metadata.width - region.left );
    region.height = Math.min( region.height, metadata.height - region.top );

    return await sharp( image ).extract( region ).png().toBuffer();
}

async function captureWithSpectacle(): Promise< Buffer | undefined > {
    const filePath = createTempFilePath();
    // -b: no GUI, -n: no notification, -m: monitor under the cursor, -o: output file
    await run( 'spectacle', [ '-b', '-n', '-m', '-o', filePath ], 15_000 );
    return readAndRemove( filePath, 3000 );
}

async function captureWithGrim( outputName?: string ): Promise< Buffer | undefined > {
    const filePath = createTempFilePath();
    const args = outputName ? [ '-o', outputName, filePath ] : [ filePath ];
    await run( 'grim', args, 15_000 );
    return readAndRemove( filePath );
}

async function captureWithPortal(): Promise< Buffer | undefined > {
    // The portal saves the file (e.g. in ~/Pictures), it's removed after reading
    const filePath = await getXdgPortal().takeScreenshot();
    return readAndRemove( filePath );
}

/**
 * Captures the focused monitor using the best method available on the current desktop.
 * The returned display is the Electron display the image belongs to, when known.
 */
export async function captureFocusedDisplay(): Promise< WaylandScreenshot | undefined > {

    const currentCompositor = detectCompositor();
    const focusedOutput = await getFocusedOutput();
    const focusedDisplay = focusedOutput ?
        findDisplayForOutput( focusedOutput ) :
        await getFocusedDisplay();

    const attempts: { method: string, capture: () => Promise< WaylandScreenshot | undefined > }[] = [];

    if ( currentCompositor === 'kde' && commandExists('spectacle') ) {
        attempts.push({
            method: 'spectacle',
            capture: async () => {
                const image = await captureWithSpectacle();
                return image && { image, display: focusedDisplay, method: 'spectacle' };
            }
        });
    }

    if ( currentCompositor !== 'kde' && currentCompositor !== 'gnome' && commandExists('grim') ) {
        attempts.push({
            method: 'grim',
            capture: async () => {
                let image = await captureWithGrim( focusedOutput?.name );
                if ( !image ) return;

                if ( !focusedOutput?.name && focusedDisplay )
                    image = await cropDesktopImageToDisplay( image, focusedDisplay );

                return { image, display: focusedDisplay, method: 'grim' };
            }
        });
    }

    attempts.push({
        method: 'portal',
        capture: async () => {
            let image = await captureWithPortal();
            if ( !image ) return;

            const display = focusedDisplay || screen.getPrimaryDisplay();
            image = await cropDesktopImageToDisplay( image, display );

            return { image, display, method: 'portal' };
        }
    });

    for ( const attempt of attempts ) {
        try {
            const result = await attempt.capture();
            if ( result ) return result;
        } catch ( error ) {
            console.error(`[wayland] Screenshot with ${attempt.method} failed:`, error);
        }
    }
}
